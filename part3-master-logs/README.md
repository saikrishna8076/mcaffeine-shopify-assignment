# Part 3 — Centralized Shopify Master Logs System

A multi-store event-driven audit logging prototype built with **Node.js**, **Express.js**, **PostgreSQL (`pg`)**, and a **vanilla HTML/CSS/JS Admin Dashboard**.

---

## 1. Supported Event Categories (MVP vs Proposed Roadmap)

### Implemented in Working Prototype
- **Products**: `products/create`, `products/update`, `products/delete`
- **Collections**: `collections/create`, `collections/update`, `collections/delete`
- **Discounts**: `discounts/create`, `discounts/update`, `discounts/delete`, `discounts/redeemcode_added`
- **Themes**: `themes/create`, `themes/update`, `themes/delete`, `themes/publish`

### Proposed for Additional Integrations (Documented in Architecture Walkthrough)
- **Pages / Blogs / Articles**: Supported in DB schema (`page`, `blog`), extensible via webhook topics or scheduled GraphQL `events` polling.
- **Navigation / Store Settings / Staff & Access / Apps**: Shopify does not provide comprehensive real-time webhooks for every admin setting or staff permission change; proposed via periodic Shopify Admin GraphQL `events` / `app` query polling and CI/CD webhooks.

---

## 2. Setup & Running Locally

### Option A: PostgreSQL via Docker
```bash
cd part3-master-logs
docker compose up -d
```

### Option B: Existing Local / Cloud PostgreSQL
Create database `shopify_master_logs` and set `DATABASE_URL` in `.env`.

### Configure, Migrate & Start
```bash
cd part3-master-logs
npm install
cp .env.example .env
# Update DATABASE_URL, TOKEN_ENCRYPTION_KEY, and SHOPIFY_WEBHOOK_SECRET in .env
npm run migrate
npm start
```
Open the dashboard at: `http://localhost:3002`

Run automated integration tests (executes real PostgreSQL DDL & SQL queries via `pg-mem`):
```bash
npm test
```

---

## 3. Security & Privacy Controls
- **Zero raw tokens in DB**: Store Admin tokens and per-store webhook secrets are encrypted with **AES-256-GCM** (`enc:v1:...`) via `TOKEN_ENCRYPTION_KEY` before saving `token_reference`.
- **Live credential verification & webhook auto-registration**: `POST /api/stores/connect` queries Shopify Admin GraphQL (`shop { id name myshopifyDomain }`) and refuses to register the store if Shopify rejects authentication. When `PUBLIC_WEBHOOK_BASE_URL` or `webhookCallbackUrl` is provided, it automatically registers supported webhook topics via `webhookSubscriptionCreate`.
- **Restart-resilient MVP queue**: Deliveries are persisted in `webhook_deliveries` before processing; `recoverPendingDeliveries()` automatically re-queues stranded `queued`/`processing`/`failed` deliveries on server startup. (For multi-instance production scaling, replace with Redis/BullMQ or SQS.)
- **Timing-safe HMAC verification**: `POST /api/webhooks/shopify` validates `X-Shopify-Hmac-Sha256` against exact `req.rawBody` bytes using `crypto.timingSafeEqual`.
- **Database-enforced idempotency**: `UNIQUE (shop_domain, idempotency_key)` on `webhook_deliveries` and `UNIQUE (store_id, source_event_id)` on `activities`.
- **Parameterized SQL & Tenant Isolation**: All SQL queries use positional parameters (`$1`, `$2`, ...). Tenant-scoped activity, store, and delivery reads enforce the signed `Bearer tnt.<payload>.<sig>` store claims (or admin `DASHBOARD_API_KEY` + `X-Tenant-Store-Ids`); store connection is admin-only, and untrusted client `X-Tenant-Store-Ids` headers are rejected with `403`. In `NODE_ENV=production`, `DASHBOARD_API_KEY` is strictly required.
- **CSV Formula Injection Protection**: Values starting with `=`, `+`, `-`, `@` are neutralized during CSV export.
