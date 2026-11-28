const { formatUtcToIst, getIstStartOfTodayUtc } = require('../utils/time');
const { NotFoundError } = require('../utils/errors');

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  // Mitigate CSV formula injection
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildFilterWhereClause(filters = {}, allowedStoreIds = null) {
  const clauses = [];
  const params = [];
  let idx = 1;

  if (Array.isArray(allowedStoreIds) && allowedStoreIds.length > 0) {
    clauses.push(`a.store_id = ANY($${idx}::uuid[])`);
    params.push(allowedStoreIds);
    idx += 1;
  }

  if (filters.storeId) {
    clauses.push(`a.store_id = $${idx}::uuid`);
    params.push(filters.storeId);
    idx += 1;
  }

  if (filters.resourceType) {
    clauses.push(`a.resource_type = $${idx}`);
    params.push(filters.resourceType);
    idx += 1;
  }

  if (filters.action) {
    clauses.push(`a.action = $${idx}`);
    params.push(filters.action);
    idx += 1;
  }

  if (filters.actorType) {
    clauses.push(`a.actor_type = $${idx}`);
    params.push(filters.actorType);
    idx += 1;
  }

  
if (filters.startDate) {
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(filters.startDate);

  const startDate = isDateOnly
    ? new Date(`${filters.startDate}T00:00:00+05:30`)
    : new Date(filters.startDate);

  clauses.push(`a.event_timestamp_utc >= $${idx}::timestamptz`);
  params.push(startDate.toISOString());
  idx += 1;
}

if (filters.endDate) {
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(filters.endDate);

  const endDate = isDateOnly
    ? new Date(`${filters.endDate}T00:00:00+05:30`)
    : new Date(filters.endDate);

  if (isDateOnly) {
    endDate.setTime(endDate.getTime() + 24 * 60 * 60 * 1000);
    clauses.push(`a.event_timestamp_utc < $${idx}::timestamptz`);
  } else {
    clauses.push(`a.event_timestamp_utc <= $${idx}::timestamptz`);
  }

  params.push(endDate.toISOString());
  idx += 1;
}


  if (filters.search) {
    const pattern = `%${filters.search.trim()}%`;
    clauses.push(
      `(COALESCE(a.resource_name, '') ILIKE $${idx} OR a.resource_id ILIKE $${idx} OR a.description ILIKE $${idx} OR a.actor_name ILIKE $${idx})`
    );
    params.push(pattern);
    idx += 1;
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return { whereSql, params, nextIndex: idx };
}

function formatActivityRow(row) {
  return {
    id: row.id,
    storeId: row.store_id,
    storeName: row.store_name,
    shopDomain: row.shop_domain,
    deliveryId: row.delivery_id,
    sourceEventId: row.source_event_id,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    resourceName: row.resource_name,
    action: row.action,
    description: row.description,
    actorId: row.actor_id,
    actorName: row.actor_name,
    actorType: row.actor_type,
    attributionStatus: row.attribution_status,
    source: row.source,
    changedFields: row.changed_fields || [],
    previousValues: row.previous_values || null,
    updatedValues: row.updated_values || null,
    isOutOfOrder: Boolean(row.is_out_of_order),
    eventTimestampUtc: row.event_timestamp_utc,
    eventTimestampIst: formatUtcToIst(row.event_timestamp_utc),
    receivedAtUtc: row.received_at_utc,
    receivedAtIst: formatUtcToIst(row.received_at_utc),
  };
}

class ActivityService {
  constructor(pool) {
    this.pool = pool;
  }

  async listActivities(filters = {}, allowedStoreIds = null) {
    const page = Math.max(1, Number(filters.page || 1));
    const limit = Math.min(100, Math.max(1, Number(filters.limit || 20)));
    const offset = (page - 1) * limit;

    const { whereSql, params, nextIndex } = buildFilterWhereClause(filters, allowedStoreIds);

    const countSql = `
      SELECT COUNT(*)::int AS total
      FROM activities a
      JOIN stores s ON s.id = a.store_id
      ${whereSql}
    `;
    const countRes = await this.pool.query(countSql, params);
    const total = Number(countRes.rows[0]?.total || 0);

    const dataSql = `
      SELECT
        a.*,
        s.store_name,
        s.shop_domain
      FROM activities a
      JOIN stores s ON s.id = a.store_id
      ${whereSql}
      ORDER BY a.event_timestamp_utc DESC, a.received_at_utc DESC
      LIMIT $${nextIndex} OFFSET $${nextIndex + 1}
    `;

    const dataRes = await this.pool.query(dataSql, [...params, limit, offset]);
    const totalPages = Math.max(1, Math.ceil(total / limit));

    return {
      items: dataRes.rows.map(formatActivityRow),
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    };
  }

  async getActivityById(id, allowedStoreIds = null) {
    const clauses = ['a.id = $1::uuid'];
    const params = [id];

    if (Array.isArray(allowedStoreIds) && allowedStoreIds.length > 0) {
      clauses.push('a.store_id = ANY($2::uuid[])');
      params.push(allowedStoreIds);
    }

    const sql = `
      SELECT
        a.*,
        s.store_name,
        s.shop_domain,
        wd.topic AS webhook_topic,
        wd.processing_status AS delivery_status,
        wd.retry_count AS delivery_retry_count
      FROM activities a
      JOIN stores s ON s.id = a.store_id
      LEFT JOIN webhook_deliveries wd ON wd.id = a.delivery_id
      WHERE ${clauses.join(' AND ')}
      LIMIT 1
    `;

    const { rows } = await this.pool.query(sql, params);
    if (!rows[0]) {
      throw new NotFoundError('Activity log entry not found');
    }

    return {
      ...formatActivityRow(rows[0]),
      deliveryMeta: rows[0].webhook_topic
        ? {
            topic: rows[0].webhook_topic,
            processingStatus: rows[0].delivery_status,
            retryCount: rows[0].delivery_retry_count,
          }
        : null,
    };
  }

  async getSummary(filters = {}, allowedStoreIds = null) {
    const { whereSql, params } = buildFilterWhereClause(filters, allowedStoreIds);
    const istTodayStart = getIstStartOfTodayUtc().toISOString();

    const totalSql = `
      SELECT COUNT(*)::int AS total_events
      FROM activities a
      ${whereSql}
    `;
    const totalRes = await this.pool.query(totalSql, params);

    const todayParams = [...params, istTodayStart];
    const todayPrefix = whereSql ? `${whereSql} AND` : 'WHERE';
    const todaySql = `
      SELECT COUNT(*)::int AS events_today
      FROM activities a
      ${todayPrefix} a.event_timestamp_utc >= $${params.length + 1}::timestamptz
    `;
    const todayRes = await this.pool.query(todaySql, todayParams);

    let storesSql = `SELECT COUNT(*)::int AS active_stores FROM stores WHERE installation_status = 'connected'`;
    const storesParams = [];
    if (Array.isArray(allowedStoreIds) && allowedStoreIds.length > 0) {
      storesSql += ` AND id = ANY($1::uuid[])`;
      storesParams.push(allowedStoreIds);
    }
    const storesRes = await this.pool.query(storesSql, storesParams);

    const topTypeSql = `
      SELECT a.resource_type, COUNT(*)::int AS cnt
      FROM activities a
      ${whereSql}
      GROUP BY a.resource_type
      ORDER BY cnt DESC, a.resource_type ASC
      LIMIT 1
    `;
    const topTypeRes = await this.pool.query(topTypeSql, params);

    const breakdownSql = `
      SELECT a.resource_type, COUNT(*)::int AS cnt
      FROM activities a
      ${whereSql}
      GROUP BY a.resource_type
      ORDER BY cnt DESC
    `;
    const breakdownRes = await this.pool.query(breakdownSql, params);

    return {
      totalEvents: Number(totalRes.rows[0]?.total_events || 0),
      eventsToday: Number(todayRes.rows[0]?.events_today || 0),
      activeStores: Number(storesRes.rows[0]?.active_stores || 0),
      mostCommonActivityType: topTypeRes.rows[0]?.resource_type || null,
      breakdownByType: breakdownRes.rows,
    };
  }

  async exportCsv(filters = {}, allowedStoreIds = null) {
    const { whereSql, params } = buildFilterWhereClause(filters, allowedStoreIds);
    const sql = `
      SELECT
        a.*,
        s.store_name,
        s.shop_domain
      FROM activities a
      JOIN stores s ON s.id = a.store_id
      ${whereSql}
      ORDER BY a.event_timestamp_utc DESC
      LIMIT 5000
    `;

    const { rows } = await this.pool.query(sql, params);
    const headers = [
      'Activity ID',
      'Store Name',
      'Shop Domain',
      'Resource Type',
      'Resource ID',
      'Resource Name',
      'Action',
      'Description',
      'Actor Name',
      'Actor Type',
      'Attribution Status',
      'Source',
      'Changed Fields',
      'Previous Values',
      'Updated Values',
      'Event Time (IST)',
      'Event Time (UTC)',
      'Received Time (IST)',
      'Out Of Order',
    ];

    const lines = [headers.map(escapeCsvCell).join(',')];

    for (const r of rows) {
      const item = formatActivityRow(r);
      const rowValues = [
        item.id,
        item.storeName,
        item.shopDomain,
        item.resourceType,
        item.resourceId,
        item.resourceName || '',
        item.action,
        item.description,
        item.actorName,
        item.actorType,
        item.attributionStatus,
        item.source,
        (item.changedFields || []).join('; '),
        item.previousValues ? JSON.stringify(item.previousValues) : '',
        item.updatedValues ? JSON.stringify(item.updatedValues) : '',
        item.eventTimestampIst || '',
        new Date(item.eventTimestampUtc).toISOString(),
        item.receivedAtIst || '',
        item.isOutOfOrder ? 'true' : 'false',
      ];
      lines.push(rowValues.map(escapeCsvCell).join(','));
    }

    return lines.join('\r\n');
  }
}

module.exports = { ActivityService, escapeCsvCell };
