const test = require('node:test');
const assert = require('node:assert/strict');
const { ShopifyGraphQLClient } = require('../src/services/shopifyClient');
const {
  ConfigurationError,
  ShopifyGraphQLError,
  ShopifyApiError,
} = require('../src/utils/errors');

test('ShopifyGraphQLClient throws ConfigurationError when credentials are missing', async () => {
  const client = new ShopifyGraphQLClient({
    storeDomain: '',
    accessToken: '',
  });

  await assert.rejects(() => client.execute('query { shop { name } }'), ConfigurationError);
});

test('ShopifyGraphQLClient retries on HTTP 429 and succeeds', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    if (calls === 1) {
      return {
        ok: false,
        status: 429,
        headers: { get: () => '0.01' },
        text: async () => 'Too Many Requests',
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: { shop: { name: 'Dev Store' } },
      }),
    };
  };

  const client = new ShopifyGraphQLClient({
    storeDomain: 'demo-test-store.myshopify.com',
    accessToken: 'shpat_valid_mock_token_123',
    apiVersion: '2026-10',
    maxRetries: 2,
    retryBaseMs: 5,
    fetchImpl: mockFetch,
  });

  const result = await client.execute('query { shop { name } }');
  assert.equal(calls, 2);
  assert.equal(result.data.shop.name, 'Dev Store');
});

test('ShopifyGraphQLClient retries on GraphQL THROTTLED error using cost extensions', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    if (calls === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
          extensions: {
            cost: {
              requestedQueryCost: 50,
              throttleStatus: { currentlyAvailable: 10, restoreRate: 50 },
            },
          },
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: { products: { edges: [] } },
      }),
    };
  };

  const client = new ShopifyGraphQLClient({
    storeDomain: 'demo-test-store.myshopify.com',
    accessToken: 'shpat_valid_mock_token_123',
    maxRetries: 2,
    retryBaseMs: 5,
    fetchImpl: mockFetch,
  });

  const result = await client.execute('query { products(first: 1) { edges { node { id } } } }');
  assert.equal(calls, 2);
  assert.deepEqual(result.data.products.edges, []);
});

test('ShopifyGraphQLClient surfaces non-throttled GraphQL errors without retrying', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        errors: [{ message: 'Field does not exist on Product' }],
      }),
    };
  };

  const client = new ShopifyGraphQLClient({
    storeDomain: 'demo-test-store.myshopify.com',
    accessToken: 'shpat_valid_mock_token_123',
    maxRetries: 2,
    retryBaseMs: 5,
    fetchImpl: mockFetch,
  });

  await assert.rejects(() => client.execute('query { invalid }'), ShopifyGraphQLError);
  assert.equal(calls, 1);
});

test('ShopifyGraphQLClient retries network failures and throws ShopifyApiError after exhaustion', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    throw new Error('ECONNRESET');
  };

  const client = new ShopifyGraphQLClient({
    storeDomain: 'demo-test-store.myshopify.com',
    accessToken: 'shpat_valid_mock_token_123',
    maxRetries: 2,
    retryBaseMs: 5,
    fetchImpl: mockFetch,
  });

  await assert.rejects(() => client.execute('query { shop { name } }'), ShopifyApiError);
  assert.equal(calls, 3);
});
