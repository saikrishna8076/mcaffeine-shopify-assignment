# Part 2 — Node.js Backend & Shopify Admin GraphQL API

Express.js backend integrating with Shopify Admin GraphQL API (`2026-10`) for product listing (cursor pagination), product creation, product & variant updates, location-aware inventory updates, and HMAC-verified idempotent webhook ingestion.

---

## 1. Shopify API Version & Required Scopes

- **Shopify Admin GraphQL API Version**: `2026-10` (stable release; supported through October 2027).
- **Required Admin API Scopes** (least-privilege):
  - `read_products` — required for `products` and `product` queries.
  - `write_products` — required for `productCreate`, `productUpdate`, `productVariantsBulkCreate`, `productVariantsBulkUpdate`.
  - `read_inventory` — required for reading `inventoryItem` and `inventoryLevels`.
  - `write_inventory` — required for `inventoryActivate`, `inventorySetQuantities`, and `inventoryAdjustQuantities`.
  - `read_locations` — required for resolving the store's active `Location` GID when updating inventory.

---

## 2. Setup & Execution

```bash
cd part2-shopify-backend
npm install
cp .env.example .env
# Edit .env with your SHOPIFY_STORE_DOMAIN, SHOPIFY_ADMIN_ACCESS_TOKEN, and SHOPIFY_WEBHOOK_SECRET
npm run dev
```

Run automated tests (uses `node:test` + `supertest` with mocked Shopify GraphQL responses):
```bash
npm test
```

---

## 3. API Endpoints

### `GET /api/products`
Fetches products via Shopify GraphQL `products` connection with cursor pagination.
- **Query Params**:
  - `limit` (integer `1..100`, default `20`)
  - `cursor` (Shopify `endCursor` string for next page)
  - `status` (`ACTIVE` | `ARCHIVED` | `DRAFT`)
  - `search` (search string passed to Shopify `query` filter)
- **Response (`200`)**: `{ success: true, data: [...], pageInfo: { hasNextPage, endCursor, ... }, meta: { count, throttleStatus } }`

### `POST /api/products`
Creates a product and configures pricing and initial inventory cleanly across Shopify's decoupled resource model:
1. Calls `productCreate(product: $product)` (`ProductCreateInput`) to create the product shell + default variant.
2. Calls `productVariantsBulkUpdate` to set `price`, `compareAtPrice`, `sku`, and `inventoryItem.tracked = true`.
3. If `variants` array is provided, calls `productVariantsBulkCreate`.
4. If `inventoryQuantity` is provided, resolves an active `Location`, calls `inventoryActivate`, and invokes `inventorySetQuantities` with `@idempotent(key: $idempotentKey)` and `changeFromQuantity: null`.

### `PUT /api/products/:id`
Accepts numeric product ID or `gid://shopify/Product/...`.
1. Queries current product + `inventoryLevels` to inspect current available quantity.
2. Updates product fields via `productUpdate(product: $product)` (`ProductUpdateInput`).
3. Updates variant price/compareAtPrice/SKU via `productVariantsBulkUpdate`.
4. Updates inventory via `inventorySetQuantities` (when `inventoryQuantity` is passed, using Compare-And-Swap `changeFromQuantity`) or `inventoryAdjustQuantities` (when `inventoryDelta` is passed). **Never** mutates deprecated variant inventory fields.

### `POST /api/webhooks/products-update`
1. Captures exact raw bytes (`req.rawBody`) during Express JSON parsing.
2. Computes HMAC-SHA256 using `SHOPIFY_WEBHOOK_SECRET` and validates `X-Shopify-Hmac-Sha256` with `crypto.timingSafeEqual`.
3. Validates payload schema via Zod.
4. Enforces idempotency using `X-Shopify-Webhook-Id` (or deterministic fallback SHA-256 hash) so duplicate Shopify deliveries return `200 { duplicate: true }` without creating duplicate records.

---

## 4. API Version-Specific Decisions (`2026-10`)
1. `productCreate` and `productUpdate` use `product: ProductCreateInput!` / `product: ProductUpdateInput!` rather than legacy `ProductInput`.
2. Variant pricing and SKU changes use `productVariantsBulkUpdate` instead of `productUpdate`.
3. `inventorySetQuantities` and `inventoryAdjustQuantities` in `2026-04+` / `2026-10` **require** the `@idempotent(key: $idempotentKey)` directive and `changeFromQuantity` (replacing removed `compareQuantity` / `ignoreCompareQuantity`).
4. Retries handle HTTP `429` (`Retry-After`), HTTP `5xx`, network timeouts (`AbortController`), and GraphQL `THROTTLED` errors using `extensions.cost.throttleStatus` restore rate calculation.

---

## 5. Postman Collection
Import [postman/shopify-assignment-part2.postman_collection.json](./postman/shopify-assignment-part2.postman_collection.json). The webhook request includes a Pre-request Script that automatically signs the raw body with `X-Shopify-Hmac-Sha256`.
