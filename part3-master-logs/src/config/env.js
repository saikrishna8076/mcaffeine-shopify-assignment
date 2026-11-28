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
    port: Number(process.env.PORT || 3002),
    nodeEnv: process.env.NODE_ENV || 'development',
    corsOrigin: process.env.CORS_ORIGIN || '*',
    databaseUrl:
      process.env.DATABASE_URL ||
      'postgresql://postgres:postgres@localhost:5432/shopify_master_logs',
    pgSsl: String(process.env.PG_SSL || 'false').toLowerCase() === 'true',
    tokenEncryptionKey:
      process.env.TOKEN_ENCRYPTION_KEY ||
      '0000000000000000000000000000000000000000000000000000000000000000',
    shopifyWebhookSecret: process.env.SHOPIFY_WEBHOOK_SECRET || '',
    shopifyApiVersion: process.env.SHOPIFY_API_VERSION || '2026-10',
    publicWebhookBaseUrl: (process.env.PUBLIC_WEBHOOK_BASE_URL || '').trim().replace(/\/+$/, ''),
    dashboardApiKey: process.env.DASHBOARD_API_KEY || '',
    tenantTokenSecret:
      process.env.TENANT_TOKEN_SECRET ||
      process.env.TOKEN_ENCRYPTION_KEY ||
      '0000000000000000000000000000000000000000000000000000000000000000',
    queueMaxRetries: Number(process.env.QUEUE_MAX_RETRIES || 3),
    queueRetryDelayMs: Number(process.env.QUEUE_RETRY_DELAY_MS || 1000),
  };
}

module.exports = { getConfig, normalizeDomain };
