const { getConfig } = require('./config/env');
const { getPool, runMigrations } = require('./db/pool');
const { WebhookQueueService } = require('./services/queueService');
const { createApp } = require('./app');
const logger = require('./utils/logger');

async function startServer() {
  const config = getConfig();
  const pool = getPool();

  try {
    await runMigrations(pool);
    logger.info('PostgreSQL migrations verified');
  } catch (err) {
    logger.error('Failed to connect or migrate PostgreSQL on startup', {
      error: err.message,
    });
    process.exit(1);
  }

  const queueService = new WebhookQueueService(pool, {
    maxRetries: config.queueMaxRetries,
    retryDelayMs: config.queueRetryDelayMs,
  });

  // Recover any queued/processing/failed deliveries stranded by a previous restart
  queueService.recoverPendingDeliveries().catch((err) => {
    logger.error('Failed to recover pending deliveries on startup', {
      error: err.message,
    });
  });

  if (!config.dashboardApiKey) {
    logger.warn('DASHBOARD_API_KEY is not set; dashboard APIs are open in development mode');
  }

  const app = createApp({ pool, queueService });
  app.listen(config.port, () => {
    logger.info('Part 3 Master Logs System listening', {
      port: config.port,
      dashboardUrl: `http://localhost:${config.port}`,
    });
  });
}

startServer();
