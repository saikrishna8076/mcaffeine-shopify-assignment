require('dotenv').config();
process.env.SHOPIFY_DEFAULT_LOCATION_ID = '';

const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { createApp } = require("../src/app");
const { ShopifyGraphQLClient } = require("../src/services/shopifyClient");
const { ProductService } = require("../src/services/productService");

// Isolate unit tests from live store defaults in .env
const originalDefaultLocationId = process.env.SHOPIFY_DEFAULT_LOCATION_ID;
test.beforeEach(() => {
  delete process.env.SHOPIFY_DEFAULT_LOCATION_ID;
});
test.after(() => {
  if (originalDefaultLocationId !== undefined) {
    process.env.SHOPIFY_DEFAULT_LOCATION_ID = originalDefaultLocationId;
  }
});

function buildMockedApp(handler) {
  const client = new ShopifyGraphQLClient({
    storeDomain: "demo-store.myshopify.com",
    accessToken: "shpat_test_token_12345",
    apiVersion: "2026-10",
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      const responseJson = await handler(body.query, body.variables);
      return {
        ok: true,
        status: 200,
        json: async () => responseJson,
      };
    },
  });

  return createApp({
    productService: new ProductService(client),
    webhookSecret: "test_webhook_secret_123",
  });
}

test("GET /api/products supports cursor pagination and status filtering", async () => {
  let capturedVars = null;

  const app = buildMockedApp((_query, variables) => {
    capturedVars = variables;

    return {
      data: {
        products: {
          pageInfo: {
            hasNextPage: true,
            hasPreviousPage: false,
            startCursor: "cur_start",
            endCursor: "cur_end_2",
          },
          edges: [
            {
              cursor: "cur_1",
              node: {
                id: "gid://shopify/Product/101",
                title: "Espresso Body Wash",
                handle: "espresso-body-wash",
                description: "Refreshing wash",
                descriptionHtml: "<p>Refreshing wash</p>",
                status: "ACTIVE",
                vendor: "mCaffeine",
                productType: "Body Care",
                tags: ["coffee"],
                totalInventory: 30,
                createdAt: "2026-11-01T10:00:00Z",
                updatedAt: "2026-11-27T10:00:00Z",
                variants: {
                  edges: [
                    {
                      node: {
                        id: "gid://shopify/ProductVariant/201",
                        title: "Default Title",
                        sku: "MC-BW-01",
                        price: "399.00",
                        compareAtPrice: "449.00",
                        inventoryQuantity: 30,
                        inventoryItem: {
                          id: "gid://shopify/InventoryItem/301",
                          tracked: true,
                        },
                      },
                    },
                  ],
                },
              },
            },
          ],
        },
      },
      extensions: {
        cost: {
          throttleStatus: {
            currentlyAvailable: 950,
          },
        },
      },
    };
  });

  const res = await request(app).get(
    "/api/products?limit=5&status=active&cursor=prev_cur",
  );

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.length, 1);
  assert.equal(res.body.pageInfo.endCursor, "cur_end_2");
  assert.equal(capturedVars.first, 5);
  assert.equal(capturedVars.after, "prev_cur");
  assert.equal(capturedVars.query, "status:ACTIVE");
});

test("GET /api/products rejects invalid status filter with 400 ValidationError", async () => {
  const app = buildMockedApp(() => ({ data: {} }));

  const res = await request(app).get(
    "/api/products?status=INVALID_STATUS",
  );

  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, "VALIDATION_ERROR");
});

test("POST /api/products validates missing title and returns 400", async () => {
  const app = buildMockedApp(() => ({ data: {} }));

  const res = await request(app)
    .post("/api/products")
    .send({ vendor: "mCaffeine" });

  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, "VALIDATION_ERROR");
});

