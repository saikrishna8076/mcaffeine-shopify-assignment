require('dotenv').config();

function normalizeDomain(domain) {
  if (!domain) return '';
  return domain
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function getConfig() {
  return {
    port: Number(process.env.PORT || 3001),
    nodeEnv: process.env.NODE_ENV || 'development',
    corsOrigin: process.env.CORS_ORIGIN || '*',
    shopify: {
      storeDomain: normalizeDomain(process.env.SHOPIFY_STORE_DOMAIN),
      accessToken: process.env.SHOPIFY_ADMIN_ACCESS_TOKEN || '',
      apiVersion: process.env.SHOPIFY_API_VERSION || '2026-10',
      webhookSecret: process.env.SHOPIFY_WEBHOOK_SECRET || '',
      defaultLocationId: process.env.SHOPIFY_DEFAULT_LOCATION_ID || '',
      maxRetries: Number(process.env.SHOPIFY_MAX_RETRIES || 3),
      retryBaseMs: Number(process.env.SHOPIFY_RETRY_BASE_MS || 500),
      timeoutMs: Number(process.env.SHOPIFY_REQUEST_TIMEOUT_MS || 15000),
    },
  };
}

module.exports = { getConfig, normalizeDomain };
