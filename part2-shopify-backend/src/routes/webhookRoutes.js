const express = require('express');
const { verifyShopifyWebhook } = require('../middleware/verifyShopifyWebhook');
const {
  validate,
  productWebhookPayloadSchema,
} = require('../middleware/validateRequest');

function createWebhookRoutes(webhookService, options = {}) {
  const router = express.Router();

  router.post(
    '/products-update',
    verifyShopifyWebhook(options.webhookSecret),
    validate(productWebhookPayloadSchema, 'body'),
    (req, res) => {
      const result = webhookService.processProductUpdate({
        rawBody: req.rawBody,
        payload: req.body,
        headers: req.headers,
      });

      res.status(200).json({
        success: true,
        duplicate: result.duplicate,
        idempotencyKey: result.idempotencyKey,
        data: result.record,
      });
    }
  );

  router.get('/events', (_req, res) => {
    const events = webhookService.listEvents();
    res.status(200).json({
      success: true,
      count: events.length,
      data: events,
    });
  });

  return router;
}

module.exports = { createWebhookRoutes };
