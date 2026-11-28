const { getConfig } = require('./config/env');
const { createApp } = require('./app');
const logger = require('./utils/logger');

const config = getConfig();
const app = createApp();

app.listen(config.port, () => {
  logger.info('Part 2 Shopify Backend listening', {
    port: config.port,
    apiVersion: config.shopify.apiVersion,
    storeConfigured: Boolean(
      config.shopify.storeDomain && !config.shopify.storeDomain.includes('your-dev-store')
    ),
  });
});
