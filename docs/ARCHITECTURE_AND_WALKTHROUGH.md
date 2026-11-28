# Architecture & Technical Walkthrough (Part 3 Master Logs)

## 1. System Architecture Diagram

```mermaid
flowchart LR
  S1["Shopify Store A\n(Webhooks)"] --> ING["Webhook Ingestion\nPOST /api/webhooks/shopify"]
  S2["Shopify Store B\n(Webhooks)"] --> ING
  CI["Git / CI-CD Pipeline\n(Theme Deploys - Proposed/Header)"] -.-> ING

  ING --> HMAC["HMAC-SHA256 Verifier\n(Raw Body + Timing-Safe)"]
  HMAC --> DEL["Persist Raw Delivery\n(webhook_deliveries)\nUNIQUE(shop_domain, idempotency_key)"]
  DEL --> Q["Async Queue & Retry Worker\n(Backoff -> dead_letter)"]
  Q --> NORM["Event Normalizer &\nActor Resolver"]
  NORM --> SNAP["Snapshot Diff Engine\n(resource_snapshots)"]
  SNAP --> ACT["PostgreSQL Activities Table\n(UTC Timestamps + JSONB Diffs)"]
  ACT --> API["REST APIs\n/api/activities, /summary, /export"]
  API --> UI["Centralized Admin Dashboard\n(IST Conversion, Filters, Modal, 30s Refresh)"]
```

---

## 2. Database Schema Overview (`001_initial_schema.sql`)

Why **PostgreSQL**?
Audit logs require relational tenant isolation (`stores` → `activities`), strict uniqueness constraints for webhook idempotency (`UNIQUE (shop_domain, idempotency_key)`), ACID transactions when updating `activities` + `resource_snapshots` together, and flexible `JSONB` storage for heterogeneous `changed_fields`, `previous_values`, and `updated_values` across products, collections, discounts, and themes.

Tables:
1. `stores` — UUID PK, `store_name`, `shop_domain` (UNIQUE), `installation_status`, `token_reference` (AES-256-GCM encrypted), `webhook_secret_reference`, `api_version`, `scopes`, `connected_at`.
2. `webhook_deliveries` — UUID PK, `store_id` FK, `topic`, `delivery_id`, `idempotency_key`, `processing_status` (`queued|processing|processed|duplicate|failed|dead_letter`), `retry_count`, `error_summary`, `raw_payload` (JSONB).
3. `activities` — UUID PK, `store_id` FK, `delivery_id` FK, `source_event_id`, `resource_type`, `resource_id`, `resource_name`, `action`, `description`, `actor_id`, `actor_name`, `actor_type`, `source`, `changed_fields` (JSONB), `previous_values` (JSONB), `updated_values` (JSONB), `attribution_status`, `is_out_of_order`, `event_timestamp_utc`, `received_at_utc`.
4. `resource_snapshots` — Composite PK `(store_id, resource_type, resource_id)` storing the latest known resource state + `event_timestamp_utc` to compute honest field-level before/after diffs without fabricating data.

---

## 3. Seven Architecture Walkthrough Topics

### Topic 1: Multi-Store Onboarding, Authentication & Disconnection
- **Implemented MVP**: `POST /api/stores/connect` accepts `shopDomain` and `accessToken`, queries Shopify Admin GraphQL (`shop { id name myshopifyDomain } currentAppInstallation { accessScopes { handle } }`) to prove the token is valid, encrypts the token with AES-256-GCM (`enc:v1:...`) into `token_reference`, records the store in `stores`, and optionally registers Shopify webhooks via `webhookSubscriptionCreate` (`uri`, `format: JSON`) when `PUBLIC_WEBHOOK_BASE_URL` or `webhookCallbackUrl` is provided.
- **Production OAuth Flow**: Replace manual token entry with Shopify OAuth 2.0 Authorization Code Grant (`GET /auth` → HMAC + `state` nonce check → `POST /admin/oauth/access_token`) and handle `app/uninstalled` webhooks to mark `installation_status = 'disconnected'` and revoke stored tokens immediately.

### Topic 2: Webhook Verification, Deduplication & Processing
- **Verification**: Express captures exact raw bytes (`req.rawBody`) before JSON parsing. `verifyShopifyWebhook` resolves the store by `X-Shopify-Shop-Domain`, decrypts any per-store webhook secret (or falls back to `SHOPIFY_WEBHOOK_SECRET`), and compares `X-Shopify-Hmac-Sha256` with `crypto.timingSafeEqual`.
- **Deduplication**: Deliveries are inserted into `webhook_deliveries` with `UNIQUE (shop_domain, idempotency_key)` using `X-Shopify-Webhook-Id` (or deterministic SHA-256 fallback). Duplicate deliveries return `200 { duplicate: true }` atomically.
- **Processing & Crash Recovery**: Enqueued asynchronously (`202 Accepted` returned fast to Shopify within its 5-second timeout window), retried with backoff up to `QUEUE_MAX_RETRIES`, and transitioned to `dead_letter` with `error_summary` if permanently failing. On server startup, `WebhookQueueService.recoverPendingDeliveries()` re-schedules any `queued`, `processing`, or retryable `failed` rows left in PostgreSQL after a restart.

