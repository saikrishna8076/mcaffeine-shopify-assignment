const crypto = require('crypto');
const { getConfig } = require('../config/env');
const { UnauthorizedError, ForbiddenError, ValidationError } = require('../utils/errors');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function timingSafeStringMatch(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireDashboardAuth(req, _res, next) {
  const expectedKey = getConfig().dashboardApiKey;
  if (!expectedKey) {
    return next();
  }

  const headerKey =
    req.get('x-api-key') ||
    (req.get('authorization') || '').replace(/^Bearer\s+/i, '');

  if (!timingSafeStringMatch(headerKey, expectedKey)) {
    return next(new UnauthorizedError('Invalid or missing dashboard API key'));
  }

  return next();
}

function resolveTenantScope(req, _res, next) {
  const rawScope = req.get('x-tenant-store-ids');
  if (!rawScope) {
    req.allowedStoreIds = null;
    return next();
  }

  const ids = rawScope
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (ids.length === 0 || ids.some((id) => !UUID_REGEX.test(id))) {
    return next(new ValidationError('X-Tenant-Store-Ids must be comma-separated UUIDs'));
  }

  req.allowedStoreIds = ids;

  // Prevent cross-store data leakage if query explicitly requests a store outside tenant scope
  if (req.query?.storeId && !ids.includes(req.query.storeId)) {
    return next(
      new ForbiddenError('Access denied: requested storeId is outside your tenant scope')
    );
  }

  return next();
}

module.exports = { requireDashboardAuth, resolveTenantScope };
