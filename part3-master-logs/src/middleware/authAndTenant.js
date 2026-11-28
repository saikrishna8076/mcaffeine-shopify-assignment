const crypto = require('crypto');
const { getConfig } = require('../config/env');
const { verifyTenantToken } = require('../utils/crypto');
const {
  AppError,
  UnauthorizedError,
  ForbiddenError,
  ValidationError,
} = require('../utils/errors');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function timingSafeStringMatch(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractBearerToken(req) {
  const auth = req.get('authorization') || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function requireDashboardAuth(req, _res, next) {
  const config = getConfig();
  const bearer = extractBearerToken(req);

  // 1. Check signed tenant session token (Bearer tnt.<payload>.<sig>)
  if (bearer.startsWith('tnt.')) {
    const claims = verifyTenantToken(bearer, config.tenantTokenSecret);
    if (!claims || !Array.isArray(claims.allowedStoreIds)) {
      return next(new UnauthorizedError('Invalid or expired tenant session token'));
    }
    if (
      claims.allowedStoreIds.length === 0 ||
      claims.allowedStoreIds.some((id) => !UUID_REGEX.test(id))
    ) {
      return next(new ForbiddenError('Tenant token contains no valid store claims'));
    }
    req.authContext = { mode: 'tenant_token', allowedStoreIds: claims.allowedStoreIds };
    return next();
  }

  // 2. Check Admin DASHBOARD_API_KEY
  if (config.dashboardApiKey) {
    const providedKey = req.get('x-api-key') || bearer;
    if (!timingSafeStringMatch(providedKey, config.dashboardApiKey)) {
      return next(new UnauthorizedError('Invalid or missing dashboard API key'));
    }
    req.authContext = { mode: 'admin_api_key', allowedStoreIds: null };
    return next();
  }

  // 3. Enforce explicit auth in production
  if (config.nodeEnv === 'production') {
    return next(
      new AppError(
        'DASHBOARD_API_KEY must be configured in production mode',
        503,
        'CONFIGURATION_ERROR'
      )
    );
  }

  req.authContext = { mode: 'local_dev', allowedStoreIds: null };
  return next();
}

function resolveTenantScope(req, _res, next) {
  // Claims from a verified signed tenant token always take precedence
  if (req.authContext?.mode === 'tenant_token') {
    const ids = req.authContext.allowedStoreIds;
    req.allowedStoreIds = ids;
    if (req.query?.storeId && !ids.includes(req.query.storeId)) {
      return next(
        new ForbiddenError('Access denied: requested storeId is outside your tenant scope')
      );
    }
    return next();
  }

  const rawScope = req.get('x-tenant-store-ids');
  if (!rawScope) {
    req.allowedStoreIds = null;
    return next();
  }

  // Never trust raw X-Tenant-Store-Ids unless caller authenticated with the admin API key
  if (req.authContext?.mode !== 'admin_api_key') {
    return next(
      new ForbiddenError(
        'Untrusted X-Tenant-Store-Ids header rejected; authenticate with a signed tenant token or admin API key'
      )
    );
  }

  const ids = rawScope
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (ids.length === 0 || ids.some((id) => !UUID_REGEX.test(id))) {
    return next(new ValidationError('X-Tenant-Store-Ids must be comma-separated UUIDs'));
  }

  req.allowedStoreIds = ids;

  if (req.query?.storeId && !ids.includes(req.query.storeId)) {
    return next(
      new ForbiddenError('Access denied: requested storeId is outside your tenant scope')
    );
  }

  return next();
}

function requireAdminDashboardAuth(req, _res, next) {
  if (req.authContext?.mode === 'tenant_token') {
    return next(new ForbiddenError('Admin authentication is required for this operation'));
  }
  return next();
}

module.exports = { requireDashboardAuth, requireAdminDashboardAuth, resolveTenantScope };
