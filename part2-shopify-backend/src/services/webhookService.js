const crypto = require('crypto');
const logger = require('../utils/logger');

class WebhookService {
  constructor() {
    // In-memory idempotency store for Part 2 standalone service
    // (In Part 3, idempotency is backed by PostgreSQL unique constraints)
    this.processedDeliveries = new Map();
    this.eventsLog = [];
  }

  hasProcessed(idempotencyKey) {
    return this.processedDeliveries.has(idempotencyKey);
  }

  getRecord(idempotencyKey) {
    return this.processedDeliveries.get(idempotencyKey) || null;
  }

  buildFallbackIdempotencyKey(rawBody, headers) {
    const webhookId = headers['x-shopify-webhook-id'];
    if (webhookId) return `wh:${webhookId}`;

    const eventId = headers['x-shopify-event-id'];
    if (eventId) return `ev:${eventId}`;

    const topic = headers['x-shopify-topic'] || 'unknown';
    const domain = headers['x-shopify-shop-domain'] || 'unknown';
    const hash = crypto.createHash('sha256').update(rawBody).digest('hex');
    return `hash:${domain}:${topic}:${hash}`;
  }

  processProductUpdate({ rawBody, payload, headers }) {
    const idempotencyKey = this.buildFallbackIdempotencyKey(rawBody, headers);

    if (this.hasProcessed(idempotencyKey)) {
      logger.info('Duplicate webhook delivery ignored', {
        idempotencyKey,
        topic: headers['x-shopify-topic'],
        shopDomain: headers['x-shopify-shop-domain'],
      });
      return {
        duplicate: true,
        idempotencyKey,
        record: this.getRecord(idempotencyKey),
      };
    }

    const record = {
      idempotencyKey,
      webhookId: headers['x-shopify-webhook-id'] || null,
      topic: headers['x-shopify-topic'] || 'products/update',
      shopDomain: headers['x-shopify-shop-domain'] || null,
      apiVersion: headers['x-shopify-api-version'] || null,
      triggeredAt: headers['x-shopify-triggered-at'] || payload.updated_at || null,
      receivedAt: new Date().toISOString(),
      product: {
        id: payload.id,
        adminGraphqlApiId: payload.admin_graphql_api_id || null,
        title: payload.title,
        status: payload.status || null,
        vendor: payload.vendor || null,
        updatedAt: payload.updated_at || null,
        variantCount: Array.isArray(payload.variants) ? payload.variants.length : 0,
      },
    };

    this.processedDeliveries.set(idempotencyKey, record);
    this.eventsLog.push(record);

    logger.info('Processed products/update webhook', {
      idempotencyKey,
      productId: payload.id,
      shopDomain: record.shopDomain,
    });

    return {
      duplicate: false,
      idempotencyKey,
      record,
    };
  }

  listEvents() {
    return [...this.eventsLog].reverse();
  }
}

module.exports = { WebhookService };
