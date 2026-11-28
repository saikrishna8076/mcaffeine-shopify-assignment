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

const LIST_WEBHOOK_SUBSCRIPTIONS_QUERY = `
  query ListWebhookSubscriptions($first: Int!) {
    webhookSubscriptions(first: $first) {
      edges {
        node {
          id
          topic
          uri
        }
      }
    }
  }
`;

const CREATE_WEBHOOK_SUBSCRIPTION_MUTATION = `
  mutation CreateWebhookSubscription(
    $topic: WebhookSubscriptionTopic!
    $webhookSubscription: WebhookSubscriptionInput!
  ) {
    webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
      webhookSubscription {
        id
        topic
        format
        uri
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const SUPPORTED_WEBHOOK_TOPICS = [
  'PRODUCTS_CREATE',
  'PRODUCTS_UPDATE',
  'PRODUCTS_DELETE',
  'COLLECTIONS_CREATE',
  'COLLECTIONS_UPDATE',
  'COLLECTIONS_DELETE',
  'DISCOUNTS_CREATE',
  'DISCOUNTS_UPDATE',
  'DISCOUNTS_DELETE',
  'THEMES_CREATE',
  'THEMES_UPDATE',
  'THEMES_DELETE',
  'THEMES_PUBLISH',
];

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

    const formatted = this.formatStore(rows[0]);
    const callbackBase =
      (input.webhookCallbackUrl || config.publicWebhookBaseUrl || '').replace(/\/+$/, '');

    if (callbackBase) {
      const targetUri = callbackBase.endsWith('/api/webhooks/shopify')
        ? callbackBase
        : `${callbackBase}/api/webhooks/shopify`;
      formatted.webhookRegistration = await this.registerShopifyWebhooks({
        shopDomain: verified.verifiedDomain,
        accessToken: input.accessToken,
        apiVersion,
        targetUri,
      });
    } else {
      formatted.webhookRegistration = {
        status: 'not_configured',
        message:
          'No webhookCallbackUrl or PUBLIC_WEBHOOK_BASE_URL provided; register Shopify webhooks manually or pass your HTTPS tunnel URL.',
      };
    }

    return formatted;
  }

  async registerShopifyWebhooks({ shopDomain, accessToken, apiVersion, targetUri }) {
    const endpoint = `https://${shopDomain}/admin/api/${apiVersion}/graphql.json`;
    const registered = [];
    const alreadyRegistered = [];
    const skipped = [];

    const existingSet = new Set();
    try {
      const listRes = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': accessToken,
        },
        body: JSON.stringify({
          query: LIST_WEBHOOK_SUBSCRIPTIONS_QUERY,
          variables: { first: 50 },
        }),
      });
      if (listRes.ok) {
        const listJson = await listRes.json().catch(() => null);
        const edges = listJson?.data?.webhookSubscriptions?.edges || [];
        edges.forEach(({ node }) => {
          if (node?.uri === targetUri && node?.topic) {
            existingSet.add(node.topic);
          }
        });
      }
    } catch (err) {
      logger.warn('Failed to list existing Shopify webhook subscriptions', {
        shopDomain,
        error: err.message,
      });
    }

    for (const topic of SUPPORTED_WEBHOOK_TOPICS) {
      if (existingSet.has(topic)) {
        alreadyRegistered.push(topic);
        continue;
      }

      try {
        const res = await this.fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Shopify-Access-Token': accessToken,
          },
          body: JSON.stringify({
            query: CREATE_WEBHOOK_SUBSCRIPTION_MUTATION,
            variables: {
              topic,
              webhookSubscription: {
                uri: targetUri,
                format: 'JSON',
              },
            },
          }),
        });

        const body = await res.json().catch(() => null);
        const userErrors = body?.data?.webhookSubscriptionCreate?.userErrors || [];

        if (!res.ok || body?.errors?.length > 0 || userErrors.length > 0) {
          const reason =
            userErrors.map((e) => e.message).join('; ') ||
            body?.errors?.map((e) => e.message).join('; ') ||
            `HTTP ${res.status}`;
          skipped.push({ topic, reason });
        } else {
          registered.push(topic);
        }
      } catch (err) {
        skipped.push({ topic, reason: err.message });
      }
    }

    logger.info('Shopify webhook auto-registration finished', {
      shopDomain,
      targetUri,
      registeredCount: registered.length,
      alreadyRegisteredCount: alreadyRegistered.length,
      skippedCount: skipped.length,
    });

    return {
      status: 'completed',
      targetUri,
      registered,
      alreadyRegistered,
      skipped,
    };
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
