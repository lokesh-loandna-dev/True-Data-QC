import { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from '../hooks/useAuth';
import { activityLogService } from '../services/activityLogService';
import { DataTable } from '../components/DataTable';
import Tooltip from '../components/Tooltip';
import { useSessionStorageState } from '../utils/tablePersistence';
import {
  getUserCacheKey,
  getActivityLogCache,
  setActivityLogCache,
  dedupeRequest,
} from '../utils/tabDataCache';

const parseUtcDate = (dateVal) => {
  if (!dateVal) return null;
  if (typeof dateVal === 'string' && !dateVal.endsWith('Z') && !/[+-]\d{2}:\d{2}$/.test(dateVal)) {
    return new Date(dateVal + 'Z');
  }
  return new Date(dateVal);
};

const formatLocalDateInput = (d) => {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const ACTION_BADGE_STYLES = {
  INGESTED: 'bg-[var(--success-bg)] text-[var(--success)] border-[var(--success)]/30',
  UPDATED: 'bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary)]/30',
  DELETED: 'bg-[var(--error-bg)] text-[var(--error)] border-[var(--error)]/30',
};

const ACTION_LABELS = {
  INGESTED: 'Ingested',
  UPDATED: 'Updated',
  DELETED: 'Deleted',
};

const ActivityLogPage = () => {
  const { user } = useAuth();
  const cacheUserKey = getUserCacheKey(user);
  const initialCache = getActivityLogCache(cacheUserKey);

  const [logs, setLogs] = useState(() => initialCache?.logs || []);
  const [totalCount, setTotalCount] = useState(() => initialCache?.totalCount || 0);
  const [serverFilterOptions, setServerFilterOptions] = useState(() => initialCache?.serverFilterOptions || {});
  const [loading, setLoading] = useState(() => !initialCache);
  const [error, setError] = useState('');

  const [page, setPage] = useSessionStorageState('activity_logs:page', 1);
  const [limit, setLimit] = useSessionStorageState('activity_logs:limit', 10);
  const [searchTerm, setSearchTerm] = useSessionStorageState('activity_logs:searchTerm', '');
  const [sortConfig, setSortConfig] = useSessionStorageState('activity_logs:sortConfig', {
    key: 'created_at',
    direction: 'desc',
  });
  const [columnFilters, setColumnFilters] = useSessionStorageState('activity_logs:columnFilters', {});
  const [fromDate, setFromDate] = useSessionStorageState('activity_logs:fromDate', '');
  const [toDate, setToDate] = useSessionStorageState('activity_logs:toDate', '');
  const [selectedPreset, setSelectedPreset] = useSessionStorageState('activity_logs:selectedPreset', '');
  const [actionFilter, setActionFilter] = useSessionStorageState('activity_logs:actionFilter', 'ALL');

  const getUtcDateBounds = useCallback((fDate, tDate) => {
    let fromIso = '';
    let toIso = '';
    if (fDate) {
      const [y, m, d] = fDate.split('-').map(Number);
      fromIso = new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();
    }
    if (tDate) {
      const [y, m, d] = tDate.split('-').map(Number);
      toIso = new Date(y, m - 1, d, 23, 59, 59, 999).toISOString();
    }
    return { fromIso, toIso };
  }, []);

  const buildQueryParams = useCallback((extra = {}) => {
    const { fromIso, toIso } = getUtcDateBounds(fromDate, toDate);
    return {
      page,
      limit,
      search: searchTerm,
      action_type: actionFilter,
      from_date: fromIso,
      to_date: toIso,
      sort_by: sortConfig?.key || 'created_at',
      sort_dir: sortConfig?.direction || 'desc',
      filters: columnFilters,
      ...extra,
    };
  }, [page, limit, searchTerm, actionFilter, fromDate, toDate, sortConfig, columnFilters, getUtcDateBounds]);

  const fetchLogs = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const params = buildQueryParams({ include_filter_options: true });
      const response = await activityLogService.getActivityLogs(params);
      if (response?.status === 'success') {
        const nextLogs = response.logs || [];
        const nextTotal = response.total ?? nextLogs.length;
        const nextFilters = response.filter_options || serverFilterOptions;
        setLogs(nextLogs);
        setTotalCount(nextTotal);
        if (response.filter_options) {
          setServerFilterOptions(response.filter_options);
        }
        setActivityLogCache(cacheUserKey, {
          logs: nextLogs,
          totalCount: nextTotal,
          serverFilterOptions: nextFilters,
        });
      } else {
        setError('Failed to fetch activity logs.');
      }
    } catch (err) {
      setError(err.message || 'An error occurred while fetching activity logs.');
    } finally {
      setLoading(false);
    }
  }, [buildQueryParams, serverFilterOptions, cacheUserKey]);

  useEffect(() => {
    let active = true;
    const cached = getActivityLogCache(cacheUserKey);
    const currentFilterOptions = cached?.serverFilterOptions || {};
    const params = buildQueryParams({
      include_filter_options: Object.keys(currentFilterOptions).length === 0,
    });
    const reqKey = `activity-log:${cacheUserKey}:${JSON.stringify(params)}`;

    dedupeRequest(reqKey, () => activityLogService.getActivityLogs(params))
      .then((response) => {
        if (!active) return;
        if (response?.status === 'success') {
          const nextLogs = response.logs || [];
          const nextTotal = response.total ?? nextLogs.length;
          const nextFilters = response.filter_options || currentFilterOptions;
          setError('');
          setLogs(nextLogs);
          setTotalCount(nextTotal);
          if (response.filter_options) {
            setServerFilterOptions(response.filter_options);
          }
          setActivityLogCache(cacheUserKey, {
            logs: nextLogs,
            totalCount: nextTotal,
            serverFilterOptions: nextFilters,
          });
        } else {
          setError('Failed to fetch activity logs.');
        }
      })
      .catch((err) => {
        if (active && err.name !== 'AbortError') {
          setError(err.message || 'An error occurred while fetching activity logs.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [buildQueryParams, cacheUserKey]);

  const handlePageChange = useCallback((newPage) => {
    setPage(newPage);
  }, [setPage]);

  const handleItemsPerPageChange = useCallback((newLimit) => {
    setLimit(newLimit);
    setPage(1);
  }, [setLimit, setPage]);

  const handleSearchChange = useCallback((val) => {
    setSearchTerm((prev) => {
      if (prev === val) return prev;
      setPage(1);
      return val;
    });
  }, [setSearchTerm, setPage]);

  const handleSortChange = useCallback((nextSort) => {
    setSortConfig(nextSort);
    setPage(1);
  }, [setSortConfig, setPage]);

  const handleFilterChange = useCallback((nextFilters) => {
    setColumnFilters(nextFilters || {});
    setPage(1);
  }, [setColumnFilters, setPage]);

  const handleFetchFilterOptions = useCallback(async (column, modalSearch = '', requestOptions = {}) => {
    const { fromIso, toIso } = getUtcDateBounds(fromDate, toDate);
    const otherFilters = {};
    if (columnFilters && typeof columnFilters === 'object') {
      Object.entries(columnFilters).forEach(([k, v]) => {
        if (k !== column) otherFilters[k] = v;
      });
    }
    const response = await activityLogService.getFilterOptions(
      {
        column,
        search: modalSearch ? modalSearch.trim() : undefined,
        global_search: searchTerm || undefined,
        action_type: actionFilter,
        from_date: fromIso,
        to_date: toIso,
        filters: otherFilters,
      },
      requestOptions
    );
    return response?.options || [];
  }, [fromDate, toDate, searchTerm, actionFilter, columnFilters, getUtcDateBounds]);

  const handleFromDateChange = useCallback((e) => {
    setFromDate(e.target.value);
    setSelectedPreset('custom');
    setPage(1);
  }, [setFromDate, setSelectedPreset, setPage]);

  const handleToDateChange = useCallback((e) => {
    setToDate(e.target.value);
    setSelectedPreset('custom');
    setPage(1);
  }, [setToDate, setSelectedPreset, setPage]);

  const handleClearDateFilter = useCallback(() => {
    setFromDate('');
    setToDate('');
    setSelectedPreset('');
    setPage(1);
  }, [setFromDate, setToDate, setSelectedPreset, setPage]);

  const handlePresetSelect = useCallback((presetKey) => {
    if (!presetKey) {
      handleClearDateFilter();
      return;
    }
    const now = new Date();
    const todayStr = formatLocalDateInput(now);
    let nextFrom = '';
    let nextTo = todayStr;

    if (presetKey === 'today') {
      nextFrom = todayStr;
    } else if (presetKey === 'yesterday') {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      const yStr = formatLocalDateInput(y);
      nextFrom = yStr;
      nextTo = yStr;
    } else if (presetKey === 'last7') {
      const d = new Date(now);
      d.setDate(d.getDate() - 6);
      nextFrom = formatLocalDateInput(d);
    } else if (presetKey === 'last30') {
      const d = new Date(now);
      d.setDate(d.getDate() - 29);
      nextFrom = formatLocalDateInput(d);
    } else if (presetKey === 'thisMonth') {
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      nextFrom = formatLocalDateInput(first);
    }

    setFromDate(nextFrom);
    setToDate(nextTo);
    setSelectedPreset(presetKey);
    setPage(1);
  }, [handleClearDateFilter, setFromDate, setToDate, setSelectedPreset, setPage]);

  const handleQuickActionFilter = useCallback((actionKey) => {
    setActionFilter(actionKey);
    setPage(1);
  }, [setActionFilter, setPage]);

  const handleClearFilters = useCallback(() => {
    setColumnFilters({});
    setSearchTerm('');
    setActionFilter('ALL');
    setPage(1);
  }, [setColumnFilters, setSearchTerm, setActionFilter, setPage]);

  const columns = useMemo(() => [
    {
      header: 'Timestamp',
      accessor: 'created_at',
      sortable: true,
      filterable: false,
      cellClassName: 'whitespace-nowrap',
      render: (row) => {
        const dt = parseUtcDate(row.created_at);
        if (!dt || isNaN(dt.getTime())) {
          return <span className="text-[var(--text-disabled)]">-</span>;
        }
        return (
          <div className="flex flex-col leading-tight">
            <span className="text-xs font-medium text-[var(--text-primary)]">
              {dt.toLocaleDateString(undefined, { dateStyle: 'medium' })}
            </span>
            <span className="text-[11px] text-[var(--text-secondary)] font-mono">
              {dt.toLocaleTimeString(undefined, { timeStyle: 'medium' })}
            </span>
          </div>
        );
      },
    },
    {
      header: 'Action',
      accessor: 'action_type',
      sortable: true,
      cellClassName: 'whitespace-nowrap',
      render: (row) => {
        const type = String(row.action_type || '').toUpperCase();
        const badgeStyle = ACTION_BADGE_STYLES[type] || 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border)]';
        return (
          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${badgeStyle}`}>
            {ACTION_LABELS[type] || type || '-'}
          </span>
        );
      },
    },
    {
      header: 'Module',
      accessor: 'module',
      sortable: true,
      cellClassName: 'whitespace-nowrap',
      render: (row) => (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border)]">
          {row.module || '-'}
        </span>
      ),
    },
    {
      header: 'Loan ID',
      accessor: 'loan_id',
      sortable: true,
      cellClassName: 'whitespace-nowrap',
      render: (row) =>
        row.loan_id ? (
          <span className="inline-flex items-center px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-primary)] font-mono text-xs font-semibold">
            {row.loan_id}
          </span>
        ) : (
          <span className="text-[var(--text-disabled)]">-</span>
        ),
    },
    {
      header: 'File / Target',
      accessor: 'filename',
      sortable: true,
      cellClassName: 'max-w-[240px]',
      render: (row) =>
        row.filename ? (
          <span className="block truncate text-xs font-medium text-[var(--text-primary)]" title={row.filename}>
            {row.filename}
          </span>
        ) : (
          <span className="text-[var(--text-disabled)]">-</span>
        ),
    },
    {
      header: 'Mode',
      accessor: 'ingestion_mode',
      sortable: true,
      cellClassName: 'whitespace-nowrap',
      render: (row) =>
        row.ingestion_mode ? (
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            {row.ingestion_mode}
          </span>
        ) : (
          <span className="text-[var(--text-disabled)]">-</span>
        ),
    },
    {
      header: 'Records',
      accessor: 'record_count',
      sortable: true,
      filterType: 'number',
      cellClassName: 'whitespace-nowrap text-right',
      render: (row) =>
        row.record_count !== null && row.record_count !== undefined ? (
          <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">
            {Number(row.record_count).toLocaleString()}
          </span>
        ) : (
          <span className="text-[var(--text-disabled)]">-</span>
        ),
    },
    {
      header: 'Performed By',
      accessor: 'username',
      sortable: true,
      cellClassName: 'whitespace-nowrap',
      render: (row) => (
        <div className="flex flex-col leading-tight">
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            {row.username || 'System'}
          </span>
          {row.email && (
            <span className="text-[11px] text-[var(--text-secondary)]">
              {row.email}
            </span>
          )}
        </div>
      ),
    },
    {
      header: 'Role',
      accessor: 'user_role',
      sortable: true,
      cellClassName: 'whitespace-nowrap',
      render: (row) =>
        row.user_role ? (
          <span className="text-xs text-[var(--text-secondary)]">{row.user_role}</span>
        ) : (
          <span className="text-[var(--text-disabled)]">-</span>
        ),
    },
  ], []);

  const headerActions = useMemo(() => (
    <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap">
      {/* Quick Action Type Filter Pills */}
      <div className="inline-flex items-center bg-[var(--bg-elevated)] border border-[var(--border)] rounded-lg p-0.5 h-9">
        {[
          { key: 'ALL', label: 'All' },
          { key: 'INGESTED', label: 'Ingested' },
          { key: 'UPDATED', label: 'Updated' },
          { key: 'DELETED', label: 'Deleted' },
        ].map((tab) => {
          const isSelected = actionFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => handleQuickActionFilter(tab.key)}
              className={`px-2.5 h-7 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-[var(--primary)] text-white shadow-2xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Date Range Picker */}
      <div className="inline-flex items-center bg-[var(--bg-elevated)] border border-[var(--border)] dark:border-[#334155] hover:border-[var(--border-strong)] focus-within:border-[#38BDF8] focus-within:ring-2 focus-within:ring-[#38BDF8]/25 rounded-lg shadow-2xs h-9 px-2 gap-1 sm:gap-1.5 transition-all shrink-0 max-w-full overflow-x-auto">
        <svg className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
        <div className="flex items-center text-xs text-[var(--text-primary)]">
          <input
            id="activity-from-date"
            type="date"
            value={fromDate}
            onChange={handleFromDateChange}
            max={toDate || undefined}
            className="bg-transparent border-0 p-0 text-[11px] sm:text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8] rounded cursor-pointer w-[100px] sm:w-[118px]"
            title="From Date"
          />
          <span className="text-[var(--text-disabled)] mx-0.5 sm:mx-1 select-none font-medium">→</span>
          <input
            id="activity-to-date"
            type="date"
            value={toDate}
            onChange={handleToDateChange}
            min={fromDate || undefined}
            className="bg-transparent border-0 p-0 text-[11px] sm:text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8] rounded cursor-pointer w-[100px] sm:w-[118px]"
            title="To Date"
          />
        </div>

        <div className="h-4 w-px bg-[var(--border)] dark:bg-[#334155] mx-0.5"></div>

        <select
          value={selectedPreset}
          onChange={(e) => handlePresetSelect(e.target.value)}
          className="bg-transparent border-0 py-0 pl-1 pr-5 text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8] rounded cursor-pointer"
          aria-label="Date range quick presets"
        >
          <option value="" className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">All</option>
          {selectedPreset === 'custom' && (
            <option value="custom" disabled hidden className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">Custom</option>
          )}
          <option value="today" className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">Today</option>
          <option value="yesterday" className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">Yesterday</option>
          <option value="last7" className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">Last 7 Days</option>
          <option value="last30" className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">Last 30 Days</option>
          <option value="thisMonth" className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">This Month</option>
        </select>

        {(fromDate || toDate) && (
          <Tooltip text="Clear date filter" position="bottom">
            <button
              type="button"
              onClick={handleClearDateFilter}
              className="p-1 text-[var(--text-secondary)] hover:text-[var(--error)] hover:bg-[var(--error-bg)] rounded transition-colors cursor-pointer"
              aria-label="Clear date filter"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </Tooltip>
        )}
      </div>

      {/* Refresh Button */}
      <Tooltip text="Refresh Activity Logs" position="bottom">
        <button
          type="button"
          onClick={fetchLogs}
          disabled={loading}
          className="w-9 h-9 inline-flex items-center justify-center border border-[var(--border)] dark:border-[#334155] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] disabled:opacity-50 text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-medium rounded-lg transition-all shadow-2xs hover:shadow-xs cursor-pointer select-none"
          aria-label="Refresh Activity Logs"
        >
          <svg className={`w-3.5 h-3.5 text-current ${loading ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
          </svg>
        </button>
      </Tooltip>
    </div>
  ), [
    actionFilter,
    handleQuickActionFilter,
    fromDate,
    toDate,
    selectedPreset,
    loading,
    handleFromDateChange,
    handleToDateChange,
    handlePresetSelect,
    handleClearDateFilter,
    fetchLogs,
  ]);

  return (
    <div className="h-[100dvh] flex flex-col bg-[var(--bg-app)] text-[var(--text-primary)] overflow-hidden pt-[60px] transition-colors duration-200">
      <main className="flex-1 flex flex-col min-h-0 max-w-7xl 2xl:max-w-[1920px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-3.5 sm:py-6">
        <div className="mb-3 sm:mb-4 flex-shrink-0 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight">Activity Log</h1>
            {(fromDate || toDate) && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/30">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--primary)]"></span>
                Date Filter Active
              </span>
            )}
          </div>
        </div>

        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <DataTable
            persistKey="activity_logs"
            data={logs}
            columns={columns}
            loading={loading}
            error={error}
            searchable={true}
            customHeader={headerActions}
            pagination={true}
            itemsPerPageOptions={[5, 10, 25, 50]}
            defaultItemsPerPage={10}
            serverSide={true}
            totalCount={totalCount}
            serverFilterOptions={serverFilterOptions}
            onFetchFilterOptions={handleFetchFilterOptions}
            onPageChange={handlePageChange}
            onItemsPerPageChange={handleItemsPerPageChange}
            onSearchChange={handleSearchChange}
            onSortChange={handleSortChange}
            onFilterChange={handleFilterChange}
            onClearFilters={handleClearFilters}
            emptyMessage="No activity logs recorded yet."
            rowKey="id"
          />
        </div>
      </main>
    </div>
  );
};

export default ActivityLogPage;
