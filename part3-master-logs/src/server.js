const { getConfig } = require('./config/env');
const { getPool, runMigrations } = require('./db/pool');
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

  const app = createApp({ pool });
  app.listen(config.port, () => {
    logger.info('Part 3 Master Logs System listening', {
      port: config.port,
      dashboardUrl: `http://localhost:${config.port}`,
    });
  });
}

startServer();
