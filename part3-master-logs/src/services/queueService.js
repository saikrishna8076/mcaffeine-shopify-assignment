const crypto = require('crypto');
const logger = require('../utils/logger');
const { normalizeWebhookEvent } = require('./eventNormalizer');

class WebhookQueueService {
  constructor(pool, options = {}) {
    this.pool = pool;
    this.maxRetries = options.maxRetries ?? 3;
    this.retryDelayMs = options.retryDelayMs ?? 1000;
    this.pendingTimers = new Set();
  }

  /**
   * Persists the raw delivery first (status = 'queued') with a UNIQUE constraint on
   * (shop_domain, idempotency_key) so duplicate Shopify deliveries are rejected atomically,
   * and schedules reliable asynchronous processing.
   */
  async enqueueDelivery({ store, topic, deliveryId, idempotencyKey, payload, headers }) {
    const deliveryRowId = crypto.randomUUID();
    const triggeredAt = headers['x-shopify-triggered-at'] || payload?.updated_at || null;
    const safeHeaders = {
      topic,
      deliveryId,
      shopDomain: store.shop_domain,
      apiVersion: headers['x-shopify-api-version'] || null,
      triggeredAt,
      eventSource: headers['x-event-source'] || 'shopify_webhook',
    };

    // Fast duplicate check + atomic DB unique-constraint guard for concurrency
    const existingRes = await this.pool.query(
      `SELECT id FROM webhook_deliveries WHERE shop_domain = $1 AND idempotency_key = $2 LIMIT 1`,
      [store.shop_domain, idempotencyKey]
    );
    if (existingRes.rows.length > 0) {
      logger.info('Duplicate webhook delivery ignored', {
        shopDomain: store.shop_domain,
        idempotencyKey,
      });
      return { duplicate: true, deliveryId: null, status: 'duplicate' };
    }

    const insertSql = `
      INSERT INTO webhook_deliveries (
        id, store_id, shop_domain, topic, delivery_id, idempotency_key,
        event_timestamp_utc, received_at_utc, processing_status, raw_payload, headers_meta
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), 'queued', $8::jsonb, $9::jsonb)
      ON CONFLICT (shop_domain, idempotency_key) DO NOTHING
      RETURNING id, store_id, shop_domain, topic, delivery_id, processing_status, received_at_utc
    `;

    let rows = [];
    try {
      const res = await this.pool.query(insertSql, [
        deliveryRowId,
        store.id,
        store.shop_domain,
        topic,
        deliveryId,
        idempotencyKey,
        triggeredAt ? new Date(triggeredAt) : null,
        JSON.stringify(payload),
        JSON.stringify(safeHeaders),
      ]);
      rows = res.rows;
    } catch (err) {
      if (err.code === '23505') {
        rows = [];
      } else {
        throw err;
      }
    }

    if (rows.length === 0) {
      logger.info('Duplicate webhook delivery ignored at database boundary', {
        shopDomain: store.shop_domain,
        idempotencyKey,
      });
      return { duplicate: true, deliveryId: null, status: 'duplicate' };
    }

    const delivery = rows[0];

    // Trigger background processing via queue (non-blocking for fast 202 response to Shopify)
    const jobPromise = this.scheduleProcessing(delivery.id, store, payload, headers);
    return {
      duplicate: false,
      deliveryId: delivery.id,
      status: delivery.processing_status,
      // Expose promise only for deterministic testing if caller chooses to await
      _processingPromise: jobPromise,
    };
  }

  scheduleProcessing(deliveryRowId, store, payload, headers) {
    return new Promise((resolve) => {
      const timer = setImmediate(async () => {
        try {
          const result = await this.processWithRetries(deliveryRowId, store, payload, headers);
          resolve(result);
        } catch (err) {
          resolve({ status: 'dead_letter', error: err.message });
        }
      });
      this.pendingTimers.add(timer);
    });
  }

  async processWithRetries(deliveryRowId, store, payload, headers, attempt = 0) {
    try {
      await this.pool.query(
        `UPDATE webhook_deliveries SET processing_status = 'processing' WHERE id = $1`,
        [deliveryRowId]
      );

      const { rows: deliveryRows } = await this.pool.query(
        `SELECT topic, delivery_id FROM webhook_deliveries WHERE id = $1`,
        [deliveryRowId]
      );
      const delivery = deliveryRows[0];

      const result = await this.processSingleEvent({
        deliveryRowId,
        store,
        topic: delivery.topic,
        deliveryId: delivery.delivery_id,
        payload,
        headers,
      });

      await this.pool.query(
        `UPDATE webhook_deliveries
         SET processing_status = 'processed', processed_at_utc = NOW(), error_summary = NULL
         WHERE id = $1`,
        [deliveryRowId]
      );

      return { status: 'processed', activityId: result.activityId };
    } catch (err) {
      const nextAttempt = attempt + 1;
      const isDeadLetter = nextAttempt > this.maxRetries;

      await this.pool.query(
        `UPDATE webhook_deliveries
         SET processing_status = $2, retry_count = $3, error_summary = $4
         WHERE id = $1`,
        [
          deliveryRowId,
          isDeadLetter ? 'dead_letter' : 'failed',
          nextAttempt,
          err.message.slice(0, 500),
        ]
      );

      logger.error('Webhook delivery processing failed', {
        deliveryRowId,
        attempt: nextAttempt,
        isDeadLetter,
        error: err.message,
      });

      if (!isDeadLetter) {
        await new Promise((r) => setTimeout(r, this.retryDelayMs * nextAttempt));
        return this.processWithRetries(deliveryRowId, store, payload, headers, nextAttempt);
      }

      return { status: 'dead_letter', error: err.message };
    }
  }

