const TOPIC_MAP = {
  'products/create': { resourceType: 'product', action: 'created' },
  'products/update': { resourceType: 'product', action: 'updated' },
  'products/delete': { resourceType: 'product', action: 'deleted' },
  'collections/create': { resourceType: 'collection', action: 'created' },
  'collections/update': { resourceType: 'collection', action: 'updated' },
  'collections/delete': { resourceType: 'collection', action: 'deleted' },
  'discounts/create': { resourceType: 'discount', action: 'created' },
  'discounts/update': { resourceType: 'discount', action: 'updated' },
  'discounts/delete': { resourceType: 'discount', action: 'deleted' },
  'discounts/redeemcode_added': { resourceType: 'discount', action: 'updated' },
  'themes/create': { resourceType: 'theme', action: 'created' },
  'themes/update': { resourceType: 'theme', action: 'updated' },
  'themes/delete': { resourceType: 'theme', action: 'deleted' },
  'themes/publish': { resourceType: 'theme', action: 'published' },
};

function isSupportedTopic(topic) {
  return Boolean(TOPIC_MAP[String(topic || '').toLowerCase()]);
}

function resolveActor(payload = {}, headers = {}) {
  // Never guess or default to store owner when Shopify does not supply actor identity
  const explicitActorName =
    payload.actor_name ||
    payload.actor?.name ||
    headers['x-shopify-actor-name'] ||
    null;
  const explicitActorId =
    payload.actor_id ||
    payload.actor?.id ||
    headers['x-shopify-actor-id'] ||
    null;
  const explicitActorType =
    payload.actor_type ||
    payload.actor?.type ||
    headers['x-shopify-actor-type'] ||
    null;

  if (explicitActorName || explicitActorId) {
    const validTypes = new Set(['human', 'app', 'api', 'deployment', 'unknown']);
    const normalizedType = validTypes.has(String(explicitActorType).toLowerCase())
      ? String(explicitActorType).toLowerCase()
      : 'human';

    return {
      actorId: explicitActorId ? String(explicitActorId) : null,
      actorName: explicitActorName || `Actor ${explicitActorId}`,
      actorType: normalizedType,
      attributionStatus: explicitActorName && explicitActorId ? 'verified' : 'partial',
    };
  }

  if (payload.app_id) {
    return {
      actorId: String(payload.app_id),
      actorName: payload.app_name || `Shopify App #${payload.app_id}`,
      actorType: 'app',
      attributionStatus: 'partial',
    };
  }

  return {
    actorId: null,
    actorName: 'Unknown / not supplied by event source',
    actorType: 'unknown',
    attributionStatus: 'unavailable',
  };
}

function extractResourceIdentity(resourceType, payload = {}) {
  const rawId =
    payload.admin_graphql_api_id ||
    payload.id ||
    payload.theme_id ||
    'unknown';
  const resourceId = String(rawId);

  let resourceName = null;
  if (resourceType === 'product' || resourceType === 'collection' || resourceType === 'discount') {
    resourceName = payload.title || payload.code || null;
  } else if (resourceType === 'theme') {
    resourceName = payload.name || null;
  }

  return { resourceId, resourceName };
}

function extractSnapshot(resourceType, action, payload = {}) {
  if (action === 'deleted') return null;

  switch (resourceType) {
    case 'product':
      return {
        title: payload.title ?? null,
        status: payload.status ?? null,
        vendor: payload.vendor ?? null,
        product_type: payload.product_type ?? null,
        tags: payload.tags ?? null,
        variants: Array.isArray(payload.variants)
          ? payload.variants.map((v) => ({
              id: v.id,
              title: v.title,
              price: v.price,
              compare_at_price: v.compare_at_price ?? null,
              sku: v.sku ?? null,
            }))
          : null,
      };
    case 'collection':
      return {
        title: payload.title ?? null,
        handle: payload.handle ?? null,
        sort_order: payload.sort_order ?? null,
        published_scope: payload.published_scope ?? null,
        rules_count: Array.isArray(payload.rules) ? payload.rules.length : null,
      };
    case 'discount':
      return {
        title: payload.title ?? null,
        status: payload.status ?? null,
        discount_type: payload.discount_type ?? null,
        starts_at: payload.starts_at ?? null,
        ends_at: payload.ends_at ?? null,
      };
    case 'theme':
      return {
        name: payload.name ?? null,
        role: payload.role ?? null,
        processing: payload.processing ?? null,
        previewable: payload.previewable ?? null,
      };
    default:
      return null;
  }
}

