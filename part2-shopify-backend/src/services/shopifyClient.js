const { getConfig } = require('../config/env');
const logger = require('../utils/logger');
const {
  ConfigurationError,
  ShopifyApiError,
  ShopifyGraphQLError,
} = require('../utils/errors');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isThrottledGraphQL(errors) {
  if (!Array.isArray(errors)) return false;
  return errors.some(
    (err) =>
      err?.extensions?.code === 'THROTTLED' ||
      /throttled/i.test(err?.message || '')
  );
}

class ShopifyGraphQLClient {
  constructor(options = {}) {
    const config = getConfig();
    this.storeDomain = options.storeDomain ?? config.shopify.storeDomain;
    this.accessToken = options.accessToken ?? config.shopify.accessToken;
    this.apiVersion = options.apiVersion ?? config.shopify.apiVersion;
    this.maxRetries = options.maxRetries ?? config.shopify.maxRetries;
    this.retryBaseMs = options.retryBaseMs ?? config.shopify.retryBaseMs;
    this.timeoutMs = options.timeoutMs ?? config.shopify.timeoutMs;
    this.fetchImpl = options.fetchImpl ?? global.fetch;
  }

  assertConfigured() {
    if (!this.storeDomain || !this.accessToken) {
      throw new ConfigurationError(
        'Shopify store credentials are missing. Configure SHOPIFY_STORE_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN in .env.'
      );
    }
    if (
      this.storeDomain.includes('your-dev-store') ||
      this.accessToken.includes('replace_with')
    ) {
      throw new ConfigurationError(
        'Shopify credentials are still placeholder values. Update .env with valid development store credentials.'
      );
    }
  }

  get endpoint() {
    return `https://${this.storeDomain}/admin/api/${this.apiVersion}/graphql.json`;
  }

  async execute(query, variables = {}, attempt = 0) {
    this.assertConfigured();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': this.accessToken,
        },
        body: JSON.stringify({ query, variables }),
        signal: controller.signal,
      });

      // Handle HTTP 429 Too Many Requests or 5xx transient errors
      if (response.status === 429 || response.status >= 500) {
        if (attempt < this.maxRetries) {
          const retryAfterHeader = response.headers?.get?.('retry-after');
          const retryAfterMs = retryAfterHeader
            ? Number(retryAfterHeader) * 1000
            : this.computeBackoffMs(attempt);
          logger.warn('Shopify HTTP transient error/rate limit; retrying', {
            status: response.status,
            attempt: attempt + 1,
            retryDelayMs: retryAfterMs,
          });
          await sleep(retryAfterMs);
          return this.execute(query, variables, attempt + 1);
        }
        const errorText = await response.text().catch(() => '');
        throw new ShopifyApiError(
          `Shopify Admin API returned HTTP ${response.status}`,
          response.status === 429 ? 429 : 502,
          { body: errorText.slice(0, 500) }
        );
      }

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw new ShopifyApiError(
          `Shopify Admin API request failed with status ${response.status}`,
          response.status >= 400 && response.status < 500 ? response.status : 502,
          { body: errorText.slice(0, 500) }
        );
      }

      const payload = await response.json();

      // Handle Shopify GraphQL cost-based THROTTLED errors
      if (Array.isArray(payload.errors) && payload.errors.length > 0) {
        if (isThrottledGraphQL(payload.errors) && attempt < this.maxRetries) {
          const delayMs = this.computeThrottleDelayMs(payload.extensions, attempt);
          logger.warn('Shopify GraphQL throttled; retrying', {
            attempt: attempt + 1,
            retryDelayMs: delayMs,
          });
          await sleep(delayMs);
          return this.execute(query, variables, attempt + 1);
        }
        throw new ShopifyGraphQLError(
          payload.errors.map((e) => e.message).join('; '),
          payload.errors
        );
      }

      if (!payload.data) {
        throw new ShopifyApiError('Shopify Admin API returned an empty data payload');
      }

      return {
        data: payload.data,
        extensions: payload.extensions || null,
      };
    } catch (err) {
      if (
        err instanceof ConfigurationError ||
        err instanceof ShopifyApiError ||
        err instanceof ShopifyGraphQLError
      ) {
        throw err;
      }

      // Network failure or timeout: retry with exponential backoff
      if (attempt < this.maxRetries) {
        const delayMs = this.computeBackoffMs(attempt);
        logger.warn('Shopify network/timeout error; retrying', {
          attempt: attempt + 1,
          retryDelayMs: delayMs,
          error: err.message,
        });
        await sleep(delayMs);
        return this.execute(query, variables, attempt + 1);
      }

      throw new ShopifyApiError(
        `Failed to communicate with Shopify Admin API: ${err.message}`,
        504
      );
    } finally {
      clearTimeout(timer);
    }
  }

  computeBackoffMs(attempt) {
    const jitter = Math.floor(Math.random() * 150);
    return this.retryBaseMs * Math.pow(2, attempt) + jitter;
  }

  computeThrottleDelayMs(extensions, attempt) {
    const throttleStatus = extensions?.cost?.throttleStatus;
    const requestedCost = extensions?.cost?.requestedQueryCost || 50;
    if (
      throttleStatus &&
      typeof throttleStatus.currentlyAvailable === 'number' &&
      typeof throttleStatus.restoreRate === 'number' &&
      throttleStatus.restoreRate > 0
    ) {
      const deficit = Math.max(0, requestedCost - throttleStatus.currentlyAvailable);
      const waitSec = Math.ceil(deficit / throttleStatus.restoreRate);
      return Math.max(this.retryBaseMs, waitSec * 1000);
    }
    return this.computeBackoffMs(attempt);
  }
}

module.exports = { ShopifyGraphQLClient };
