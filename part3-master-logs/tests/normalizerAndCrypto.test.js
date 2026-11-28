const test = require('node:test');
const assert = require('node:assert/strict');
const { encryptToken, decryptToken, computeShopifyHmac, timingSafeVerifyHmac } = require('../src/utils/crypto');
const { formatUtcToIst } = require('../src/utils/time');
const { normalizeWebhookEvent } = require('../src/services/eventNormalizer');
const { escapeCsvCell } = require('../src/services/activityService');

test('AES-256-GCM token encryption never stores raw token and decrypts accurately', () => {
  const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const rawToken = 'shpat_secret_store_token_987654';
  const ref = encryptToken(rawToken, key);

  assert.ok(ref.startsWith('enc:v1:'));
  assert.ok(!ref.includes(rawToken));
  assert.equal(decryptToken(ref, key), rawToken);
});

test('timingSafeVerifyHmac validates raw Buffer signatures accurately', () => {
  const secret = 'shpss_my_app_secret';
  const rawBody = Buffer.from(JSON.stringify({ id: 123, title: 'Coffee Scrub' }), 'utf8');
  const sig = computeShopifyHmac(rawBody, secret);

  assert.equal(timingSafeVerifyHmac(rawBody, sig, secret), true);
  assert.equal(timingSafeVerifyHmac(rawBody, 'tampered', secret), false);
  assert.equal(timingSafeVerifyHmac(Buffer.from('modified', 'utf8'), sig, secret), false);
});

test('formatUtcToIst converts UTC timestamps accurately to Asia/Kolkata (IST)', () => {
  // 2026-11-27T10:00:00Z = 15:30:00 IST (3:30:00 pm IST)
  const ist = formatUtcToIst('2026-11-27T10:00:00.000Z');
  assert.ok(ist.includes('IST'));
  assert.ok(ist.includes('3:30:00') || ist.includes('03:30:00'));
});

test('eventNormalizer handles unknown actors explicitly without guessing store owner', () => {
  const event = normalizeWebhookEvent({
    storeId: '11111111-1111-4111-8111-111111111111',
    topic: 'products/update',
    deliveryId: 'wh-1',
    payload: {
      id: 5001,
      title: 'Coffee Face Serum',
      status: 'active',
      vendor: 'mCaffeine',
      updated_at: '2026-11-27T10:00:00Z',
    },
    headers: {},
  });

  assert.equal(event.resourceType, 'product');
  assert.equal(event.action, 'updated');
  assert.equal(event.actorType, 'unknown');
  assert.equal(event.actorName, 'Unknown / not supplied by event source');
  assert.equal(event.attributionStatus, 'unavailable');
  assert.equal(event.previousValues, null);
});

test('eventNormalizer computes before/after diff against prior snapshot and detects out-of-order events', () => {
  const storeId = '11111111-1111-4111-8111-111111111111';
  const prevSnap = {
    event_timestamp_utc: '2026-11-27T10:00:00Z',
    snapshot: {
      title: 'Coffee Scrub',
      status: 'draft',
      vendor: 'mCaffeine',
      product_type: 'Body Care',
      tags: 'coffee',
      variants: [{ id: 1, title: '100g', price: '399.00', compare_at_price: null, sku: 'CS-1' }],
    },
  };

  // Newer update changes title, status, and price
  const newer = normalizeWebhookEvent({
    storeId,
    topic: 'products/update',
    deliveryId: 'wh-2',
    payload: {
      id: 5001,
      title: 'Coffee Scrub Pro',
      status: 'active',
      vendor: 'mCaffeine',
      product_type: 'Body Care',
      tags: 'coffee',
      updated_at: '2026-11-27T10:05:00Z',
      variants: [{ id: 1, title: '100g', price: '449.00', compare_at_price: null, sku: 'CS-1' }],
    },
    previousSnapshotRecord: prevSnap,
  });

  assert.equal(newer.isOutOfOrder, false);
  assert.deepEqual(newer.changedFields.sort(), ['status', 'title', 'variants']);
  assert.equal(newer.previousValues.title, 'Coffee Scrub');
  assert.equal(newer.updatedValues.title, 'Coffee Scrub Pro');

  // Late / out-of-order event from 09:55:00Z arrives after 10:00:00Z snapshot
  const late = normalizeWebhookEvent({
    storeId,
    topic: 'products/update',
    deliveryId: 'wh-0',
    payload: {
      id: 5001,
      title: 'Early Draft',
      status: 'draft',
      updated_at: '2026-11-27T09:55:00Z',
    },
    previousSnapshotRecord: prevSnap,
  });

  assert.equal(late.isOutOfOrder, true);
  assert.equal(late.previousValues, null);
});

test('escapeCsvCell protects against CSV formula injection and quotes commas cleanly', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell('Coffee, Scrub'), '"Coffee, Scrub"');
});
