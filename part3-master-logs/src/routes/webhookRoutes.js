const crypto = require('crypto');
const express = require('express');
const { createWebhookVerifier } = require('../middleware/verifyShopifyWebhook');
const {
  requireDashboardAuth,
  resolveTenantScope,
} = require('../middleware/authAndTenant');
const { isSupportedTopic } = require('../services/eventNormalizer');
const { ValidationError } = require('../utils/errors');

function createWebhookRoutes(storeService, queueService, options = {}) {
  const router = express.Router();
  const verifyWebhook = createWebhookVerifier(storeService, options);

  router.post('/shopify', verifyWebhook, async (req, res, next) => {
    try {
      const topic = (req.get('x-shopify-topic') || '').trim().toLowerCase();
      if (!topic || !isSupportedTopic(topic)) {
        return next(
          new ValidationError(`Unsupported or missing X-Shopify-Topic: ${topic || '(none)'}`)
        );
      }

      const webhookId = req.get('x-shopify-webhook-id');
      const eventId = req.get('x-shopify-event-id');
      const payloadHash = crypto.createHash('sha256').update(req.rawBody).digest('hex');

      const deliveryId = webhookId || eventId || `hash-${payloadHash.slice(0, 24)}`;
      const idempotencyKey = webhookId
        ? `wh:${webhookId}`
        : eventId
        ? `ev:${eventId}`
        : `hash:${topic}:${payloadHash}`;

      const result = await queueService.enqueueDelivery({
        store: req.verifiedStore,
        topic,
        deliveryId,
        idempotencyKey,
        payload: req.body,
        headers: req.headers,
      });

      if (result.duplicate) {
        return res.status(200).json({
          success: true,
          duplicate: true,
          idempotencyKey,
        });
      }

      return res.status(202).json({
        success: true,
        duplicate: false,
        deliveryId: result.deliveryId,
        status: result.status,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get(
    '/deliveries',
    requireDashboardAuth,
    resolveTenantScope,
    async (req, res, next) => {
      try {
        const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
        const deliveries = await queueService.listDeliveries(
          limit,
          req.allowedStoreIds
        );
        res.status(200).json({
          success: true,
          count: deliveries.length,
          data: deliveries,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}

module.exports = { createWebhookRoutes };
