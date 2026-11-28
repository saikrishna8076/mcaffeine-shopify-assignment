-- Migration 001: Initial Schema for Centralized Shopify Master Logs System
-- All timestamps are stored in UTC (TIMESTAMPTZ). Presentation layer converts to Asia/Kolkata (IST).

CREATE TABLE IF NOT EXISTS stores (
  id UUID PRIMARY KEY,
  store_name TEXT NOT NULL,
  shop_domain TEXT NOT NULL UNIQUE,
  installation_status TEXT NOT NULL DEFAULT 'connected'
    CHECK (installation_status IN ('connected', 'disconnected', 'revoked')),
  token_reference TEXT NOT NULL,
  webhook_secret_reference TEXT,
  api_version TEXT NOT NULL DEFAULT '2026-10',
  scopes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stores_domain ON stores (shop_domain);
CREATE INDEX IF NOT EXISTS idx_stores_status ON stores (installation_status);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id UUID PRIMARY KEY,
  store_id UUID REFERENCES stores(id) ON DELETE CASCADE,
  shop_domain TEXT NOT NULL,
  topic TEXT NOT NULL,
  delivery_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  event_timestamp_utc TIMESTAMPTZ,
  received_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processing_status TEXT NOT NULL DEFAULT 'queued'
    CHECK (processing_status IN ('queued', 'processing', 'processed', 'duplicate', 'failed', 'dead_letter')),
  retry_count INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT,
  raw_payload JSONB NOT NULL,
  headers_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  processed_at_utc TIMESTAMPTZ,
  CONSTRAINT uq_webhook_deliveries_store_idempotency UNIQUE (shop_domain, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_status ON webhook_deliveries (processing_status);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_store ON webhook_deliveries (store_id, received_at_utc DESC);

CREATE TABLE IF NOT EXISTS activities (
  id UUID PRIMARY KEY,
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  delivery_id UUID REFERENCES webhook_deliveries(id) ON DELETE SET NULL,
  source_event_id TEXT NOT NULL,
  resource_type TEXT NOT NULL
    CHECK (resource_type IN (
      'product', 'collection', 'discount', 'theme',
      'page', 'blog', 'navigation', 'store_settings', 'staff', 'app'
    )),
  resource_id TEXT NOT NULL,
  resource_name TEXT,
  action TEXT NOT NULL
    CHECK (action IN ('created', 'updated', 'deleted', 'published', 'activated', 'deactivated')),
  description TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT NOT NULL DEFAULT 'Unknown / not supplied by event source',
  actor_type TEXT NOT NULL DEFAULT 'unknown'
    CHECK (actor_type IN ('human', 'app', 'api', 'deployment', 'unknown')),
  source TEXT NOT NULL DEFAULT 'shopify_webhook',
  changed_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  previous_values JSONB,
  updated_values JSONB,
  attribution_status TEXT NOT NULL DEFAULT 'unavailable'
    CHECK (attribution_status IN ('verified', 'partial', 'unavailable')),
  is_out_of_order BOOLEAN NOT NULL DEFAULT FALSE,
  event_timestamp_utc TIMESTAMPTZ NOT NULL,
  received_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_activities_store_source_event UNIQUE (store_id, source_event_id)
);

CREATE INDEX IF NOT EXISTS idx_activities_store_time ON activities (store_id, event_timestamp_utc DESC);
CREATE INDEX IF NOT EXISTS idx_activities_event_time ON activities (event_timestamp_utc DESC);
CREATE INDEX IF NOT EXISTS idx_activities_resource_type ON activities (resource_type);
CREATE INDEX IF NOT EXISTS idx_activities_action ON activities (action);
CREATE INDEX IF NOT EXISTS idx_activities_actor_type ON activities (actor_type);
CREATE INDEX IF NOT EXISTS idx_activities_received_at ON activities (received_at_utc DESC);

CREATE TABLE IF NOT EXISTS resource_snapshots (
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  event_timestamp_utc TIMESTAMPTZ NOT NULL,
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (store_id, resource_type, resource_id)
);
