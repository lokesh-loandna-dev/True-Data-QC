import { loanService } from '../services/loanService';
import { dataDictionaryService } from '../services/dataDictionaryService';
import { prohanceService } from '../services/prohanceService';
import { activityLogService } from '../services/activityLogService';
import { loadPersistedTableState } from './tablePersistence';
import { useUserStore } from '../features/userManagement/store/useUserStore';

const dashboardCache = new Map();
const dataDictionaryCache = new Map();
const prohanceCache = new Map();
const activityLogCache = new Map();
const inFlightRequests = new Map();

export const getUserCacheKey = (user) => user?.id || user?.username || 'default';

const isAnyAdminRole = (role) => {
  const lower = (role || '').trim().toLowerCase();
  return (
    lower === 'super admin' ||
    lower === 'super_admin' ||
    lower === 'admin' ||
    lower.includes('admin')
  );
};

export const getDashboardCache = (userKey) => dashboardCache.get(userKey);
export const setDashboardCache = (userKey, value) => dashboardCache.set(userKey, value);

export const getDataDictionaryCache = (userKey) => dataDictionaryCache.get(userKey);
export const setDataDictionaryCache = (userKey, value) => dataDictionaryCache.set(userKey, value);

export const getProhanceCache = (userKey) => prohanceCache.get(userKey);
export const setProhanceCache = (userKey, value) => prohanceCache.set(userKey, value);

export const getActivityLogCache = (userKey) => activityLogCache.get(userKey);
export const setActivityLogCache = (userKey, value) => activityLogCache.set(userKey, value);

/**
 * Deduplicate concurrent requests for the same key so hover-prefetch + mount never double-fetch.
 */
export const dedupeRequest = (requestKey, fn) => {
  if (inFlightRequests.has(requestKey)) {
    return inFlightRequests.get(requestKey);
  }
  const promise = Promise.resolve()
    .then(fn)
    .finally(() => {
      inFlightRequests.delete(requestKey);
    });
  inFlightRequests.set(requestKey, promise);
  return promise;
};

const getUtcDateBounds = (fDate, tDate) => {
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
};

export const formatProhanceReports = (reports, fallbackUsername = 'Admin User') => {
  if (!Array.isArray(reports)) return [];
  return reports.map((r) => ({
    id: r.report_id,
    fileName: r.original_filename,
    uploadDate: new Date(r.uploaded_at).toISOString().split('T')[0],
    time: new Date(r.uploaded_at).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }),
    userName: r.user_name || fallbackUsername,
  }));
};

/**
 * Warm the data cache for a given route path before the user clicks (on hover or idle).
 */
