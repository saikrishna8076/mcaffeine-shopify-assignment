
const request = require('supertest');
const crypto = require('crypto');

const { createPool } = require('../src/db/pool');
const { createApp } = require('../src/app');
const { getConfig } = require('../src/config/env');
const { StoreService } = require('../src/services/storeService');
const { computeShopifyHmac } = require('../src/utils/crypto');

const demoSecret = crypto.randomBytes(32).toString('hex');

const stores = [
  {
    domain: 'local-demo-alpha.myshopify.com',
    name: 'DEMO - mCaffeine India'
  },
  {
    domain: 'local-demo-beta.myshopify.com',
    name: 'DEMO - mCaffeine International'
  }
];

async function main() {
  const config = getConfig();

  if (
    config.nodeEnv !== 'development' ||
    new URL(config.databaseUrl).hostname !== 'localhost' ||
    new URL(config.databaseUrl).pathname !== '/shopify_master_logs'
  ) {
    throw new Error('This script is restricted to the local development database.');
  }

  const pool = createPool();

  try {
    const existing = await pool.query(
      'SELECT shop_domain FROM stores WHERE shop_domain = ANY($1::text[])',
      [stores.map(s => s.domain)]
    );

    if (existing.rowCount > 0) {
      throw new Error('Demo stores already exist. Stopping to avoid overwriting data.');
    }

    const mockFetch = async (url) => {
      const store = stores.find(
        s => new URL(url).hostname === s.domain
      );

      if (!store) {
        return { ok: false, status: 404 };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            shop: {
              id: 'gid://shopify/Shop/1001',
              name: store.name,
              myshopifyDomain: store.domain
            },
            currentAppInstallation: {
              accessScopes: [
                { handle: 'read_products' }
              ]
            }
          }
        })
      };
    };

    const storeService = new StoreService(pool, {
      fetchImpl: mockFetch
    });

    const app = createApp({
      pool,
      storeService,
      webhookSecretOverride: demoSecret
    });

    for (const store of stores) {
      const response = await request(app)
        .post('/api/stores/connect')
        .send({
          shopDomain: store.domain,
          storeName: store.name,
          accessToken: 'shpat_demo_' + crypto.randomBytes(16).toString('hex'),
          webhookSecret: demoSecret
        });

      if (response.status !== 201) {
        throw new Error(JSON.stringify(response.body));
      }

      console.log('[PASS] Demo store created:', store.name);
    }

    async function sendEvent(domain, topic, webhookId, payload) {
      const raw = JSON.stringify(payload);

      const signature = computeShopifyHmac(
        Buffer.from(raw, 'utf8'),
        demoSecret
      );

      const response = await request(app)
        .post('/api/webhooks/shopify')
        .set('Content-Type', 'application/json')
        .set('X-Shopify-Shop-Domain', domain)
        .set('X-Shopify-Topic', topic)
        .set('X-Shopify-Webhook-Id', webhookId)
        .set('X-Shopify-Hmac-Sha256', signature)
        .send(raw);

      if (response.status !== 202) {
        throw new Error(JSON.stringify(response.body));
      }

      for (let i = 0; i < 100; i++) {
        const result = await pool.query(
          `SELECT a.id FROM activities a
           JOIN stores s ON s.id = a.store_id
           WHERE s.shop_domain = $1
           AND a.source_event_id = $2`,
          [domain, 'wh:' + webhookId]
        );

        if (result.rowCount > 0) {
          console.log('[PASS] Event processed:', topic);
          return;
        }

        // Check delivery status using the webhook idempotency key.
        const delivery = await pool.query(
          `SELECT processing_status FROM webhook_deliveries
           WHERE shop_domain = $1 AND idempotency_key = $2`,
          [domain, 'wh:' + webhookId]
        );

        if (delivery.rows[0]?.processing_status === 'processed') {
          console.log('[PASS] Event processed:', topic);
          return;
        }

        await new Promise(resolve => setTimeout(resolve, 100));
      }

      throw new Error('Event processing timed out: ' + topic);
    }

    await sendEvent(
      stores[0].domain,
      'products/create',
      'local-demo-001',
      {
        id: 7001,
        title: 'DEMO - Arabica Body Scrub',
        status: 'draft',
        vendor: 'mCaffeine',
        updated_at: new Date().toISOString()
      }
    );

    await sendEvent(
      stores[0].domain,
      'products/update',
      'local-demo-002',
      {
        id: 7001,
        title: 'DEMO - Arabica Body Scrub (Active)',
        status: 'active',
        vendor: 'mCaffeine',
        updated_at: new Date().toISOString()
      }
    );

    await sendEvent(
      stores[1].domain,
      'themes/publish',
      'local-demo-003',
      {
        id: 9001,
        name: 'DEMO - Dawn Theme',
        role: 'main',
        updated_at: new Date().toISOString()
      }
    );

    await sendEvent(
      stores[1].domain,
      'discounts/create',
      'local-demo-004',
      {
        id: 8001,
        title: 'DEMO-COFFEE20',
        status: 'ACTIVE',
        updated_at: new Date().toISOString()
      }
    );

    console.log('\nDemo data created successfully.');
    console.log('Refresh http://localhost:3002');

  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error('[FAIL]', error.message);
  process.exitCode = 1;
});