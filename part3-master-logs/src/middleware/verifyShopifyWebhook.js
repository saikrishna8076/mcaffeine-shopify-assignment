const { getConfig, normalizeDomain } = require('../config/env');
const { decryptToken, timingSafeVerifyHmac } = require('../utils/crypto');
const { AppError, UnauthorizedError, ValidationError } = require('../utils/errors');

function createWebhookVerifier(storeService, options = {}) {
  return async (req, _res, next) => {
    try {
      const shopDomain = normalizeDomain(req.get('x-shopify-shop-domain'));
      if (!shopDomain) {
        return next(new ValidationError('Missing X-Shopify-Shop-Domain header'));
      }

      const hmacHeader = req.get('x-shopify-hmac-sha256');
      if (!hmacHeader) {
        return next(new UnauthorizedError('Missing X-Shopify-Hmac-Sha256 header'));
      }

      if (!Buffer.isBuffer(req.rawBody)) {
        return next(new UnauthorizedError('Raw body missing for HMAC verification'));
      }

      const store = await storeService.findByDomain(shopDomain);
      if (!store) {
        return next(
          new AppError(
            `Store ${shopDomain} is not registered in Master Logs`,
            404,
            'STORE_NOT_REGISTERED'
          )
        );
      }

      if (store.installation_status !== 'connected') {
        return next(
          new AppError(
            `Store ${shopDomain} is currently ${store.installation_status}`,
            403,
            'STORE_DISCONNECTED'
          )
        );
      }

      const config = getConfig();
      let secret = options.webhookSecretOverride || config.shopifyWebhookSecret;
      if (store.webhook_secret_reference) {
        secret = decryptToken(store.webhook_secret_reference, config.tokenEncryptionKey);
      }

      if (!secret || secret.includes('replace_with')) {
        return next(
          new AppError('Webhook signing secret is not configured', 503, 'CONFIGURATION_ERROR')
        );
      }

      if (!timingSafeVerifyHmac(req.rawBody, hmacHeader, secret)) {
        return next(new UnauthorizedError('Invalid Shopify webhook HMAC signature'));
      }

      req.verifiedStore = store;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = { createWebhookVerifier };
