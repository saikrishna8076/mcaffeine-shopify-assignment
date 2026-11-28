const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { newDb } = require('pg-mem');
const { runMigrations } = require('../src/db/pool');
const { createApp } = require('../src/app');
const { StoreService } = require('../src/services/storeService');
const { WebhookQueueService } = require('../src/services/queueService');
const { ActivityService } = require('../src/services/activityService');
const { computeShopifyHmac, signTenantToken } = require('../src/utils/crypto');

const APP_WEBHOOK_SECRET = 'shpss_part3_test_secret_123';

async function setupInMemoryPostgresApp() {
  process.env.SHOPIFY_WEBHOOK_SECRET = APP_WEBHOOK_SECRET;
  process.env.DASHBOARD_API_KEY = '';
  process.env.NODE_ENV = 'test';
  process.env.TOKEN_ENCRYPTION_KEY =
    'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
  process.env.TENANT_TOKEN_SECRET = process.env.TOKEN_ENCRYPTION_KEY;

  const memDb = newDb();
  const pgAdapter = memDb.adapters.createPg();
  const pool = new pgAdapter.Pool();
  await runMigrations(pool);

  const mockFetch = async (url, options) => {
    const token = options.headers['X-Shopify-Access-Token'];
    if (token === 'invalid_token') {
      return { ok: false, status: 401, json: async () => ({ errors: 'Unauthorized' }) };
    }
    const body = JSON.parse(options.body || '{}');
    if (body.query && body.query.includes('ListWebhookSubscriptions')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { webhookSubscriptions: { edges: [] } } }),
      };
    }
    if (body.query && body.query.includes('CreateWebhookSubscription')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            webhookSubscriptionCreate: {
              webhookSubscription: {
                id: `gid://shopify/WebhookSubscription/${body.variables.topic}`,
                topic: body.variables.topic,
                format: 'JSON',
                uri: body.variables.webhookSubscription.uri,
              },
              userErrors: [],
            },
          },
        }),
      };
    }
    if (url.includes('store-alpha.myshopify.com')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            shop: { id: 'gid://shopify/Shop/1', name: 'Alpha Coffee Store', myshopifyDomain: 'store-alpha.myshopify.com' },
            currentAppInstallation: { accessScopes: [{ handle: 'read_products' }, { handle: 'read_themes' }] },
          },
        }),
      };
    }
    if (url.includes('store-beta.myshopify.com')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            shop: { id: 'gid://shopify/Shop/2', name: 'Beta Skincare Store', myshopifyDomain: 'store-beta.myshopify.com' },
            currentAppInstallation: { accessScopes: [{ handle: 'read_products' }] },
          },
        }),
      };
    }
    return { ok: false, status: 404 };
  };

  const storeService = new StoreService(pool, { fetchImpl: mockFetch });
  const queueService = new WebhookQueueService(pool, { maxRetries: 1, retryDelayMs: 5 });
  const activityService = new ActivityService(pool);

  const app = createApp({
    pool,
    storeService,
    queueService,
    activityService,
    webhookSecretOverride: APP_WEBHOOK_SECRET,
  });

  return { app, pool, queueService };
}

