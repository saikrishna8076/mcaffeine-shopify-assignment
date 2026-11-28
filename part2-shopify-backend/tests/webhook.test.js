const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const { computeShopifyHmac } = require('../src/middleware/verifyShopifyWebhook');

const SECRET = 'shpss_unit_test_secret_abc123';

test('POST /api/webhooks/products-update rejects missing or invalid HMAC signature', async () => {
  const app = createApp({ webhookSecret: SECRET });
  const payload = JSON.stringify({ id: 1001, title: 'Coffee Scrub' });

  const missingRes = await request(app)
    .post('/api/webhooks/products-update')
    .set('Content-Type', 'application/json')
    .send(payload);
  assert.equal(missingRes.status, 401);
  assert.equal(missingRes.body.error.code, 'WEBHOOK_VERIFICATION_FAILED');

  const badHmacRes = await request(app)
    .post('/api/webhooks/products-update')
    .set('Content-Type', 'application/json')
    .set('X-Shopify-Hmac-Sha256', 'invalid_base64_hmac_signature')
    .send(payload);
  assert.equal(badHmacRes.status, 401);
});

test('POST /api/webhooks/products-update verifies valid HMAC and prevents duplicate deliveries', async () => {
  const app = createApp({ webhookSecret: SECRET });
  const rawBody = JSON.stringify({
    id: 8800112233,
    admin_graphql_api_id: 'gid://shopify/Product/8800112233',
    title: 'Coffee Face Wash',
    status: 'active',
    vendor: 'mCaffeine',
    updated_at: '2026-11-27T11:30:00Z',
    variants: [{ id: 9900112233, price: '349.00' }],
  });
  const validHmac = computeShopifyHmac(Buffer.from(rawBody, 'utf8'), SECRET);

  // First delivery
  const firstRes = await request(app)
    .post('/api/webhooks/products-update')
    .set('Content-Type', 'application/json')
    .set('X-Shopify-Hmac-Sha256', validHmac)
    .set('X-Shopify-Webhook-Id', 'wh-unique-999')
    .set('X-Shopify-Topic', 'products/update')
    .set('X-Shopify-Shop-Domain', 'demo-store.myshopify.com')
    .send(rawBody);

  assert.equal(firstRes.status, 200);
  assert.equal(firstRes.body.success, true);
  assert.equal(firstRes.body.duplicate, false);
  assert.equal(firstRes.body.data.product.title, 'Coffee Face Wash');

  // Duplicate retry delivery with same X-Shopify-Webhook-Id
  const dupRes = await request(app)
    .post('/api/webhooks/products-update')
    .set('Content-Type', 'application/json')
    .set('X-Shopify-Hmac-Sha256', validHmac)
    .set('X-Shopify-Webhook-Id', 'wh-unique-999')
    .set('X-Shopify-Topic', 'products/update')
    .set('X-Shopify-Shop-Domain', 'demo-store.myshopify.com')
    .send(rawBody);

  assert.equal(dupRes.status, 200);
  assert.equal(dupRes.body.duplicate, true);

  // Events list must contain only 1 processed record
  const eventsRes = await request(app).get('/api/webhooks/events');
  assert.equal(eventsRes.status, 200);
  assert.equal(eventsRes.body.count, 1);
});
