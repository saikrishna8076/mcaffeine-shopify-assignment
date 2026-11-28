const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { getConfig } = require('./config/env');
const { getPool } = require('./db/pool');
const { StoreService } = require('./services/storeService');
const { WebhookQueueService } = require('./services/queueService');
const { ActivityService } = require('./services/activityService');
const { createStoreRoutes } = require('./routes/storeRoutes');
const { createWebhookRoutes } = require('./routes/webhookRoutes');
const { createActivityRoutes } = require('./routes/activityRoutes');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');

function createApp(deps = {}) {
  const config = getConfig();
  const app = express();

  const pool = deps.pool || getPool();
  const storeService = deps.storeService || new StoreService(pool, { fetchImpl: deps.fetchImpl });
  const queueService =
    deps.queueService ||
    new WebhookQueueService(pool, {
      maxRetries: config.queueMaxRetries,
      retryDelayMs: config.queueRetryDelayMs,
    });
  const activityService = deps.activityService || new ActivityService(pool);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
        },
      },
    })
  );

  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
      methods: ['GET', 'POST', 'OPTIONS'],
    })
  );

  // Preserve exact raw bytes for Shopify HMAC-SHA256 verification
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
    max: 180,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many API requests, please try again shortly.',
      },
    },
  });

  app.get('/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.status(200).json({
        status: 'ok',
        service: 'part3-master-logs',
        database: 'connected',
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(503).json({
        status: 'degraded',
        service: 'part3-master-logs',
        database: 'unreachable',
        error: err.message,
      });
    }
  });

  app.use('/api/stores', apiLimiter, createStoreRoutes(storeService));
  app.use(
    '/api/webhooks',
    createWebhookRoutes(storeService, queueService, {
      webhookSecretOverride: deps.webhookSecretOverride,
    })
  );
  app.use('/api/activities', apiLimiter, createActivityRoutes(activityService));

  // Serve Master Logs Dashboard static frontend
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