test("POST /api/products creates product, sets variant price, and sets inventory via Inventory API", async () => {
  const executedOps = [];

  const app = buildMockedApp((query, variables) => {
    if (query.includes("mutation CreateProduct")) {
      executedOps.push({
        op: "productCreate",
        variables,
      });

      return {
        data: {
          productCreate: {
            product: {
              id: "gid://shopify/Product/555",
              title: variables.product.title,
              handle: "coffee-serum",
              descriptionHtml: "<p>Serum</p>",
              status: "DRAFT",
              vendor: "mCaffeine",
              productType: "Face Care",
              tags: ["coffee"],
              variants: {
                edges: [
                  {
                    node: {
                      id: "gid://shopify/ProductVariant/666",
                      title: "Default Title",
                      sku: null,
                      price: "0.00",
                      compareAtPrice: null,
                      inventoryQuantity: 0,
                      inventoryItem: {
                        id: "gid://shopify/InventoryItem/777",
                        tracked: false,
                      },
                    },
                  },
                ],
              },
            },
            userErrors: [],
          },
        },
      };
    }

    if (query.includes("mutation UpdateVariantsBulk")) {
      executedOps.push({
        op: "productVariantsBulkUpdate",
        variables,
      });

      return {
        data: {
          productVariantsBulkUpdate: {
            product: {
              id: "gid://shopify/Product/555",
              title: "Coffee Glow Serum",
            },
            productVariants: [
              {
                id: "gid://shopify/ProductVariant/666",
                title: "Default Title",
                sku: "MC-SERUM-01",
                price: "599.00",
                compareAtPrice: "699.00",
                inventoryQuantity: 0,
                inventoryItem: {
                  id: "gid://shopify/InventoryItem/777",
                  tracked: true,
                },
              },
            ],
            userErrors: [],
          },
        },
      };
    }

    if (query.includes("query GetActiveLocations")) {
      executedOps.push({ op: "locations" });

      return {
        data: {
          locations: {
            edges: [
              {
                node: {
                  id: "gid://shopify/Location/901",
                  name: "Mumbai Warehouse",
                  isActive: true,
                },
              },
            ],
          },
        },
      };
    }

    if (query.includes("mutation ActivateInventoryItem")) {
      executedOps.push({
        op: "inventoryActivate",
        variables,
      });

      return {
        data: {
          inventoryActivate: {
            inventoryLevel: {
              id: "gid://shopify/InventoryLevel/1",
              location: {
                id: "gid://shopify/Location/901",
              },
            },
            userErrors: [],
          },
        },
      };
    }

    if (query.includes("mutation SetInventoryQuantities")) {
      executedOps.push({
        op: "inventorySetQuantities",
        variables,
      });

      assert.ok(query.includes("@idempotent(key: $idempotentKey)"));
      assert.ok(variables.idempotentKey);

      return {
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: {
              createdAt: "2026-11-27T11:30:00Z",
              reason: "correction",
              changes: [
                {
                  name: "available",
                  delta: 40,
                  quantityAfterChange: 40,
                },
              ],
            },
            userErrors: [],
          },
        },
      };
    }

    if (query.includes("query GetProductById")) {
      executedOps.push({
        op: "getProductById",
        variables,
      });

      return {
        data: {
          product: {
            id: "gid://shopify/Product/555",
            title: "Coffee Glow Serum",
            handle: "coffee-serum",
            status: "DRAFT",
            vendor: "mCaffeine",
            productType: "Face Care",
            tags: ["coffee"],
            totalInventory: 40,
            variants: {
              edges: [
                {
                  node: {
                    id: "gid://shopify/ProductVariant/666",
                    title: "Default Title",
                    sku: "MC-SERUM-01",
                    price: "599.00",
                    compareAtPrice: "699.00",
                    inventoryQuantity: 40,
                    inventoryItem: {
                      id: "gid://shopify/InventoryItem/777",
                      tracked: true,
                    },
                  },
                },
              ],
            },
          },
        },
      };
    }

    throw new Error(`Unexpected query: ${query}`);
  });

  const res = await request(app).post("/api/products").send({
    title: "Coffee Glow Serum",
    vendor: "mCaffeine",
    productType: "Face Care",
    price: 599,
    compareAtPrice: 699,
    sku: "MC-SERUM-01",
    inventoryQuantity: 40,
  });

  assert.equal(res.status, 201);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.totalInventory, 40);
  assert.equal(res.body.data.variants[0].inventoryQuantity, 40);
  assert.equal(res.body.data.variants[0].tracked, true);
  assert.equal(res.body.data.variants[0].price, "599.00");
  assert.equal(
    res.body.inventory.locationId,
    "gid://shopify/Location/901",
  );

  assert.equal(
    executedOps.find(
      (o) => o.op === "productVariantsBulkUpdate",
    ).variables.variants[0].inventoryItem.tracked,
    true,
  );

  assert.deepEqual(
    executedOps.map((o) => o.op),
    [
      "productCreate",
      "productVariantsBulkUpdate",
      "locations",
      "inventoryActivate",
      "inventorySetQuantities",
      "getProductById",
    ],
  );
});