async function waitForQueueDrain(pool, expectedProcessedCount) {
  for (let i = 0; i < 40; i += 1) {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM webhook_deliveries WHERE processing_status = 'processed'`
    );
    if (rows[0].cnt >= expectedProcessedCount) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for background queue processing');
}

test('Part 3 end-to-end: multi-store auth, HMAC webhooks, idempotency, filtering, pagination, IST detail & CSV export', async () => {
  const { app, pool } = await setupInMemoryPostgresApp();

  try {
    // 1. Reject invalid Shopify credentials on store connect
    const badConnect = await request(app).post('/api/stores/connect').send({
      shopDomain: 'store-alpha.myshopify.com',
      accessToken: 'invalid_token',
    });
    assert.equal(badConnect.status, 401);
    assert.equal(badConnect.body.error.code, 'STORE_AUTHENTICATION_FAILED');

    // 2. Connect two independent stores (Alpha auto-registers webhooks via webhookCallbackUrl)
    const alphaRes = await request(app).post('/api/stores/connect').send({
      shopDomain: 'store-alpha.myshopify.com',
      accessToken: 'shpat_alpha_valid_token',
      webhookCallbackUrl: 'https://demo-tunnel.ngrok-free.app',
    });
    assert.equal(alphaRes.status, 201);
    assert.equal(alphaRes.body.data.storeName, 'Alpha Coffee Store');
    assert.equal(alphaRes.body.data.tokenReference, undefined);
    assert.equal(alphaRes.body.data.webhookRegistration.status, 'completed');
    assert.equal(alphaRes.body.data.webhookRegistration.registered.length, 13);

    const betaRes = await request(app).post('/api/stores/connect').send({
      shopDomain: 'store-beta.myshopify.com',
      accessToken: 'shpat_beta_valid_token',
    });
    assert.equal(betaRes.status, 201);

    const storesList = await request(app).get('/api/stores');
    assert.equal(storesList.status, 200);
    assert.equal(storesList.body.count, 2);

    // Ensure raw access token is NOT stored in PostgreSQL
    const dbStoreRows = await pool.query('SELECT token_reference FROM stores');
    for (const r of dbStoreRows.rows) {
      assert.ok(r.token_reference.startsWith('enc:v1:'));
      assert.ok(!r.token_reference.includes('shpat_'));
    }

    // 3. Reject unsigned webhook with 401
    const unsignedRes = await request(app)
      .post('/api/webhooks/shopify')
      .set('X-Shopify-Shop-Domain', 'store-alpha.myshopify.com')
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Hmac-Sha256', 'bad_hmac')
      .send({ id: 10, title: 'Tampered' });
    assert.equal(unsignedRes.status, 401);

    // Helper to send signed Shopify webhook
    async function sendSignedWebhook(domain, topic, webhookId, payloadObj, extraHeaders = {}) {
      const raw = JSON.stringify(payloadObj);
      const hmac = computeShopifyHmac(Buffer.from(raw, 'utf8'), APP_WEBHOOK_SECRET);
      return request(app)
        .post('/api/webhooks/shopify')
        .set('Content-Type', 'application/json')
        .set('X-Shopify-Shop-Domain', domain)
        .set('X-Shopify-Topic', topic)
        .set('X-Shopify-Webhook-Id', webhookId)
        .set('X-Shopify-Hmac-Sha256', hmac)
        .set(extraHeaders)
        .send(raw);
    }

    // 4. Send 4 realistic events across both stores (product create, product update, collection update, theme publish)
    const ev1 = await sendSignedWebhook('store-alpha.myshopify.com', 'products/create', 'wh-alpha-1', {
      id: 7001,
      title: 'Arabica Body Scrub',
      status: 'draft',
      vendor: 'mCaffeine',
      updated_at: '2026-11-27T08:00:00Z',
    });
    assert.equal(ev1.status, 202);
    await waitForQueueDrain(pool, 1);

    // Subsequent update on same product -> computes genuine before/after diff!
    const ev2 = await sendSignedWebhook('store-alpha.myshopify.com', 'products/update', 'wh-alpha-2', {
      id: 7001,
      title: 'Arabica Body Scrub (Active)',
      status: 'active',
      vendor: 'mCaffeine',
      updated_at: '2026-11-27T09:00:00Z',
    });
    assert.equal(ev2.status, 202);

    // Duplicate delivery of wh-alpha-2 -> rejected at DB boundary
    const dupEv2 = await sendSignedWebhook('store-alpha.myshopify.com', 'products/update', 'wh-alpha-2', {
      id: 7001,
      title: 'Arabica Body Scrub (Active)',
      status: 'active',
      vendor: 'mCaffeine',
      updated_at: '2026-11-27T09:00:00Z',
    });
    assert.equal(dupEv2.status, 200);
    assert.equal(dupEv2.body.duplicate, true);

    const ev3 = await sendSignedWebhook(
      'store-beta.myshopify.com',
      'themes/publish',
      'wh-beta-1',
      {
        id: 9001,
        name: 'Dawn Production Theme',
        role: 'main',
        updated_at: '2026-11-27T10:00:00Z',
        actor: { id: 'usr_42', name: 'CI/CD Theme Bot', type: 'deployment' },
      },
      { 'x-event-source': 'ci_cd_pipeline' }
    );
    assert.equal(ev3.status, 202);

    const ev4 = await sendSignedWebhook('store-beta.myshopify.com', 'discounts/create', 'wh-beta-2', {
      id: 8001,
      title: 'COFFEE20',
      status: 'ACTIVE',
      updated_at: '2026-11-27T10:30:00Z',
    });
    assert.equal(ev4.status, 202);

    await waitForQueueDrain(pool, 4);

    // 5. Verify summary metrics
    const summaryRes = await request(app).get('/api/activities/summary');
    assert.equal(summaryRes.status, 200);
    assert.equal(summaryRes.body.data.totalEvents, 4);
    assert.equal(summaryRes.body.data.activeStores, 2);
    assert.equal(summaryRes.body.data.mostCommonActivityType, 'product');

    // 6. Verify filtering by storeId, resourceType, actorType, search, and pagination
    const alphaOnly = await request(app).get(
      `/api/activities?storeId=${alphaRes.body.data.id}&page=1&limit=1`
    );
    assert.equal(alphaOnly.status, 200);
    assert.equal(alphaOnly.body.data.length, 1);
    assert.equal(alphaOnly.body.pagination.total, 2);
    assert.equal(alphaOnly.body.pagination.totalPages, 2);
    assert.equal(alphaOnly.body.pagination.hasNextPage, true);

    // Check latest product update has before/after values and unknown actor explicitly marked
    const latestUpdate = alphaOnly.body.data[0];
    assert.equal(latestUpdate.action, 'updated');
    assert.equal(latestUpdate.actorName, 'Unknown / not supplied by event source');
    assert.equal(latestUpdate.actorType, 'unknown');
    assert.ok(latestUpdate.eventTimestampIst.includes('IST'));
    assert.equal(latestUpdate.previousValues.title, 'Arabica Body Scrub');
    assert.equal(latestUpdate.updatedValues.title, 'Arabica Body Scrub (Active)');

    // Search & actorType filter
    const deploymentSearch = await request(app).get(
      '/api/activities?actorType=deployment&search=Dawn'
    );
    assert.equal(deploymentSearch.status, 200);
    assert.equal(deploymentSearch.body.data.length, 1);
    assert.equal(deploymentSearch.body.data[0].resourceType, 'theme');
    assert.equal(deploymentSearch.body.data[0].action, 'published');

    // 7. Verify untrusted raw X-Tenant-Store-Ids header is rejected and signed tenant tokens enforce isolation
    const spoofedHeaderRes = await request(app)
      .get(`/api/activities?storeId=${betaRes.body.data.id}`)
      .set('X-Tenant-Store-Ids', alphaRes.body.data.id);
    assert.equal(spoofedHeaderRes.status, 403);

    const alphaTenantToken = signTenantToken(
      { allowedStoreIds: [alphaRes.body.data.id] },
      process.env.TENANT_TOKEN_SECRET
    );

    const tenantBlocked = await request(app)
      .get(`/api/activities?storeId=${betaRes.body.data.id}`)
      .set('Authorization', `Bearer ${alphaTenantToken}`);
    assert.equal(tenantBlocked.status, 403);

    const tenantAllowed = await request(app)
      .get('/api/activities')
      .set('Authorization', `Bearer ${alphaTenantToken}`);
    assert.equal(tenantAllowed.status, 200);
    assert.equal(tenantAllowed.body.pagination.total, 2);

    const tenantDeliveries = await request(app)
      .get('/api/webhooks/deliveries')
      .set('Authorization', `Bearer ${alphaTenantToken}`);
    assert.equal(tenantDeliveries.status, 200);
    assert.equal(tenantDeliveries.body.count, 2);
    assert.ok(
      tenantDeliveries.body.data.every(
        (delivery) => delivery.store_id === alphaRes.body.data.id
      )
    );

    const tenantConnect = await request(app)
      .post('/api/stores/connect')
      .set('Authorization', `Bearer ${alphaTenantToken}`)
      .send({
        shopDomain: 'store-alpha.myshopify.com',
        accessToken: 'shpat_alpha_valid_token',
      });
    assert.equal(tenantConnect.status, 403);

    // 8. Verify single activity detail endpoint
    const detailRes = await request(app).get(`/api/activities/${latestUpdate.id}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.deliveryMeta.processingStatus, 'processed');

    // 9. Verify CSV Export
    const csvRes = await request(app).get('/api/activities/export?resourceType=product');
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.headers['content-type'].includes('text/csv'));
    assert.ok(csvRes.text.includes('Activity ID,Store Name,Shop Domain'));
    assert.ok(csvRes.text.includes('Arabica Body Scrub (Active)'));
  } finally {
    await pool.end();
  }
});