export const prefetchTabData = (path, user) => {
  if (!path || !user) return;
  const userKey = getUserCacheKey(user);

  if (path === '/dashboard' && !dashboardCache.has(userKey)) {
    const page = loadPersistedTableState('dashboard_packages:page', 1);
    const limit = loadPersistedTableState('dashboard_packages:limit', 10);
    const search = loadPersistedTableState('dashboard_packages:searchTerm', '');
    const sortConfig = loadPersistedTableState('dashboard_packages:sortConfig', { key: 'uploaded_at', direction: 'desc' });
    const filters = loadPersistedTableState('dashboard_packages:columnFilters', {});
    const fromDate = loadPersistedTableState('dashboard_packages:fromDate', '');
    const toDate = loadPersistedTableState('dashboard_packages:toDate', '');
    const { fromIso, toIso } = getUtcDateBounds(fromDate, toDate);

    const params = {
      page,
      limit,
      search,
      from_date: fromIso,
      to_date: toIso,
      sort_by: sortConfig?.key || 'uploaded_at',
      sort_dir: sortConfig?.direction || 'desc',
      filters,
      include_filter_options: true,
    };
    const reqKey = `dashboard:${userKey}:${JSON.stringify(params)}`;
    dedupeRequest(reqKey, async () => {
      const response = await loanService.getPackages(params);
      if (response?.status === 'success') {
        const nextPackages = response.packages || [];
        dashboardCache.set(userKey, {
          packages: nextPackages,
          totalCount: response.total ?? nextPackages.length,
          serverFilterOptions: response.filter_options || {},
        });
      }
      return response;
    }).catch(() => {});
    return;
  }

  if (path === '/data-dictionary' && !dataDictionaryCache.has(userKey)) {
    const page = loadPersistedTableState('data_dictionary:page', 1);
    const limit = loadPersistedTableState('data_dictionary:limit', 10);
    const search = loadPersistedTableState('data_dictionary:search', '');
    const sortBy = loadPersistedTableState('data_dictionary:sortBy', 'id');
    const sortOrder = loadPersistedTableState('data_dictionary:sortOrder', 'asc');
    const filters = loadPersistedTableState('data_dictionary:filters', {});

    const params = { page, limit, search, sortBy, sortOrder, filters };
    const reqKey = `dd:${userKey}:${JSON.stringify(params)}`;
    dedupeRequest(reqKey, async () => {
      const response = await dataDictionaryService.getDataDictionary(params);
      if (response) {
        dataDictionaryCache.set(userKey, {
          data: response.data || [],
          totalRecords: response.total || 0,
          columnsList: response.columns || [],
          serverFilterOptions: response.filter_options || {},
          userSelectedColumns: response.user_selected_columns,
        });
      }
      return response;
    }).catch(() => {});
    return;
  }

  if (path === '/users' && isAnyAdminRole(user?.role)) {
    const state = useUserStore.getState();
    if (state.users.length === 0) {
      state.fetchUsers().catch(() => {});
    }
    return;
  }

  if (path === '/activity-log' && !activityLogCache.has(userKey)) {
    const page = loadPersistedTableState('activity_logs:page', 1);
    const limit = loadPersistedTableState('activity_logs:limit', 10);
    const search = loadPersistedTableState('activity_logs:searchTerm', '');
    const actionType = loadPersistedTableState('activity_logs:actionFilter', 'ALL');
    const sortConfig = loadPersistedTableState('activity_logs:sortConfig', { key: 'created_at', direction: 'desc' });
    const filters = loadPersistedTableState('activity_logs:columnFilters', {});
    const fromDate = loadPersistedTableState('activity_logs:fromDate', '');
    const toDate = loadPersistedTableState('activity_logs:toDate', '');
    const { fromIso, toIso } = getUtcDateBounds(fromDate, toDate);

    const params = {
      page,
      limit,
      search,
      action_type: actionType,
      from_date: fromIso,
      to_date: toIso,
      sort_by: sortConfig?.key || 'created_at',
      sort_dir: sortConfig?.direction || 'desc',
      filters,
      include_filter_options: true,
    };
    const reqKey = `activity-log:${userKey}:${JSON.stringify(params)}`;
    dedupeRequest(reqKey, async () => {
      const response = await activityLogService.getActivityLogs(params);
      if (response?.status === 'success') {
        const nextLogs = response.logs || [];
        activityLogCache.set(userKey, {
          logs: nextLogs,
          totalCount: response.total ?? nextLogs.length,
          serverFilterOptions: response.filter_options || {},
        });
      }
      return response;
    }).catch(() => {});
    return;
  }

  if (path === '/prohance' && isAnyAdminRole(user?.role) && !prohanceCache.has(userKey)) {
    const reqKey = `prohance:${userKey}`;
    dedupeRequest(reqKey, async () => {
      const reports = await prohanceService.getReports();
      if (Array.isArray(reports)) {
        prohanceCache.set(userKey, formatProhanceReports(reports, user?.username || 'Admin User'));
      }
      return reports;
    }).catch(() => {});
  }
};

export const clearTabDataCaches = () => {
  dashboardCache.clear();
  dataDictionaryCache.clear();
  prohanceCache.clear();
  activityLogCache.clear();
  inFlightRequests.clear();
  useUserStore.setState({ users: [], loading: false, error: null });
};