### Topic 3: Out-of-Order & Late Event Handling
- Shopify does not guarantee strict FIFO webhook delivery order.
- We store `event_timestamp_utc` (from `X-Shopify-Triggered-At` or payload `updated_at`) separately from `received_at_utc`.
- During processing, `resource_snapshots.event_timestamp_utc` is compared against the incoming `event_timestamp_utc`. If an older event arrives after a newer snapshot is already recorded, `is_out_of_order` is flagged `true`, the newer snapshot is preserved (preventing state regression), and `previous_values` is left `null` rather than computing an inaccurate diff.

### Topic 4: Actor Identification & Attribution Limits
- **Critical Shopify Limitation**: Standard Shopify resource webhooks (`products/update`, `collections/update`, `discounts/update`, etc.) **do not include the staff member or collaborator ID** who clicked Save in Shopify Admin.
- **Implemented Behaviour**: `resolveActor()` never guesses or defaults to the store owner. When actor metadata is absent, it records `actorType = 'unknown'`, `actorName = 'Unknown / not supplied by event source'`, and `attributionStatus = 'unavailable'`. When explicit metadata is present (e.g., `app_id` or CI/CD deployment actor headers), it records `human`, `app`, `api`, or `deployment`.
- **Proposed Supplement**: Poll Shopify Admin GraphQL `events(first: 50, query: ...)` (`BasicEvent.attributeToUser` / `attributeToApp`) on a short schedule to enrich recent activities with human/app attribution where Shopify exposes timeline events (note: Shopify Plus Audit Logs or partner/staff timelines still have plan- and scope-dependent limits).

### Topic 5: Theme & Code Change Tracking (Shopify Admin vs Git/CI)
- **Implemented MVP**: Tracks Shopify `themes/create`, `themes/update`, `themes/delete`, and `themes/publish` webhooks, plus recognizes `x-event-source` / deployment actor payloads for CI/CD theme publish events.
- **Shopify Admin Theme Editor / Asset API**: `themes/update` notifies that a theme changed (and `role` changes like `main`), but **does not emit a line-by-line Liquid/CSS diff**. Capturing file-level Admin edits requires polling the theme files API (`theme.files` in GraphQL) and hashing file contents between intervals.
- **Git / CI-CD Deployments**: In production, add a dedicated `POST /api/webhooks/github` (verified via `X-Hub-Signature-256`) listening to `deployment_status` / `push` workflows (e.g., `shopify theme push`), recording commit SHA, author, branch, PR link, and target theme ID with `actor_type = 'deployment'`.

### Topic 6: Scaling Ingestion & Querying
- **Implemented MVP**: Connection-pooled PostgreSQL (`pg.Pool`), composite index `(store_id, event_timestamp_utc DESC)`, indexed filters (`resource_type`, `action`, `actor_type`), and an in-process retry queue persisted in `webhook_deliveries`.
- **Production Scaling Path**:
  1. Decouple ingestion into a stateless Edge/API tier pushing verified payloads to **Redis/BullMQ**, **SQS**, or **Kafka** (partitioned by `store_id` for per-tenant ordering).
  2. Partition PostgreSQL `activities` monthly by `event_timestamp_utc` (`RANGE` partitioning) and add GIN indexes on `changed_fields` if JSONB search grows.
  3. Switch dashboard polling (30s) to **Server-Sent Events (SSE)** or **WebSockets** backed by Redis Pub/Sub.
  4. Replace `OFFSET` pagination with keyset cursor pagination `(event_timestamp_utc, id)` for deep historical scans.

### Topic 7: Data Retention, Access Control & Privacy
- **Retention Policy (Proposed)**:
  - Hot `activities` in PostgreSQL: **90–365 days** (configurable per tenant plan).
  - `webhook_deliveries.raw_payload`: purge or archive to cold object storage (S3/GCS with lifecycle rules) after **30 days** to minimize PII exposure and storage bloat while keeping normalized audit summaries.
- **Access Control & PII**:
  - Store credentials encrypted at rest (`AES-256-GCM`) and never returned in APIs or logs.
  - Tenant isolation enforced via `X-Tenant-Store-Ids` / authenticated JWT store claims; CSV exports neutralize spreadsheet formula injection (`=`, `+`, `-`, `@`).
  - Optional `DASHBOARD_API_KEY` protects store and activity endpoints in production; RBAC roles (`org_admin`, `store_auditor`, `read_only`) are proposed for multi-user teams.

---

## 4. Implemented vs Proposed Summary

| Capability | Implemented in Prototype | Proposed Future Improvement |
| --- | --- | --- |
| Multi-store registration & encrypted token ref | Live Shopify GraphQL auth check + AES-256-GCM | Full Shopify OAuth 2.0 + auto `webhookSubscriptionCreate` + `app/uninstalled` |
| Webhook verification & idempotency | Raw-body HMAC-SHA256 + DB unique constraint | Dedicated Redis/SQS queue workers + dead-letter replay UI |
| Event normalization | Products, Collections, Discounts, Themes | Shopify `events` GraphQL enrichment + GitHub Actions webhook endpoint |
| Before/after field diffs | Snapshot-based diffing + out-of-order protection | GraphQL hydration for sparse webhooks + theme file content hashing |
| Dashboard & Export | Store selector, KPIs, filters, search, pagination, modal, IST, CSV, 30s auto-refresh | SSE live stream, Slack/Email high-risk alerts, deployment-window violation flags |