function computeSnapshotDiff(previousSnapshot, currentSnapshot) {
  if (!previousSnapshot || !currentSnapshot) {
    return {
      changedFields: [],
      previousValues: null,
      updatedValues: currentSnapshot || null,
    };
  }

  const changedFields = [];
  const previousValues = {};
  const updatedValues = {};

  const keys = new Set([
    ...Object.keys(previousSnapshot),
    ...Object.keys(currentSnapshot),
  ]);

  for (const key of keys) {
    const prevVal = previousSnapshot[key] ?? null;
    const nextVal = currentSnapshot[key] ?? null;
    if (JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
      changedFields.push(key);
      previousValues[key] = prevVal;
      updatedValues[key] = nextVal;
    }
  }

  return {
    changedFields,
    previousValues: changedFields.length > 0 ? previousValues : null,
    updatedValues: changedFields.length > 0 ? updatedValues : null,
  };
}

function resolveEventTimestamp(payload = {}, headers = {}) {
  const candidates = [
    headers['x-shopify-triggered-at'],
    payload.updated_at,
    payload.created_at,
    payload.published_at,
  ];
  for (const candidate of candidates) {
    if (candidate) {
      const d = new Date(candidate);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  return new Date();
}

function buildDescription(resourceType, action, resourceName, resourceId) {
  const label = resourceName ? `"${resourceName}" (${resourceId})` : resourceId;
  const typeLabel = resourceType.replace('_', ' ');
  return `${typeLabel.charAt(0).toUpperCase() + typeLabel.slice(1)} ${label} was ${action}`;
}

function normalizeWebhookEvent({
  storeId,
  topic,
  deliveryId,
  payload,
  headers = {},
  previousSnapshotRecord = null,
}) {
  const normalizedTopic = String(topic || '').toLowerCase();
  const mapping = TOPIC_MAP[normalizedTopic];
  if (!mapping) {
    throw new Error(`Unsupported webhook topic: ${topic}`);
  }

  let { resourceType, action } = mapping;
  if (resourceType === 'discount' && payload?.status === 'ACTIVE' && action === 'updated') {
    action = 'activated';
  } else if (
    resourceType === 'discount' &&
    (payload?.status === 'EXPIRED' || payload?.status === 'DISABLED') &&
    action === 'updated'
  ) {
    action = 'deactivated';
  }

  const { resourceId, resourceName } = extractResourceIdentity(resourceType, payload);
  const actor = resolveActor(payload, headers);
  const eventTimestamp = resolveEventTimestamp(payload, headers);
  const currentSnapshot = extractSnapshot(resourceType, action, payload);

  const isOutOfOrder = Boolean(
    previousSnapshotRecord &&
      previousSnapshotRecord.event_timestamp_utc &&
      new Date(previousSnapshotRecord.event_timestamp_utc).getTime() >
        eventTimestamp.getTime()
  );

  let diff;
  if (action === 'created') {
    diff = {
      changedFields: currentSnapshot ? Object.keys(currentSnapshot) : [],
      previousValues: null,
      updatedValues: currentSnapshot,
    };
  } else if (action === 'deleted') {
    diff = {
      changedFields: previousSnapshotRecord?.snapshot
        ? Object.keys(previousSnapshotRecord.snapshot)
        : [],
      previousValues: previousSnapshotRecord?.snapshot || null,
      updatedValues: null,
    };
  } else if (isOutOfOrder) {
    // Out-of-order historical event: do not compare against newer snapshot
    diff = {
      changedFields: [],
      previousValues: null,
      updatedValues: currentSnapshot,
    };
  } else {
    diff = computeSnapshotDiff(previousSnapshotRecord?.snapshot || null, currentSnapshot);
  }

  return {
    storeId,
    sourceEventId: deliveryId,
    resourceType,
    resourceId,
    resourceName,
    action,
    description: buildDescription(resourceType, action, resourceName, resourceId),
    actorId: actor.actorId,
    actorName: actor.actorName,
    actorType: actor.actorType,
    attributionStatus: actor.attributionStatus,
    source: headers['x-event-source'] || 'shopify_webhook',
    changedFields: diff.changedFields,
    previousValues: diff.previousValues,
    updatedValues: diff.updatedValues,
    currentSnapshot,
    isOutOfOrder,
    eventTimestampUtc: eventTimestamp,
  };
}

module.exports = {
  TOPIC_MAP,
  isSupportedTopic,
  resolveActor,
  extractSnapshot,
  computeSnapshotDiff,
  normalizeWebhookEvent,
};