test('WebhookQueueService.recoverPendingDeliveries recovers queued deliveries after restart', async () => {
  const { app, pool, queueService } = await setupInMemoryPostgresApp();

  try {
    const storeRes = await request(app).post('/api/stores/connect').send({
      shopDomain: 'store-alpha.myshopify.com',
      accessToken: 'shpat_alpha_valid_token',
    });
    const storeId = storeRes.body.data.id;

    // Simulate a delivery persisted before a server crash/restart (still in 'queued' status)
    await pool.query(
      `INSERT INTO webhook_deliveries (
        id, store_id, shop_domain, topic, delivery_id, idempotency_key,
        received_at_utc, processing_status, retry_count, raw_payload, headers_meta
      ) VALUES (
        '22222222-2222-4222-8222-222222222222',
        $1, 'store-alpha.myshopify.com', 'collections/create', 'wh-crash-1', 'wh:wh-crash-1',
        NOW(), 'queued', 0, $2::jsonb, $3::jsonb
      )`,
      [
        storeId,
        JSON.stringify({ id: 4444, title: 'Recovered Collection', updated_at: '2026-11-28T08:00:00Z' }),
        JSON.stringify({ eventSource: 'shopify_webhook' }),
      ]
    );

    const recovery = await queueService.recoverPendingDeliveries();
    assert.equal(recovery.recoveredCount, 1);
    await Promise.all(recovery.promises);

    const activitiesRes = await request(app).get('/api/activities?resourceType=collection');
    assert.equal(activitiesRes.status, 200);
    assert.equal(activitiesRes.body.data.length, 1);
    assert.equal(activitiesRes.body.data[0].resourceName, 'Recovered Collection');
  } finally {
    await pool.end();
  }
});
