const crypto = require('crypto');
const { getConfig } = require('../config/env');
const { ConfigurationError, WebhookVerificationError } = require('../utils/errors');

function computeShopifyHmac(rawBody, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('base64');
}

function timingSafeCompareBase64(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyShopifyWebhook(secretOverride) {
  return (req, res, next) => {
    try {
      const secret = secretOverride || getConfig().shopify.webhookSecret;
      if (!secret || secret.includes('replace_with')) {
        return next(
          new ConfigurationError(
            'SHOPIFY_WEBHOOK_SECRET is not configured for HMAC verification.'
          )
        );
      }

      const hmacHeader = req.get('x-shopify-hmac-sha256');
      if (!hmacHeader) {
        return next(new WebhookVerificationError('Missing X-Shopify-Hmac-Sha256 header'));
      }

      if (!Buffer.isBuffer(req.rawBody)) {
        return next(
          new WebhookVerificationError('Raw request body unavailable for HMAC verification')
        );
      }

      const expected = computeShopifyHmac(req.rawBody, secret);
      if (!timingSafeCompareBase64(hmacHeader.trim(), expected)) {
        return next(new WebhookVerificationError('HMAC signature mismatch'));
      }

      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = {
  verifyShopifyWebhook,
  computeShopifyHmac,
  timingSafeCompareBase64,
};
