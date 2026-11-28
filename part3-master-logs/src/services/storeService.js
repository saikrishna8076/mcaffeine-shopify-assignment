const crypto = require('crypto');
const { getConfig, normalizeDomain } = require('../config/env');
const { encryptToken } = require('../utils/crypto');
const { StoreAuthError, ValidationError } = require('../utils/errors');
const logger = require('../utils/logger');

const VERIFY_SHOP_QUERY = `
  query VerifyStoreConnection {
    shop {
      id
      name
      myshopifyDomain
    }
    currentAppInstallation {
      accessScopes {
        handle
      }
    }
  }
`;

class StoreService {
  constructor(pool, options = {}) {
    this.pool = pool;
    this.fetchImpl = options.fetchImpl ?? global.fetch;
  }

  async verifyShopifyCredentials({ shopDomain, accessToken, apiVersion }) {
    const endpoint = `https://${shopDomain}/admin/api/${apiVersion}/graphql.json`;

    let response;
    try {
      response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': accessToken,
        },
        body: JSON.stringify({ query: VERIFY_SHOP_QUERY }),
      });
    } catch (err) {
      throw new StoreAuthError(
        `Unable to reach Shopify store ${shopDomain}: ${err.message}`,
        502
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new StoreAuthError(
        `Shopify rejected access token for ${shopDomain} (HTTP ${response.status})`,
        401
      );
    }

    if (!response.ok) {
      throw new StoreAuthError(
        `Shopify verification failed for ${shopDomain} with HTTP ${response.status}`,
        502
      );
    }

    const payload = await response.json().catch(() => null);
    if (!payload || (Array.isArray(payload.errors) && payload.errors.length > 0)) {
      const msg = payload?.errors?.map((e) => e.message).join('; ') || 'Invalid GraphQL response';
      throw new StoreAuthError(`Shopify verification error: ${msg}`, 401);
    }

    const shop = payload.data?.shop;
    if (!shop?.myshopifyDomain) {
      throw new StoreAuthError('Shopify did not return valid shop identity', 401);
    }

    const scopes = (payload.data?.currentAppInstallation?.accessScopes || []).map(
      (s) => s.handle
    );

    return {
      verifiedDomain: normalizeDomain(shop.myshopifyDomain),
      verifiedName: shop.name,
      scopes,
    };
  }

  async connectStore(input) {
    const config = getConfig();
    const normalizedInputDomain = normalizeDomain(input.shopDomain);

    if (!normalizedInputDomain || !normalizedInputDomain.includes('.')) {
      throw new ValidationError('Invalid shopDomain format');
    }

    const apiVersion = input.apiVersion || config.shopifyApiVersion;

    // Must verify credentials with Shopify before storing as connected
    const verified = await this.verifyShopifyCredentials({
      shopDomain: normalizedInputDomain,
      accessToken: input.accessToken,
      apiVersion,
    });

    const tokenReference = encryptToken(input.accessToken, config.tokenEncryptionKey);
    const webhookSecretReference = input.webhookSecret
      ? encryptToken(input.webhookSecret, config.tokenEncryptionKey)
      : null;

    const storeId = crypto.randomUUID();
    const storeName = input.storeName || verified.verifiedName;

    const sql = `
      INSERT INTO stores (
        id, store_name, shop_domain, installation_status,
        token_reference, webhook_secret_reference, api_version, scopes, connected_at, updated_at
      )
      VALUES ($1, $2, $3, 'connected', $4, $5, $6, $7, NOW(), NOW())
      ON CONFLICT (shop_domain) DO UPDATE SET
        store_name = EXCLUDED.store_name,
        installation_status = 'connected',
        token_reference = EXCLUDED.token_reference,
        webhook_secret_reference = COALESCE(EXCLUDED.webhook_secret_reference, stores.webhook_secret_reference),
        api_version = EXCLUDED.api_version,
        scopes = EXCLUDED.scopes,
        updated_at = NOW()
      RETURNING id, store_name, shop_domain, installation_status, api_version, scopes, connected_at, updated_at
    `;

    const { rows } = await this.pool.query(sql, [
      storeId,
      storeName,
      verified.verifiedDomain,
      tokenReference,
      webhookSecretReference,
      apiVersion,
      verified.scopes,
    ]);

    logger.info('Connected Shopify store', {
      storeId: rows[0].id,
      shopDomain: rows[0].shop_domain,
    });

    return this.formatStore(rows[0]);
  }

  async listStores(allowedStoreIds = null) {
    let sql = `
      SELECT id, store_name, shop_domain, installation_status, api_version, scopes, connected_at, updated_at
      FROM stores
    `;
    const params = [];

    if (Array.isArray(allowedStoreIds) && allowedStoreIds.length > 0) {
      sql += ` WHERE id = ANY($1::uuid[])`;
      params.push(allowedStoreIds);
    }

    sql += ` ORDER BY connected_at DESC`;

    const { rows } = await this.pool.query(sql, params);
    return rows.map((r) => this.formatStore(r));
  }

  async findByDomain(shopDomain) {
    const domain = normalizeDomain(shopDomain);
    if (!domain) return null;
    const { rows } = await this.pool.query(
      `SELECT id, store_name, shop_domain, installation_status, webhook_secret_reference, api_version
       FROM stores
       WHERE shop_domain = $1
       LIMIT 1`,
      [domain]
    );
    return rows[0] || null;
  }

  formatStore(row) {
    return {
      id: row.id,
      storeName: row.store_name,
      shopDomain: row.shop_domain,
      installationStatus: row.installation_status,
      apiVersion: row.api_version,
      scopes: row.scopes || [],
      connectedAt: row.connected_at,
      updatedAt: row.updated_at,
    };
  }
}

module.exports = { StoreService };