  async processSingleEvent({ deliveryRowId, store, topic, deliveryId, payload, headers }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // Check for an existing snapshot to compute genuine before/after diffs & detect out-of-order arrival
      const normalizedPrecheck = normalizeWebhookEvent({
        storeId: store.id,
        topic,
        deliveryId,
        payload,
        headers,
      });

      const snapRes = await client.query(
        `SELECT snapshot, event_timestamp_utc
         FROM resource_snapshots
         WHERE store_id = $1 AND resource_type = $2 AND resource_id = $3`,
        [store.id, normalizedPrecheck.resourceType, normalizedPrecheck.resourceId]
      );
      const previousSnapshotRecord = snapRes.rows[0] || null;

      const normalized = normalizeWebhookEvent({
        storeId: store.id,
        topic,
        deliveryId,
        payload,
        headers,
        previousSnapshotRecord,
      });

      const activityId = crypto.randomUUID();
      await client.query(
        `INSERT INTO activities (
          id, store_id, delivery_id, source_event_id, resource_type, resource_id,
          resource_name, action, description, actor_id, actor_name, actor_type,
          source, changed_fields, previous_values, updated_values,
          attribution_status, is_out_of_order, event_timestamp_utc, received_at_utc
        )
        VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11, $12,
          $13, $14::jsonb, $15::jsonb, $16::jsonb,
          $17, $18, $19, NOW()
        )
        ON CONFLICT (store_id, source_event_id) DO NOTHING`,
        [
          activityId,
          normalized.storeId,
          deliveryRowId,
          normalized.sourceEventId,
          normalized.resourceType,
          normalized.resourceId,
          normalized.resourceName,
          normalized.action,
          normalized.description,
          normalized.actorId,
          normalized.actorName,
          normalized.actorType,
          normalized.source,
          JSON.stringify(normalized.changedFields),
          normalized.previousValues ? JSON.stringify(normalized.previousValues) : null,
          normalized.updatedValues ? JSON.stringify(normalized.updatedValues) : null,
          normalized.attributionStatus,
          normalized.isOutOfOrder,
          normalized.eventTimestampUtc,
        ]
      );

      // Only update resource snapshot when event is NOT out-of-order
      if (!normalized.isOutOfOrder) {
        if (normalized.action === 'deleted') {
          await client.query(
            `DELETE FROM resource_snapshots WHERE store_id = $1 AND resource_type = $2 AND resource_id = $3`,
            [store.id, normalized.resourceType, normalized.resourceId]
          );
        } else if (normalized.currentSnapshot) {
          await client.query(
            `INSERT INTO resource_snapshots (
              store_id, resource_type, resource_id, snapshot, event_timestamp_utc, updated_at_utc
            )
            VALUES ($1, $2, $3, $4::jsonb, $5, NOW())
            ON CONFLICT (store_id, resource_type, resource_id) DO UPDATE SET
              snapshot = EXCLUDED.snapshot,
              event_timestamp_utc = EXCLUDED.event_timestamp_utc,
              updated_at_utc = NOW()`,
            [
              store.id,
              normalized.resourceType,
              normalized.resourceId,
              JSON.stringify(normalized.currentSnapshot),
              normalized.eventTimestampUtc,
            ]
          );
        }
      }

      await client.query('COMMIT');
      return { activityId };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async listDeliveries(limit = 50, allowedStoreIds = null) {
    const params = [limit];
    let scopeClause = '';
    if (Array.isArray(allowedStoreIds)) {
      scopeClause = 'WHERE store_id = ANY($2::uuid[])';
      params.push(allowedStoreIds);
    }

    const { rows } = await this.pool.query(
      `SELECT id, store_id, shop_domain, topic, delivery_id, processing_status, retry_count, error_summary, received_at_utc, processed_at_utc
       FROM webhook_deliveries
       ${scopeClause}
       ORDER BY received_at_utc DESC
       LIMIT $1`,
      params
    );
    return rows;
  }

  /**
   * Recovers deliveries left in queued/processing/failed state after a server restart.
   */
  async recoverPendingDeliveries() {
    const { rows } = await this.pool.query(
      `SELECT
         wd.id, wd.retry_count, wd.raw_payload, wd.headers_meta,
         s.id AS store_id, s.shop_domain, s.store_name
       FROM webhook_deliveries wd
       JOIN stores s ON s.id = wd.store_id
       WHERE wd.processing_status IN ('queued', 'processing', 'failed')
         AND wd.retry_count <= $1
       ORDER BY wd.received_at_utc ASC`,
      [this.maxRetries]
    );

    if (rows.length === 0) {
      return { recoveredCount: 0, promises: [] };
    }

    const promises = rows.map((row) => {
      const store = {
        id: row.store_id,
        shop_domain: row.shop_domain,
        store_name: row.store_name,
      };
      const meta = row.headers_meta || {};
      const headers = {
        ...(meta.apiVersion ? { 'x-shopify-api-version': meta.apiVersion } : {}),
        ...(meta.triggeredAt ? { 'x-shopify-triggered-at': meta.triggeredAt } : {}),
        ...(meta.eventSource ? { 'x-event-source': meta.eventSource } : {}),
      };
      const payload =
        typeof row.raw_payload === 'string' ? JSON.parse(row.raw_payload) : row.raw_payload;

      return this.processWithRetries(row.id, store, payload, headers, row.retry_count || 0);
    });

    logger.info('Recovered pending webhook deliveries on startup', {
      recoveredCount: rows.length,
    });

    return { recoveredCount: rows.length, promises };
  }
}

module.exports = { WebhookQueueService };
