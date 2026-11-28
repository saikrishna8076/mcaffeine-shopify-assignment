# API Documentation — Parts 2 & 3

All APIs return structured JSON errors:
```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human readable summary"
  }
}
```

---

## Part 2 — Shopify Product Management API (`http://localhost:3001`)

### 1. `GET /api/products`
Query Shopify products using Admin GraphQL API `2026-10`.
- **Query params**: `limit` (`1..100`), `cursor` (`endCursor`), `status` (`ACTIVE|ARCHIVED|DRAFT`), `search`
- **Sample response (`200`)**:
```json
{
  "success": true,
  "data": [
    {
      "id": "gid://shopify/Product/101",
      "title": "Espresso Body Wash",
      "status": "ACTIVE",
      "vendor": "mCaffeine",
      "variants": [
        {
          "id": "gid://shopify/ProductVariant/201",
          "price": "399.00",
          "compareAtPrice": "449.00",
          "inventoryQuantity": 30,
          "inventoryItemId": "gid://shopify/InventoryItem/301"
        }
      ]
    }
  ],
  "pageInfo": { "hasNextPage": true, "endCursor": "eyJsYXN0X2lkIjoxMDF9" }
}
```

### 2. `POST /api/products`
Creates a product (`productCreate`), configures default variant price/SKU (`productVariantsBulkUpdate`), and sets location-scoped inventory (`inventoryActivate` + `inventorySetQuantities @idempotent`).
- **Body**:
```json
{
  "title": "Coffee Glow Serum",
  "descriptionHtml": "<p>Vitamin C + Coffee serum</p>",
  "vendor": "mCaffeine",
  "productType": "Face Care",
  "status": "DRAFT",
  "tags": ["coffee", "serum"],
  "price": "599.00",
  "compareAtPrice": "699.00",
  "sku": "MC-SERUM-01",
  "inventoryQuantity": 40
}
```

### 3. `PUT /api/products/:id`
Updates product fields (`productUpdate`), variant pricing (`productVariantsBulkUpdate`), and inventory (`inventorySetQuantities` with `changeFromQuantity`, or `inventoryAdjustQuantities` via `inventoryDelta`).

### 4. `POST /api/webhooks/products-update`
Requires `X-Shopify-Hmac-Sha256` computed over the raw JSON body and `X-Shopify-Webhook-Id` for idempotency.

---

## Part 3 — Centralized Master Logs API (`http://localhost:3002`)

### 1. `POST /api/stores/connect`
Admin-authenticated endpoint. Verifies `shopDomain` + `accessToken` live against Shopify Admin GraphQL (`shop { id name myshopifyDomain }`), encrypts credentials with AES-256-GCM, and registers the store.

### 2. `GET /api/stores`
Lists connected stores (never returns `token_reference` or secrets).

### 3. `POST /api/webhooks/shopify`
Ingests multi-store Shopify webhooks (`products/*`, `collections/*`, `discounts/*`, `themes/*`).
- **Required Headers**: `X-Shopify-Shop-Domain`, `X-Shopify-Topic`, `X-Shopify-Hmac-Sha256`, `X-Shopify-Webhook-Id`
- **Sample Payload (Redacted `products/update`)**:
```json
{
  "id": 8800112233,
  "admin_graphql_api_id": "gid://shopify/Product/8800112233",
  "title": "Naked & Raw Coffee Body Scrub",
  "status": "active",
  "vendor": "mCaffeine",
  "updated_at": "2026-11-27T11:30:00Z",
  "variants": [
    { "id": 9900112233, "title": "100g", "price": "449.00", "sku": "MC-SCRUB-100" }
  ]
}
```
- **Responses**: `202 Accepted` (queued for processing) or `200 OK` (`{ "duplicate": true }`).

### 4. `GET /api/webhooks/deliveries`
Lists recent webhook deliveries. Requires dashboard authentication; signed tenant tokens receive only deliveries for their claimed store IDs. Admin credentials can use `limit` (`1..100`, default `50`) to control the result size.

### 5. `GET /api/activities`
Filters: `storeId`, `resourceType`, `action`, `actorType`, `startDate`, `endDate`, `search`, `page`, `limit`.
Returns UTC timestamps plus formatted `Asia/Kolkata` (`IST`) timestamps.

### 6. `GET /api/activities/summary`
Returns `{ totalEvents, eventsToday, activeStores, mostCommonActivityType, breakdownByType }`.

### 7. `GET /api/activities/:id`
Returns full activity detail, changed fields, before/after snapshot diff (when available), and webhook delivery metadata.

### 8. `GET /api/activities/export`
Exports up to 5,000 filtered activities as `text/csv` with IST timestamps and formula-injection protection.