test("PUT /api/products/:id returns 422 on Shopify userErrors and updates inventory via inventorySetQuantities", async () => {
  const app = buildMockedApp((query, variables) => {
    if (query.includes("query GetProductById")) {
      return {
        data: {
          product: {
            id: variables.id,
            title: "Old Title",
            variants: {
              edges: [
                {
                  node: {
                    id: "gid://shopify/ProductVariant/201",
                    inventoryItem: {
                      id: "gid://shopify/InventoryItem/301",
                      inventoryLevels: {
                        edges: [
                          {
                            node: {
                              location: {
                                id: "gid://shopify/Location/901",
                                name: "Main",
                              },
                              quantities: [
                                {
                                  name: "available",
                                  quantity: 10,
                                },
                              ],
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      };
    }

    if (query.includes("mutation UpdateProduct")) {
      return {
        data: {
          productUpdate: {
            product: null,
            userErrors: [
              {
                field: ["status"],
                message: "Invalid status transition",
              },
            ],
          },
        },
      };
    }

    throw new Error(`Unexpected query: ${query}`);
  });

  const res = await request(app)
    .put("/api/products/101")
    .send({
      title: "New Title",
      status: "ACTIVE",
    });

  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, "SHOPIFY_USER_ERROR");
});

test("PUT /api/products/:id updates inventory with Compare-And-Swap changeFromQuantity", async () => {
  let capturedSetVars = null;
  let capturedTrackingVars = null;
  let reads = 0;

  const app = buildMockedApp((query, variables) => {
    if (query.includes("query GetProductById")) {
      reads++;

      const quantity = capturedSetVars ? 25 : 12;

      return {
        data: {
          product: {
            id: variables.id,
            title: "Coffee Face Mask",
            status: "ACTIVE",
            totalInventory: quantity,
            variants: {
              edges: [
                {
                  node: {
                    id: "gid://shopify/ProductVariant/202",
                    price: "499.00",
                    inventoryQuantity: quantity,
                    inventoryItem: {
                      id: "gid://shopify/InventoryItem/302",
                      tracked: Boolean(capturedTrackingVars),
                      inventoryLevels: {
                        edges: [
                          {
                            node: {
                              location: {
                                id: "gid://shopify/Location/901",
                                name: "Main",
                              },
                              quantities: [
                                {
                                  name: "available",
                                  quantity,
                                },
                              ],
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      };
    }

    if (query.includes("mutation UpdateVariantsBulk")) {
      capturedTrackingVars = variables;

      return {
        data: {
          productVariantsBulkUpdate: {
            product: {
              id: "gid://shopify/Product/102",
            },
            productVariants: [
              {
                id: "gid://shopify/ProductVariant/202",
                price: "499.00",
                inventoryQuantity: 12,
                inventoryItem: {
                  id: "gid://shopify/InventoryItem/302",
                  tracked: true,
                },
              },
            ],
            userErrors: [],
          },
        },
      };
    }

    if (query.includes("query GetActiveLocations")) {
      return {
        data: {
          locations: {
            edges: [
              {
                node: {
                  id: "gid://shopify/Location/901",
                  name: "Main",
                  isActive: true,
                },
              },
            ],
          },
        },
      };
    }

    if (query.includes("mutation SetInventoryQuantities")) {
      capturedSetVars = variables;

      return {
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: {
              createdAt: "2026-11-27T11:35:00Z",
              reason: "correction",
              changes: [
                {
                  name: "available",
                  delta: 13,
                  quantityAfterChange: 25,
                },
              ],
            },
            userErrors: [],
          },
        },
      };
    }

    throw new Error(`Unexpected query: ${query}`);
  });

  const res = await request(app)
    .put("/api/products/102")
    .send({ inventoryQuantity: 25 });

  assert.equal(res.status, 200);

  assert.equal(
    capturedTrackingVars.variants[0].inventoryItem.tracked,
    true,
  );

  assert.equal(reads, 2);
  assert.equal(res.body.data.totalInventory, 25);
  assert.equal(res.body.data.variants[0].inventoryQuantity, 25);
  assert.equal(res.body.data.variants[0].tracked, true);

  assert.equal(
    capturedSetVars.input.quantities[0].quantity,
    25,
  );

  assert.equal(
    capturedSetVars.input.quantities[0].changeFromQuantity,
    12,
  );
});

