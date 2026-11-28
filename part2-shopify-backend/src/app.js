const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { getConfig } = require('./config/env');
const { ProductService } = require('./services/productService');
const { WebhookService } = require('./services/webhookService');
const { createProductRoutes } = require('./routes/productRoutes');
const { createWebhookRoutes } = require('./routes/webhookRoutes');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');

function createApp(deps = {}) {
  const config = getConfig();
  const app = express();

  const productService = deps.productService || new ProductService();
  const webhookService = deps.webhookService || new WebhookService();

  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
      methods: ['GET', 'POST', 'PUT', 'OPTIONS'],
    })
  );

  // Preserve exact raw body buffer for Shopify HMAC-SHA256 webhook verification
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests, please retry shortly.',
      },
    },
  });

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'part2-shopify-backend',
      apiVersion: config.shopify.apiVersion,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/products', apiLimiter, createProductRoutes(productService));
  app.use(
    '/api/webhooks',
    createWebhookRoutes(webhookService, { webhookSecret: deps.webhookSecret })
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
