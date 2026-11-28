(function () {
  'use strict';

  const REFRESH_INTERVAL_MS = 30000;

  const state = {
    filters: {
      storeId: '',
      resourceType: '',
      action: '',
      actorType: '',
      startDate: '',
      endDate: '',
      search: '',
    },
    page: 1,
    limit: 20,
    autoRefresh: true,
    refreshTimerId: null,
    searchDebounceId: null,
  };

  const el = {
    filterStore: document.getElementById('filterStore'),
    filterResourceType: document.getElementById('filterResourceType'),
    filterAction: document.getElementById('filterAction'),
    filterActorType: document.getElementById('filterActorType'),
    filterStartDate: document.getElementById('filterStartDate'),
    filterEndDate: document.getElementById('filterEndDate'),
    filterSearch: document.getElementById('filterSearch'),
    refreshNowBtn: document.getElementById('refreshNowBtn'),
    resetFiltersBtn: document.getElementById('resetFiltersBtn'),
    exportCsvBtn: document.getElementById('exportCsvBtn'),
    toggleAutoRefreshBtn: document.getElementById('toggleAutoRefreshBtn'),
    autoRefreshDot: document.getElementById('autoRefreshDot'),
    lastRefreshedText: document.getElementById('lastRefreshedText'),
    kpiTotalEvents: document.getElementById('kpiTotalEvents'),
    kpiEventsToday: document.getElementById('kpiEventsToday'),
    kpiActiveStores: document.getElementById('kpiActiveStores'),
    kpiTopType: document.getElementById('kpiTopType'),
    errorBanner: document.getElementById('errorBanner'),
    errorBannerMessage: document.getElementById('errorBannerMessage'),
    retryLoadBtn: document.getElementById('retryLoadBtn'),
    loadingState: document.getElementById('loadingState'),
    emptyState: document.getElementById('emptyState'),
    tableWrapper: document.getElementById('tableWrapper'),
    activityTableBody: document.getElementById('activityTableBody'),
    tableCountLabel: document.getElementById('tableCountLabel'),
    paginationBar: document.getElementById('paginationBar'),
    paginationInfo: document.getElementById('paginationInfo'),
    pageSizeSelect: document.getElementById('pageSizeSelect'),
    prevPageBtn: document.getElementById('prevPageBtn'),
    nextPageBtn: document.getElementById('nextPageBtn'),
    detailModal: document.getElementById('detailModal'),
    detailModalTitle: document.getElementById('detailModalTitle'),
    detailModalSubtitle: document.getElementById('detailModalSubtitle'),
    detailModalBody: document.getElementById('detailModalBody'),
    closeDetailModalBtn: document.getElementById('closeDetailModalBtn'),
    connectStoreModal: document.getElementById('connectStoreModal'),
    openConnectStoreBtn: document.getElementById('openConnectStoreBtn'),
    closeConnectModalBtn: document.getElementById('closeConnectModalBtn'),
    cancelConnectBtn: document.getElementById('cancelConnectBtn'),
    connectStoreForm: document.getElementById('connectStoreForm'),
    connectStoreError: document.getElementById('connectStoreError'),
    submitConnectBtn: document.getElementById('submitConnectBtn'),
    apiKeyModal: document.getElementById('apiKeyModal'),
    apiKeyForm: document.getElementById('apiKeyForm'),
    apiKeyInput: document.getElementById('apiKeyInput'),
  };

  function getAuthHeaders() {
    const token = sessionStorage.getItem('ml_auth_token');
    if (!token) return {};
    return token.startsWith('tnt.')
      ? { Authorization: `Bearer ${token}` }
      : { 'X-API-Key': token };
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function buildQueryParams(includePagination = true) {
    const params = new URLSearchParams();
    Object.entries(state.filters).forEach(([key, val]) => {
      if (val && String(val).trim() !== '') {
        params.set(key, String(val).trim());
      }
    });
    if (includePagination) {
      params.set('page', String(state.page));
      params.set('limit', String(state.limit));
    }
    return params.toString();
  }

  async function apiFetch(url, options = {}) {
    const headers = {
      ...getAuthHeaders(),
      ...(options.headers || {}),
    };
    const response = await fetch(url, { ...options, headers });
    if (response.status === 401 && el.apiKeyModal) {
      el.apiKeyModal.classList.remove('hidden');
    }
    const json = await response.json().catch(() => null);
    if (!response.ok || !json?.success) {
      const msg = json?.error?.message || `HTTP ${response.status}`;
      throw new Error(msg);
    }
    return json;
  }

  async function loadStores() {
    try {
      const res = await apiFetch('/api/stores');
      const currentVal = el.filterStore.value;
      el.filterStore.innerHTML = '<option value="">All connected stores</option>';
      (res.data || []).forEach((store) => {
        const opt = document.createElement('option');
        opt.value = store.id;
        opt.textContent = `${store.storeName} (${store.shopDomain})`;
        el.filterStore.appendChild(opt);
      });
      if (currentVal) {
        el.filterStore.value = currentVal;
      }
    } catch (err) {
      showError(`Failed to load stores: ${err.message}`);
    }
  }

  function setLoading(isLoading) {
    el.loadingState.classList.toggle('hidden', !isLoading);
    if (isLoading) {
      el.tableWrapper.classList.add('hidden');
      el.emptyState.classList.add('hidden');
    }
  }

  function showError(message) {
    el.errorBannerMessage.textContent = message;
    el.errorBanner.classList.remove('hidden');
  }

  function clearError() {
    el.errorBanner.classList.add('hidden');
  }

  function renderSummary(summary) {
    el.kpiTotalEvents.textContent = String(summary.totalEvents ?? 0);
    el.kpiEventsToday.textContent = String(summary.eventsToday ?? 0);
    el.kpiActiveStores.textContent = String(summary.activeStores ?? 0);
    el.kpiTopType.textContent = summary.mostCommonActivityType
      ? summary.mostCommonActivityType.replace('_', ' ')
      : 'None';
  }

  function renderTable(items, pagination) {
    el.activityTableBody.innerHTML = '';

    if (!items || items.length === 0) {
      el.tableWrapper.classList.add('hidden');
      el.emptyState.classList.remove('hidden');
      el.tableCountLabel.textContent = '0 records';
      el.paginationInfo.textContent = 'Page 1 of 1';
      el.prevPageBtn.disabled = true;
      el.nextPageBtn.disabled = true;
      return;
    }

    el.emptyState.classList.add('hidden');
    el.tableWrapper.classList.remove('hidden');

    items.forEach((item) => {
      const tr = document.createElement('tr');
      const actorBadgeClass =
        item.actorType === 'unknown' ? 'badge--unknown' : 'badge--neutral';
      const actionBadgeClass = `badge--${item.action}`;

      tr.innerHTML = `
        <td>
          <div class="cell-primary">${escapeHtml(item.storeName)}</div>
          <div class="cell-secondary">${escapeHtml(item.shopDomain)}</div>
        </td>
        <td>
          <div class="cell-primary">${escapeHtml(item.resourceName || item.resourceId)}</div>
          <div class="cell-secondary">
            <span class="badge badge--neutral">${escapeHtml(item.resourceType)}</span>
            ${item.isOutOfOrder ? '<span class="badge badge--unknown">Out of order</span>' : ''}
          </div>
        </td>
        <td>
          <span class="badge ${escapeHtml(actionBadgeClass)}">${escapeHtml(item.action)}</span>
        </td>
        <td>
          <div class="cell-primary">${escapeHtml(item.actorName)}</div>
          ${item.actorId ? `<div class="cell-secondary">ID: ${escapeHtml(item.actorId)}</div>` : ''}
        </td>
        <td>
          <span class="badge ${escapeHtml(actorBadgeClass)}">${escapeHtml(item.actorType)}</span>
        </td>
        <td>
          <div class="cell-primary">${escapeHtml(item.eventTimestampIst || '—')}</div>
          <div class="cell-secondary">Source: ${escapeHtml(item.source)}</div>
        </td>
        <td class="col-right">
          <button type="button" class="btn btn--secondary btn--sm" data-view-id="${escapeHtml(item.id)}">
            Inspect
          </button>
        </td>
      `;

      tr.querySelector('[data-view-id]').addEventListener('click', () => {
        openDetailModal(item.id);
      });

      el.activityTableBody.appendChild(tr);
    });

    el.tableCountLabel.textContent = `${pagination.total} record${pagination.total === 1 ? '' : 's'}`;
    el.paginationInfo.textContent = `Page ${pagination.page} of ${pagination.totalPages}`;
    el.prevPageBtn.disabled = !pagination.hasPreviousPage;
    el.nextPageBtn.disabled = !pagination.hasNextPage;
  }

  async function refreshDashboard(showSpinner = true) {
    clearError();
    if (showSpinner) setLoading(true);

    try {
      const qsActivities = buildQueryParams(true);
      const qsSummary = buildQueryParams(false);

      const [activitiesRes, summaryRes] = await Promise.all([
        apiFetch(`/api/activities?${qsActivities}`),
        apiFetch(`/api/activities/summary?${qsSummary}`),
      ]);

      setLoading(false);
      renderSummary(summaryRes.data);
      renderTable(activitiesRes.data, activitiesRes.pagination);

      const nowIst = new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      }).format(new Date());
      el.lastRefreshedText.textContent = `Updated ${nowIst} IST`;
    } catch (err) {
      setLoading(false);
      showError(`Could not load master logs: ${err.message}`);
    }
  }

  function formatJsonValue(val) {
    if (val === null || val === undefined) return 'Unavailable / null';
    if (typeof val === 'object') return JSON.stringify(val, null, 2);
    return String(val);
  }

  async function openDetailModal(activityId) {
    el.detailModalBody.innerHTML = '<div class="state-box"><div class="spinner"></div><p>Loading activity detail...</p></div>';
    el.detailModal.classList.remove('hidden');

    try {
      const res = await apiFetch(`/api/activities/${encodeURIComponent(activityId)}`);
      const a = res.data;
      el.detailModalTitle.textContent = `${a.resourceType.toUpperCase()} — ${a.action.toUpperCase()}`;
      el.detailModalSubtitle.textContent = a.description;

      const changedFields = Array.isArray(a.changedFields) ? a.changedFields : [];
      const prevObj = a.previousValues || {};
      const nextObj = a.updatedValues || {};
      const allDiffKeys = Array.from(
        new Set([...changedFields, ...Object.keys(prevObj), ...Object.keys(nextObj)])
      );

      let diffHtml = '';
      if (allDiffKeys.length > 0) {
        const rowsHtml = allDiffKeys
          .map(
            (key) => `
            <tr>
              <td><strong>${escapeHtml(key)}</strong></td>
              <td class="code-val">${escapeHtml(formatJsonValue(prevObj[key]))}</td>
              <td class="code-val">${escapeHtml(formatJsonValue(nextObj[key]))}</td>
            </tr>
          `
          )
          .join('');
        diffHtml = `
          <table class="diff-table">
            <thead>
              <tr>
                <th>Field</th>
                <th>Previous Value</th>
                <th>Updated Value</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        `;
      } else {
        diffHtml = `
          <p class="cell-secondary">
            Before/after field diff unavailable for this event (either no prior baseline snapshot existed, the event arrived out of order, or Shopify's webhook payload did not supply field deltas).
          </p>
        `;
      }

      const pillsHtml =
        changedFields.length > 0
          ? changedFields
              .map((f) => `<span class="badge badge--updated">${escapeHtml(f)}</span>`)
              .join('')
          : '<span class="badge badge--neutral">No field-level changes detected</span>';

      el.detailModalBody.innerHTML = `
        <div class="detail-grid">
          <div>
            <div class="detail-item__label">Store</div>
            <div class="detail-item__value">${escapeHtml(a.storeName)} (${escapeHtml(a.shopDomain)})</div>
          </div>
          <div>
            <div class="detail-item__label">Resource</div>
            <div class="detail-item__value">${escapeHtml(a.resourceName || 'N/A')} · ${escapeHtml(a.resourceId)}</div>
          </div>
          <div>
            <div class="detail-item__label">Actor Attribution</div>
            <div class="detail-item__value">
              ${escapeHtml(a.actorName)}
              <span class="badge ${a.actorType === 'unknown' ? 'badge--unknown' : 'badge--neutral'}">${escapeHtml(a.actorType)}</span>
              <span class="badge badge--neutral">Attribution: ${escapeHtml(a.attributionStatus)}</span>
            </div>
          </div>
          <div>
            <div class="detail-item__label">Event Source &amp; Delivery</div>
            <div class="detail-item__value">${escapeHtml(a.source)} · Event ID: ${escapeHtml(a.sourceEventId)}</div>
          </div>
          <div>
            <div class="detail-item__label">Event Time (IST / UTC)</div>
            <div class="detail-item__value">${escapeHtml(a.eventTimestampIst)}<br><span class="cell-secondary">${escapeHtml(a.eventTimestampUtc)}</span></div>
          </div>
          <div>
            <div class="detail-item__label">Ingested Time (IST / UTC)</div>
            <div class="detail-item__value">${escapeHtml(a.receivedAtIst)}<br><span class="cell-secondary">${escapeHtml(a.receivedAtUtc)}</span></div>
          </div>
        </div>

        <div class="diff-section">
          <h3>Changed Fields</h3>
          <div class="pill-list">${pillsHtml}</div>
          ${diffHtml}
        </div>
      `;
    } catch (err) {
      el.detailModalBody.innerHTML = `<div class="alert alert--error">${escapeHtml(err.message)}</div>`;
    }
  }

  function closeDetailModal() {
    el.detailModal.classList.add('hidden');
  }

  function startAutoRefresh() {
    stopAutoRefresh();
    state.refreshTimerId = setInterval(() => {
      if (state.autoRefresh) {
        refreshDashboard(false);
      }
    }, REFRESH_INTERVAL_MS);
  }

  function stopAutoRefresh() {
    if (state.refreshTimerId) {
      clearInterval(state.refreshTimerId);
      state.refreshTimerId = null;
    }
  }

  function bindEvents() {
    const onFilterChange = () => {
      state.filters.storeId = el.filterStore.value;
      state.filters.resourceType = el.filterResourceType.value;
      state.filters.action = el.filterAction.value;
      state.filters.actorType = el.filterActorType.value;
      state.filters.startDate = el.filterStartDate.value;
      state.filters.endDate = el.filterEndDate.value;
      state.page = 1;
      refreshDashboard(true);
    };

    [
      el.filterStore,
      el.filterResourceType,
      el.filterAction,
      el.filterActorType,
      el.filterStartDate,
      el.filterEndDate,
    ].forEach((input) => input.addEventListener('change', onFilterChange));

    el.filterSearch.addEventListener('input', () => {
      clearTimeout(state.searchDebounceId);
      state.searchDebounceId = setTimeout(() => {
        state.filters.search = el.filterSearch.value;
        state.page = 1;
        refreshDashboard(true);
      }, 300);
    });

    el.refreshNowBtn.addEventListener('click', () => refreshDashboard(true));
    el.retryLoadBtn.addEventListener('click', () => refreshDashboard(true));

    el.resetFiltersBtn.addEventListener('click', () => {
      el.filterStore.value = '';
      el.filterResourceType.value = '';
      el.filterAction.value = '';
      el.filterActorType.value = '';
      el.filterStartDate.value = '';
      el.filterEndDate.value = '';
      el.filterSearch.value = '';
      state.filters = {
        storeId: '',
        resourceType: '',
        action: '',
        actorType: '',
        startDate: '',
        endDate: '',
        search: '',
      };
      state.page = 1;
      refreshDashboard(true);
    });

    el.pageSizeSelect.addEventListener('change', () => {
      state.limit = Number(el.pageSizeSelect.value);
      state.page = 1;
      refreshDashboard(true);
    });

    el.prevPageBtn.addEventListener('click', () => {
      if (state.page > 1) {
        state.page -= 1;
        refreshDashboard(true);
      }
    });

    el.nextPageBtn.addEventListener('click', () => {
      state.page += 1;
      refreshDashboard(true);
    });

    el.exportCsvBtn.addEventListener('click', async () => {
      try {
        const qs = buildQueryParams(false);
        const res = await fetch(`/api/activities/export?${qs}`, {
          headers: getAuthHeaders(),
        });
        if (!res.ok) {
          throw new Error(`Export failed with HTTP ${res.status}`);
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `shopify-master-logs-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
      } catch (err) {
        showError(`CSV export failed: ${err.message}`);
      }
    });

    el.toggleAutoRefreshBtn.addEventListener('click', () => {
      state.autoRefresh = !state.autoRefresh;
      el.toggleAutoRefreshBtn.textContent = state.autoRefresh ? 'Pause 30s' : 'Resume 30s';
      el.autoRefreshDot.classList.toggle('pulse-dot--paused', !state.autoRefresh);
    });

    el.closeDetailModalBtn.addEventListener('click', closeDetailModal);
    el.detailModal.addEventListener('click', (e) => {
      if (e.target === el.detailModal) closeDetailModal();
    });

    // Connect store modal
    const closeConnect = () => {
      el.connectStoreModal.classList.add('hidden');
      el.connectStoreError.classList.add('hidden');
    };
    el.openConnectStoreBtn.addEventListener('click', () => {
      el.connectStoreModal.classList.remove('hidden');
    });
    el.closeConnectModalBtn.addEventListener('click', closeConnect);
    el.cancelConnectBtn.addEventListener('click', closeConnect);

    el.connectStoreForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      el.connectStoreError.classList.add('hidden');
      el.submitConnectBtn.disabled = true;
      el.submitConnectBtn.textContent = 'Verifying...';

      try {
        const callbackUrlVal = document.getElementById('webhookCallbackUrlInput').value.trim();
        await apiFetch('/api/stores/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            shopDomain: document.getElementById('storeDomainInput').value.trim(),
            storeName: document.getElementById('storeNameInput').value.trim() || undefined,
            accessToken: document.getElementById('accessTokenInput').value.trim(),
            webhookSecret: document.getElementById('webhookSecretInput').value.trim() || undefined,
            webhookCallbackUrl: callbackUrlVal || undefined,
          }),
        });
        el.connectStoreForm.reset();
        closeConnect();
        await loadStores();
        await refreshDashboard(true);
      } catch (err) {
        el.connectStoreError.textContent = err.message;
        el.connectStoreError.classList.remove('hidden');
      } finally {
        el.submitConnectBtn.disabled = false;
        el.submitConnectBtn.textContent = 'Verify & Connect';
      }
    });

    if (el.apiKeyForm) {
      el.apiKeyForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const val = el.apiKeyInput.value.trim();
        if (!val) return;
        sessionStorage.setItem('ml_auth_token', val);
        el.apiKeyModal.classList.add('hidden');
        await loadStores();
        await refreshDashboard(true);
      });
    }
  }

  async function init() {
    bindEvents();
    await loadStores();
    await refreshDashboard(true);
    startAutoRefresh();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
