import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { encodePackageId } from '../utils/routeCipher';
import { useAuth } from '../hooks/useAuth';
import { loanService } from '../services/loanService';
import { DataTable } from '../components/DataTable';
import Tooltip from '../components/Tooltip';
import DatePicker from '../components/DatePicker';
import { notify } from '../utils/toast';
import { exportToExcel } from '../utils/excelExport';
import { useSessionStorageState } from '../utils/tablePersistence';
import {
  getUserCacheKey,
  getDashboardCache,
  setDashboardCache,
  dedupeRequest,
} from '../utils/tabDataCache';


const MODE_FILTER_OPTIONS = ['Pre-UW', 'Junior-UW'];

/** Safely parse dates, ensuring UTC timestamps without a timezone suffix are treated as UTC */
const parseUtcDate = (dateVal) => {
  if (!dateVal) return null;
  if (typeof dateVal === 'string' && !dateVal.endsWith('Z') && !/[+-]\d{2}:\d{2}$/.test(dateVal)) {
    return new Date(dateVal + 'Z');
  }
  return new Date(dateVal);
};

/**
 * Compact, unified single-strip detailed row view showing package metrics and actions.
 * Automatically fits 100% of the visible container width ("first view size").
 */
const PackageDetailedRowView = ({
  pkg,
  onCollapse,
  containerWidth
}) => {
  const parsedDate = parseUtcDate(pkg.uploaded_at);
  const formattedDate = parsedDate && !isNaN(parsedDate.getTime())
    ? parsedDate.toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    })
    : '-';

  return (
    <div className="bg-[var(--bg-muted)] border-y border-[var(--border)] transition-all overflow-hidden rounded-lg">
      {/* Container adapts to card width on mobile or table width on desktop */}
      <div
        className="px-2.5 sm:px-4 py-2 space-y-2 box-border max-w-full"
        style={containerWidth ? { maxWidth: '100%', width: `${containerWidth}px` } : { width: '100%' }}
      >
        {/* Top Bar: Identity & Close */}
        <div className="flex items-center justify-between gap-3 pb-1.5 border-b border-[var(--border)]">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <Link
              to={`/dashboard/package/${encodePackageId(pkg.id)}`}
              onClick={(e) => e.stopPropagation()}
              className="text-xs font-bold text-[var(--text-primary)] hover:text-[var(--primary)] hover:underline truncate max-w-sm sm:max-w-md transition-colors cursor-pointer"
              title={pkg.filename}
            >
              {pkg.filename}
            </Link>
            {pkg.loan_id && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-secondary)] font-mono text-[11px] font-semibold">
                Loan ID: {pkg.loan_id}
              </span>
            )}
            <span className="text-[11px] text-[var(--text-secondary)] hidden sm:inline">
              Uploaded by <strong className="text-[var(--text-primary)] font-medium">{pkg.uploaded_by || 'System'}</strong>
              {pkg.uploaded_email && ` (${pkg.uploaded_email})`} • {formattedDate}
            </span>
          </div>

          <div className="flex items-center flex-shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCollapse();
              }}
              className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] rounded-md transition-colors cursor-pointer"
              title="Close details"
              aria-label="Close details"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Unified Single Strip: Validation & Pending (5 items) + Divider + Action Breakdown (7 items) */}
        <div className="bg-[var(--bg-surface)] rounded-lg border border-[var(--border)] shadow-2xs p-1.5 flex flex-col md:flex-row items-stretch gap-1.5">
          {/* Validation & Pending Group (5 items - 42%) */}
          <div className="w-full md:w-[42%] grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-1.5 text-center">
            <div className="bg-[var(--bg-elevated)] py-1 px-1 rounded border border-[var(--border)] flex flex-col justify-between min-h-[46px]">
              <span className="block text-[10px] text-[var(--text-secondary)] font-medium leading-tight">Total Fields</span>
              <span className="font-mono text-xs font-bold text-[var(--text-primary)]">{pkg.total_fields ?? 0}</span>
            </div>
            <div className="bg-[var(--success-bg)] py-1 px-1 rounded border border-[var(--success)]/30 flex flex-col justify-between min-h-[46px]">
              <span className="block text-[10px] text-[var(--success)] font-medium leading-tight">Final Valid</span>
              <span className="font-mono text-xs font-bold text-[var(--success)]">{pkg.final_valid ?? 0}</span>
            </div>
            <div className="bg-[var(--error-bg)] py-1 px-1 rounded border border-[var(--error)]/30 flex flex-col justify-between min-h-[46px]">
              <span className="block text-[10px] text-[var(--error)] font-medium leading-tight">Final Invalid</span>
              <span className="font-mono text-xs font-bold text-[var(--error)]">{pkg.final_invalid ?? 0}</span>
            </div>
            <div className="bg-[var(--warning-bg)] py-1 px-1 rounded border border-[var(--warning)]/30 flex flex-col justify-between min-h-[46px]">
              <span className="block text-[10px] text-[var(--warning)] font-medium leading-tight">Review Required</span>
              <span className="font-mono text-xs font-bold text-[var(--warning)]">{pkg.review_required ?? 0}</span>
            </div>
            <div className="bg-[var(--warning-bg)] py-1 px-0.5 rounded border border-[var(--warning)]/40 flex flex-col justify-between min-h-[46px]">
              <div className="flex items-center justify-center gap-0.5">
                <span className="block text-[10px] text-[var(--warning)] font-semibold leading-tight">Pending Action</span>
                <Tooltip text="Calculates only Invalid and Review Required" position="top">
                  <span className="text-[var(--warning)]/70 hover:text-[var(--warning)] cursor-help inline-flex items-center">
                    <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </span>
                </Tooltip>
              </div>
              <span className={`font-mono text-xs font-bold ${(pkg.yet_to_take_action ?? 0) > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-disabled)]'}`}>
                {pkg.yet_to_take_action ?? 0}
              </span>
            </div>
          </div>

          {/* Divider */}
          <div className="hidden md:block w-px bg-[var(--border)] self-stretch my-0.5"></div>

          {/* Action Status Breakdown Group (7 items - 58%) */}
          <div className="w-full md:w-[58%] grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-1.5 text-center">
            <div className="bg-[var(--bg-elevated)] py-1 px-0.5 rounded border border-[var(--border)] flex flex-col justify-between min-h-[46px]">
              <span className="block text-[10px] text-[var(--text-secondary)] font-medium leading-tight">Corrected</span>
              <span className={`font-mono text-xs font-bold ${(pkg.action_corrected ?? 0) > 0 ? 'text-[var(--success)]' : 'text-[var(--text-disabled)]'}`}>
                {pkg.action_corrected ?? 0}
              </span>
            </div>
            <div className="bg-[var(--bg-elevated)] py-1 px-0.5 rounded border border-[var(--border)] flex flex-col justify-between min-h-[46px]">
              <span className="block text-[10px] text-[var(--text-secondary)] font-medium leading-tight">Incorrect Status</span>
              <span className={`font-mono text-xs font-bold ${(pkg.action_incorrect_status ?? 0) > 0 ? 'text-[var(--error)]' : 'text-[var(--text-disabled)]'}`}>
                {pkg.action_incorrect_status ?? 0}
              </span>
            </div>
            <div className="bg-[var(--bg-elevated)] py-1 px-0.5 rounded border border-[var(--border)] flex flex-col justify-between min-h-[46px]">
              <span className="block text-[10px] text-[var(--text-secondary)] font-medium leading-tight">Not Applicable</span>
              <span className={`font-mono text-xs font-bold ${(pkg.action_not_applicable ?? 0) > 0 ? 'text-[var(--text-primary)]' : 'text-[var(--text-disabled)]'}`}>
                {pkg.action_not_applicable ?? 0}
              </span>
            </div>
            <div className="bg-[var(--bg-elevated)] py-1 px-0.5 rounded border border-[var(--border)] flex flex-col justify-between min-h-[46px]">
              <span className="block text-[10px] text-[var(--text-secondary)] font-medium leading-tight">Need Review</span>
              <span className={`font-mono text-xs font-bold ${(pkg.action_need_review ?? 0) > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-disabled)]'}`}>
                {pkg.action_need_review ?? 0}
              </span>
            </div>
            <div className="bg-[var(--bg-elevated)] py-1 px-0.5 rounded border border-[var(--border)] flex flex-col justify-between min-h-[46px]">
              <span className="block text-[10px] text-[var(--text-secondary)] font-medium leading-tight">Review Completed</span>
              <span className={`font-mono text-xs font-bold ${(pkg.action_review_completed ?? 0) > 0 ? 'text-[#2DD4BF]' : 'text-[var(--text-disabled)]'}`}>
                {pkg.action_review_completed ?? 0}
              </span>
            </div>
            <div className="bg-[var(--bg-elevated)] py-1 px-0.5 rounded border border-[var(--border)] flex flex-col justify-between min-h-[46px]">
              <span className="block text-[10px] text-[var(--text-secondary)] font-medium leading-tight">Out of Scope</span>
              <span className={`font-mono text-xs font-bold ${(pkg.action_out_of_scope ?? 0) > 0 ? 'text-[#C084FC]' : 'text-[var(--text-disabled)]'}`}>
                {pkg.action_out_of_scope ?? 0}
              </span>
            </div>
            <div className="bg-[var(--bg-elevated)] py-1 px-0.5 rounded border border-[var(--border)] flex flex-col justify-between min-h-[46px]">
              <span className="block text-[10px] text-[var(--text-secondary)] font-medium leading-tight">Others</span>
              <span className={`font-mono text-xs font-bold ${(pkg.action_others ?? 0) > 0 ? 'text-[#60A5FA]' : 'text-[var(--text-disabled)]'}`}>
                {pkg.action_others ?? 0}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const DashboardPage = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const cacheUserKey = getUserCacheKey(user);
  const initialCache = getDashboardCache(cacheUserKey);
  const [packages, setPackages] = useState(() => initialCache?.packages || []);
  const [totalCount, setTotalCount] = useState(() => initialCache?.totalCount || 0);
  const [page, setPage] = useSessionStorageState('dashboard_packages:page', 1);
  const [limit, setLimit] = useSessionStorageState('dashboard_packages:limit', 10);
  const [searchTerm, setSearchTerm] = useSessionStorageState('dashboard_packages:searchTerm', '');
  const [sortConfig, setSortConfig] = useSessionStorageState('dashboard_packages:sortConfig', { key: 'uploaded_at', direction: 'desc' });
  const [columnFilters, setColumnFilters] = useSessionStorageState('dashboard_packages:columnFilters', {});
  const [serverFilterOptions, setServerFilterOptions] = useState(() => initialCache?.serverFilterOptions || {});
  const [exportLoading, setExportLoading] = useState(false);
  const [loading, setLoading] = useState(() => !initialCache);
  const [error, setError] = useState('');
  const [rowExportLoadingId, setRowExportLoadingId] = useState(null);

  // Package Selection State for Bulk Download
  const [selectedPackageIds, setSelectedPackageIds] = useState(new Set());
  const [selectedPackageMeta, setSelectedPackageMeta] = useState({});
  const [selectAllScope, setSelectAllScope] = useState(null);
  const [selectAllLoading, setSelectAllLoading] = useState(false);
  const [bulkDownloadLoading, setBulkDownloadLoading] = useState(false);
  const [bulkDownloadProgress, setBulkDownloadProgress] = useState(0);
  const [showDeleteAllModal, setShowDeleteAllModal] = useState(false);
  const [deleteAllLoading, setDeleteAllLoading] = useState(false);
  const [showDeleteSelectedModal, setShowDeleteSelectedModal] = useState(false);
  const [bulkDeleteLoading, setBulkDeleteLoading] = useState(false);

  // Expandable Row State
  const [expandedRowKeys, setExpandedRowKeys] = useSessionStorageState('dashboard_packages:expandedRowKeys', []);

  // Date-based filter state
  const [fromDate, setFromDate] = useSessionStorageState('dashboard_packages:fromDate', '');
  const [toDate, setToDate] = useSessionStorageState('dashboard_packages:toDate', '');
  const [selectedPreset, setSelectedPreset] = useSessionStorageState('dashboard_packages:selectedPreset', '');

  const isSuperAdmin = useMemo(() => {
    const r = (user?.role || '').trim().toLowerCase();
    return r === 'super admin' || r === 'super_admin' || r === 'admin';
  }, [user]);

  const isAnyAdmin = useMemo(() => {
    const r = (user?.role || '').trim().toLowerCase();
    return isSuperAdmin || r.includes('admin');
  }, [user, isSuperAdmin]);

  const isAdmin = isAnyAdmin;

  const handleToggleExpand = useCallback((key) => {
    setExpandedRowKeys((prev) => (prev.includes(key) ? [] : [key]));
  }, []);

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

  const buildQueryParams = useCallback((overrides = {}) => {
    const { fromIso, toIso } = getUtcDateBounds(fromDate, toDate);
    return {
      page,
      limit,
      search: searchTerm,
      from_date: fromIso,
      to_date: toIso,
      sort_by: sortConfig?.key || 'uploaded_at',
      sort_dir: sortConfig?.direction || 'desc',
      filters: columnFilters,
      ...overrides,
    };
  }, [page, limit, searchTerm, fromDate, toDate, sortConfig, columnFilters, getUtcDateBounds]);

  const fetchPackages = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = buildQueryParams();
      const response = await loanService.getPackages(params);
      if (response.status === 'success') {
        const nextPackages = response.packages || [];
        const nextTotal = response.total ?? nextPackages.length;
        const nextFilterOptions = response.filter_options || serverFilterOptions;
        setPackages(nextPackages);
        setTotalCount(nextTotal);
        if (response.filter_options) {
          setServerFilterOptions(response.filter_options);
        }
        setDashboardCache(cacheUserKey, {
          packages: nextPackages,
          totalCount: nextTotal,
          serverFilterOptions: nextFilterOptions,
        });
      } else {
        setError('Failed to fetch saved packages.');
      }
    } catch (err) {
      setError(err.message || 'An error occurred while fetching packages.');
    } finally {
      setLoading(false);
    }
  }, [buildQueryParams, serverFilterOptions, cacheUserKey]);

  const isFirstFetchRef = useRef(true);

  useEffect(() => {
    let active = true;
    const cached = getDashboardCache(cacheUserKey);
    const isInitialMount = isFirstFetchRef.current;
    isFirstFetchRef.current = false;
    if (!isInitialMount || !cached) {
      setLoading(true);
    }
    const currentFilterOptions = cached?.serverFilterOptions || serverFilterOptions;
    const params = buildQueryParams();
    const reqKey = `dashboard:${cacheUserKey}:${JSON.stringify(params)}`;
    dedupeRequest(reqKey, () => loanService.getPackages(params))
      .then(response => {
        if (active) {
          if (response.status === 'success') {
            const nextPackages = response.packages || [];
            const nextTotal = response.total ?? nextPackages.length;
            const nextFilterOptions = response.filter_options || currentFilterOptions;
            setError('');
            setPackages(nextPackages);
            setTotalCount(nextTotal);
            if (response.filter_options) {
              setServerFilterOptions(response.filter_options);
            }
            setDashboardCache(cacheUserKey, {
              packages: nextPackages,
              totalCount: nextTotal,
              serverFilterOptions: nextFilterOptions,
            });
          } else {
            setError('Failed to fetch saved packages.');
          }
          setLoading(false);
        }
      })
      .catch(err => {
        if (active && err.name !== 'AbortError') {
          setError(err.message || 'An error occurred while fetching packages.');
        }
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [buildQueryParams, cacheUserKey]);

  const handlePageChange = useCallback((newPage) => {
    setPage(newPage);
  }, []);

  const handleItemsPerPageChange = useCallback((newLimit) => {
    setLimit(newLimit);
    setPage(1);
  }, []);

  const handleSearchChange = useCallback((val) => {
    setSearchTerm((prev) => {
      if (prev === val) return prev;
      setPage(1);
      return val;
    });
  }, []);

  const handleSortChange = useCallback((nextSort) => {
    setSortConfig(nextSort);
    setPage(1);
  }, []);

  const handleFilterChange = useCallback((nextFilters) => {
    setColumnFilters(nextFilters || {});
    setPage(1);
  }, []);

  const handleFetchFilterOptions = useCallback(async (column, modalSearch = '', requestOptions = {}) => {
    const { fromIso, toIso } = getUtcDateBounds(fromDate, toDate);
    const otherFilters = {};
    if (columnFilters && typeof columnFilters === 'object') {
      Object.entries(columnFilters).forEach(([k, v]) => {
        if (k !== column) otherFilters[k] = v;
      });
    }
    const response = await loanService.getFilterOptions(
      {
        column,
        search: modalSearch ? modalSearch.trim() : undefined,
        global_search: searchTerm || undefined,
        from_date: fromIso,
        to_date: toIso,
        filters: otherFilters,
      },
      requestOptions
    );
    return response?.options || [];
  }, [fromDate, toDate, searchTerm, columnFilters, getUtcDateBounds]);

  const handleDeletePackage = useCallback(async (packageId, filename) => {
    if (!window.confirm(`Are you sure you want to delete "${filename}"? This action cannot be undone.`)) {
      return;
    }
    try {
      setLoading(true);
      await loanService.deletePackage(packageId);
      setSelectedPackageIds(prev => {
        if (!prev.has(packageId)) return prev;
        const next = new Set(prev);
        next.delete(packageId);
        return next;
      });
      setSelectAllScope(prev => {
        if (!prev) return null;
        const nextIds = prev.ids.filter(id => id !== packageId);
        return nextIds.length > 0 ? { ...prev, ids: nextIds } : null;
      });
      notify.success(`Package "${filename}" deleted successfully`);
      await fetchPackages();
    } catch (err) {
      const errMsg = err.message || 'Failed to delete the package.';
      setError(errMsg);
      notify.error(errMsg);
    } finally {
      setLoading(false);
    }
  }, [fetchPackages]);

  const handleConfirmDeleteAll = useCallback(async () => {
    try {
      setDeleteAllLoading(true);
      await loanService.clearAllPackages();
      notify.success('All saved loan packages cleared successfully');
      setSelectedPackageIds(new Set());
      setSelectedPackageMeta({});
      setSelectAllScope(null);
      setShowDeleteAllModal(false);
      await fetchPackages();
    } catch (err) {
      const errMsg = err.message || 'Failed to delete all packages.';
      setError(errMsg);
      notify.error(errMsg);
    } finally {
      setDeleteAllLoading(false);
    }
  }, [fetchPackages]);

  const handleConfirmDeleteSelected = useCallback(async () => {
    const ids = Array.from(selectedPackageIds);
    if (ids.length === 0) return;
    try {
      setBulkDeleteLoading(true);
      if (loanService.bulkDeletePackages) {
        await loanService.bulkDeletePackages(ids);
      } else {
        await Promise.all(ids.map((id) => loanService.deletePackage(id)));
      }
      notify.success(`${ids.length} package(s) deleted successfully`);
      setSelectedPackageIds(new Set());
      setSelectedPackageMeta({});
      setSelectAllScope(null);
      setShowDeleteSelectedModal(false);
      await fetchPackages();
    } catch (err) {
      const errMsg = err.message || 'Failed to delete selected packages.';
      setError(errMsg);
      notify.error(errMsg);
    } finally {
      setBulkDeleteLoading(false);
    }
  }, [selectedPackageIds, fetchPackages]);

  const handleDeleteAll = useCallback(() => {
    setShowDeleteAllModal(true);
  }, []);

  // Quick export of individual package audit details from row
  const handleExportRowPackage = useCallback(async (pkg) => {
    setRowExportLoadingId(pkg.id);
    try {
      const response = await loanService.getPackageDetails(pkg.id);
      if (response.status === 'success' && response.records) {
        exportToExcel({
          filename: response.package?.filename || pkg.filename || 'Package_Audit',
          records: response.records,
          summary: response.summary || {},
          reportSuffix: '_Audit_Report',
          loanId: response.loan_id || response.package?.loan_id || pkg.loan_id,
          username: response.package?.uploaded_by || pkg.uploaded_by,
          email: response.package?.uploaded_email || pkg.uploaded_email
        });
        notify.success(`Exported "${pkg.filename}" audit report successfully!`);
      } else {
        notify.error('Failed to load package details for export.');
      }
    } catch (err) {
      console.error('Failed to export package audit report:', err);
      notify.error(err.message || 'Failed to export package audit report.');
    } finally {
      setRowExportLoadingId(null);
    }
  }, []);

  // Server already filters by date; keep alias for downstream references
  const dateFilteredPackages = packages;

  const handlePresetSelect = useCallback((preset) => {
    setPage(1);
    if (!preset || preset === 'clear' || preset === 'all') {
      setSelectedPreset('');
      setFromDate('');
      setToDate('');
      return;
    }
    setSelectedPreset(preset);

    const now = new Date();
    const formatYMD = (d) => {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    };

    const todayStr = formatYMD(now);

    if (preset === 'today') {
      setFromDate(todayStr);
      setToDate(todayStr);
    } else if (preset === 'yesterday') {
      const yest = new Date(now);
      yest.setDate(yest.getDate() - 1);
      const yestStr = formatYMD(yest);
      setFromDate(yestStr);
      setToDate(yestStr);
    } else if (preset === 'last7') {
      const past = new Date(now);
      past.setDate(past.getDate() - 6);
      setFromDate(formatYMD(past));
      setToDate(todayStr);
    } else if (preset === 'last30') {
      const past = new Date(now);
      past.setDate(past.getDate() - 29);
      setFromDate(formatYMD(past));
      setToDate(todayStr);
    } else if (preset === 'thisMonth') {
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      setFromDate(formatYMD(startOfMonth));
      setToDate(todayStr);
    }
  }, []);

  const handleFromDateChange = useCallback((valOrEvent) => {
    const val = typeof valOrEvent === 'string' ? valOrEvent : (valOrEvent?.target?.value || '');
    setPage(1);
    setFromDate(val);
    if (!val && !toDate) {
      setSelectedPreset('');
    } else {
      setSelectedPreset('custom');
    }
    if (toDate && val && val > toDate) {
      setToDate(val);
    }
  }, [toDate]);

  const handleToDateChange = useCallback((valOrEvent) => {
    const val = typeof valOrEvent === 'string' ? valOrEvent : (valOrEvent?.target?.value || '');
    setPage(1);
    setToDate(val);
    if (!val && !fromDate) {
      setSelectedPreset('');
    } else {
      setSelectedPreset('custom');
    }
    if (fromDate && val && val < fromDate) {
      setFromDate(val);
    }
  }, [fromDate]);

  const handleClearDateFilter = useCallback(() => {
    setPage(1);
    setFromDate('');
    setToDate('');
    setSelectedPreset('');
  }, []);

  // Export full or filtered dashboard packages list to Excel via server-side streaming
  const handleExportPackages = useCallback(async () => {
    setExportLoading(true);
    try {
      const { fromIso, toIso } = getUtcDateBounds(fromDate, toDate);
      const blob = await loanService.exportPackagesExcel({
        search: searchTerm,
        from_date: fromIso,
        to_date: toIso,
        sort_by: sortConfig?.key || 'uploaded_at',
        sort_dir: sortConfig?.direction || 'desc',
        filters: columnFilters,
      });
      const dateStr = new Date().toISOString().split('T')[0];
      const filenameSuffix = (fromDate || toDate)
        ? `_${fromDate || 'start'}_to_${toDate || 'end'}`
        : '';
      const filename = `Loan_Packages_${dateStr}${filenameSuffix}.xlsx`;

      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);

      notify.success('Exported packages to Excel successfully!');
    } catch (err) {
      console.error('Failed to export loan packages to Excel:', err);
      notify.error(err.message || 'Failed to export packages to Excel');
    } finally {
      setExportLoading(false);
    }
  }, [fromDate, toDate, searchTerm, sortConfig, columnFilters, getUtcDateBounds]);

  const selectedCount = selectedPackageIds.size;

  // Total rows of selected packages across all pages
  const selectedTotalRows = useMemo(() => {
    if (selectedPackageIds.size === 0) return 0;
    const currentPageMap = new Map(dateFilteredPackages.map(p => [p.id, Number(p.total_fields) || 0]));
    let total = 0;
    selectedPackageIds.forEach(id => {
      if (selectedPackageMeta[id] !== undefined) {
        total += Number(selectedPackageMeta[id]) || 0;
      } else if (currentPageMap.has(id)) {
        total += currentPageMap.get(id);
      }
    });
    return total;
  }, [selectedPackageIds, selectedPackageMeta, dateFilteredPackages]);

  const MAX_BULK_SELECTION = 100;

  const isFiltered = Boolean(fromDate || toDate || searchTerm || Object.keys(columnFilters || {}).length > 0);
  const selectionScopeKey = useMemo(() => JSON.stringify({
    search: searchTerm || '',
    fromDate: fromDate || '',
    toDate: toDate || '',
    sortBy: sortConfig?.key || 'uploaded_at',
    sortDir: sortConfig?.direction || 'desc',
    filters: columnFilters || {},
  }), [searchTerm, fromDate, toDate, sortConfig, columnFilters]);

  const isAllPackagesSelected = useMemo(() => {
    if (selectedPackageIds.size === 0 || totalCount <= 0) return false;
    if (
      selectAllScope &&
      selectAllScope.key === selectionScopeKey &&
      selectAllScope.ids.length > 0 &&
      selectAllScope.ids.every((id) => selectedPackageIds.has(id))
    ) {
      return true;
    }
    if (
      dateFilteredPackages.length > 0 &&
      dateFilteredPackages.length === totalCount &&
      totalCount <= MAX_BULK_SELECTION
    ) {
      return dateFilteredPackages.every((p) => selectedPackageIds.has(p.id));
    }
    return false;
  }, [selectedPackageIds, totalCount, selectAllScope, selectionScopeKey, dateFilteredPackages]);
  const isSomePackagesSelected = !isAllPackagesSelected && selectedPackageIds.size > 0;

  // Toggle selection for authorized packages within active filters and sort order (max 100)
  const handleToggleSelectAll = useCallback(async () => {
    if (selectAllLoading || loading) return;
    if (isAllPackagesSelected) {
      setSelectedPackageIds(new Set());
      setSelectedPackageMeta({});
      setSelectAllScope(null);
      return;
    }

    // All matching records are already loaded on the current page: select immediately without an API round-trip
    if (
      dateFilteredPackages.length > 0 &&
      dateFilteredPackages.length === totalCount &&
      totalCount <= MAX_BULK_SELECTION
    ) {
      const allIds = new Set();
      const meta = {};
      for (const p of dateFilteredPackages) {
        allIds.add(p.id);
        meta[p.id] = Number(p.total_fields) || 0;
      }
      setSelectedPackageIds(allIds);
      setSelectedPackageMeta(meta);
      setSelectAllScope({ key: selectionScopeKey, ids: Array.from(allIds) });
      return;
    }

    setSelectAllLoading(true);
    try {
      const { fromIso, toIso } = getUtcDateBounds(fromDate, toDate);
      const response = await loanService.getAllPackageIds({
        search: searchTerm,
        from_date: fromIso,
        to_date: toIso,
        sort_by: sortConfig?.key || 'uploaded_at',
        sort_dir: sortConfig?.direction || 'desc',
        filters: columnFilters,
      });
      if (response.status === 'success' && Array.isArray(response.packages)) {
        const packagesToSelect = response.packages.slice(0, MAX_BULK_SELECTION);
        const allIds = new Set();
        const meta = {};
        for (const p of packagesToSelect) {
          allIds.add(p.id);
          meta[p.id] = Number(p.total_fields) || 0;
        }
        setSelectedPackageIds(allIds);
        setSelectedPackageMeta(meta);
        setSelectAllScope(
          allIds.size > 0
            ? { key: selectionScopeKey, ids: Array.from(allIds) }
            : null
        );
        if (response.packages.length > MAX_BULK_SELECTION) {
          notify.warning(`Maximum ${MAX_BULK_SELECTION} records can be selected at a time. Selected the first ${MAX_BULK_SELECTION} records.`);
        }
      } else {
        notify.error('Failed to select all packages.');
      }
    } catch (err) {
      console.error('Failed to fetch all package IDs:', err);
      notify.error(err.message || 'Failed to select all packages.');
    } finally {
      setSelectAllLoading(false);
    }
  }, [
    selectAllLoading,
    loading,
    isAllPackagesSelected,
    dateFilteredPackages,
    totalCount,
    fromDate,
    toDate,
    searchTerm,
    sortConfig,
    columnFilters,
    getUtcDateBounds,
    selectionScopeKey,
  ]);

  const handleToggleSelectRow = useCallback((pkgId, totalFields = 0) => {
    if (!selectedPackageIds.has(pkgId) && selectedPackageIds.size >= MAX_BULK_SELECTION) {
      notify.warning(`Maximum ${MAX_BULK_SELECTION} records can be selected at a time.`);
      return;
    }
    setSelectedPackageIds(prev => {
      const next = new Set(prev);
      if (next.has(pkgId)) {
        next.delete(pkgId);
      } else {
        if (next.size >= MAX_BULK_SELECTION) return prev;
        next.add(pkgId);
      }
      return next;
    });
    setSelectedPackageMeta(prev => {
      if (prev[pkgId] !== undefined) return prev;
      return { ...prev, [pkgId]: Number(totalFields) || 0 };
    });
  }, [selectedPackageIds]);

  // Perform bulk download via high-speed server-side streaming Excel export with inline percentage loader
  const handleBulkDownload = useCallback(async () => {
    if (selectedCount <= 1) {
      notify.warning('Please select more than one package for bulk download.');
      return;
    }

    if (selectedCount > MAX_BULK_SELECTION) {
      notify.warning(`Maximum ${MAX_BULK_SELECTION} records can be selected at a time.`);
      return;
    }

    const EXCEL_MAX_ROWS = 1048576;
    const EXCEL_MAX_DATA_ROWS = EXCEL_MAX_ROWS - 1; // 1 header row + 1,048,575 data rows
    const APPROX_ROWS_PER_PACKAGE = 600;
    const maxPackagesApprox = Math.floor(EXCEL_MAX_DATA_ROWS / APPROX_ROWS_PER_PACKAGE);
    const approxRowsByCount = selectedCount * APPROX_ROWS_PER_PACKAGE;
    const effectiveRows = Math.max(selectedTotalRows, approxRowsByCount);

    if (effectiveRows > EXCEL_MAX_DATA_ROWS) {
      const rowDetails = selectedTotalRows > 0
        ? `${selectedTotalRows.toLocaleString()} actual rows (approx. ${approxRowsByCount.toLocaleString()} rows at ~${APPROX_ROWS_PER_PACKAGE}/package)`
        : `approx. ${approxRowsByCount.toLocaleString()} rows (~${APPROX_ROWS_PER_PACKAGE}/package)`;
      notify.warning(
        `Bulk download stopped: ${selectedCount.toLocaleString()} selected packages have ${rowDetails}, exceeding Excel's ${EXCEL_MAX_ROWS.toLocaleString()}-row limit. Please select ~${maxPackagesApprox.toLocaleString()} packages or fewer per download.`
      );
      return;
    }

    setBulkDownloadLoading(true);
    setBulkDownloadProgress(5);
    const toastId = notify.loading?.(`Generating Excel for ${selectedCount} packages (${selectedTotalRows.toLocaleString()} rows)...`);

    let currentPercent = 5;
    const progressTimer = setInterval(() => {
      if (currentPercent < 35) {
        currentPercent += 5;
        setBulkDownloadProgress(currentPercent);
      } else if (currentPercent < 70) {
        currentPercent += 3;
        setBulkDownloadProgress(currentPercent);
      } else if (currentPercent < 88) {
        currentPercent += 1;
        setBulkDownloadProgress(currentPercent);
      }
    }, 120);

    try {
      const packageIds = Array.from(selectedPackageIds);
      const blob = await loanService.exportBulkPackagesExcel(packageIds, (downloadPercent) => {
        clearInterval(progressTimer);
        const streamedPercent = Math.min(98, 88 + Math.round((downloadPercent / 100) * 10));
        setBulkDownloadProgress(streamedPercent);
      });

      clearInterval(progressTimer);
      setBulkDownloadProgress(100);

      const dateStr = new Date().toISOString().split('T')[0];
      const filename = `Bulk_Audit_Export_${selectedCount}_Packages_${dateStr}.xlsx`;

      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);

      notify.success(`Exported ${selectedTotalRows.toLocaleString()} records across ${selectedCount} packages successfully!`);
    } catch (err) {
      clearInterval(progressTimer);
      console.error('Failed to perform bulk download:', err);
      notify.error(err.message || 'Failed to download selected packages in bulk.');
    } finally {
      clearInterval(progressTimer);
      if (toastId && notify.dismiss) {
        notify.dismiss(toastId);
      }
      setBulkDownloadLoading(false);
      setBulkDownloadProgress(0);
    }
  }, [selectedPackageIds, selectedCount, selectedTotalRows]);

  // Bulk download action rendered next to Search All Columns input
  const bulkDownloadAction = useMemo(() => {
    if (selectAllLoading) {
      return (
        <div className="inline-flex items-center h-9 bg-[var(--bg-elevated)] border border-[var(--border)] rounded-lg shadow-2xs px-3 gap-2 select-none shrink-0 text-xs font-semibold text-[var(--text-secondary)]">
          <svg className="animate-spin w-3.5 h-3.5 text-[var(--primary)] shrink-0" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4}></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
          <span>Selecting packages...</span>
        </div>
      );
    }
    if (selectedCount <= 1) return null;

    return (
      <div className="relative inline-flex items-center h-9 bg-[var(--bg-elevated)] border border-[var(--border)] hover:border-[var(--border-strong)] rounded-lg shadow-2xs transition-all duration-200 animate-in fade-in zoom-in-95 pl-1.5 pr-1 gap-1.5 select-none shrink-0 overflow-hidden">
        {/* Subtle inline progress line along the bottom border */}
        {bulkDownloadLoading && (
          <div
            className="absolute bottom-0 left-0 h-0.5 bg-[var(--success)] transition-all duration-150 ease-out z-10"
            style={{ width: `${bulkDownloadProgress}%` }}
          />
        )}

        {/* Main Action Button */}
        <button
          type="button"
          onClick={handleBulkDownload}
          disabled={bulkDownloadLoading}
          className="inline-flex items-center gap-2 px-2 h-7 rounded-md text-xs font-semibold text-[var(--text-primary)] hover:text-[var(--success)] hover:bg-[var(--success-bg)] disabled:opacity-85 disabled:pointer-events-none transition-all cursor-pointer whitespace-nowrap group"
          title={`Download combined Result Sheet for ${selectedCount} packages (${selectedTotalRows.toLocaleString()} total rows)`}
        >
          {bulkDownloadLoading ? (
            <svg className="animate-spin w-3.5 h-3.5 text-[var(--success)] shrink-0" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4}></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
          ) : (
            <svg className="w-3.5 h-3.5 text-[var(--success)] group-hover:scale-110 transition-transform duration-150 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
          )}
          <span>{bulkDownloadLoading ? `Downloading` : 'Bulk Download'}</span>

          {/* Inline Data / Percent Badge */}
          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[var(--success-bg)] text-[var(--success)] border border-[var(--success)]/40 font-mono text-[11px] font-bold tracking-tight">
            {bulkDownloadLoading ? `${bulkDownloadProgress}%` : `${selectedCount} pkgs · ${selectedTotalRows.toLocaleString()} rows`}
          </span>
        </button>

        {isAnyAdmin && (
          <>
            {/* Vertical Divider */}
            <div className="h-4 w-px bg-[var(--border)]"></div>

            {/* Delete Selected Button */}
            <Tooltip text={`Delete ${selectedCount} selected package(s)`} position="top">
              <button
                type="button"
                onClick={() => setShowDeleteSelectedModal(true)}
                disabled={bulkDownloadLoading || bulkDeleteLoading}
                className="inline-flex items-center gap-1.5 px-2 h-7 rounded-md text-xs font-semibold text-[var(--error)] hover:bg-[var(--error-bg)] disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer whitespace-nowrap"
                aria-label="Delete selected packages"
              >
                {bulkDeleteLoading ? (
                  <svg className="animate-spin w-3.5 h-3.5 text-[var(--error)] shrink-0" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4}></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                ) : (
                  <svg className="w-3.5 h-3.5 text-[var(--error)] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                )}
                <span>Delete Selected</span>
              </button>
            </Tooltip>
          </>
        )}

        {/* Vertical Divider */}
        <div className="h-4 w-px bg-[var(--border)]"></div>

        {/* Clear Selection Icon Button */}
        <Tooltip text="Clear selection" position="top">
          <button
            type="button"
            onClick={() => {
              setSelectedPackageIds(new Set());
              setSelectedPackageMeta({});
              setSelectAllScope(null);
            }}
            disabled={bulkDownloadLoading}
            className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-muted)] rounded transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
            aria-label="Clear package selection"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </Tooltip>
      </div>
    );
  }, [selectedCount, selectedTotalRows, selectAllLoading, bulkDownloadLoading, bulkDownloadProgress, handleBulkDownload, bulkDeleteLoading, isAnyAdmin]);

  // Main Dashboard Saved Packages Table Columns
  const packageColumns = useMemo(() => {
    const cols = [
      {
        header: () => {
          return (
            <div className="flex items-center gap-2">
              {selectAllLoading ? (
                <span
                  className="inline-flex items-center justify-center w-4 h-4 shrink-0"
                  title="Selecting packages..."
                  aria-label="Selecting packages"
                >
                  <svg className="animate-spin w-4 h-4 text-white" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4}></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                </span>
              ) : (
                <input
                  type="checkbox"
                  ref={(el) => {
                    if (el) el.indeterminate = isSomePackagesSelected;
                  }}
                  checked={isAllPackagesSelected}
                  disabled={loading || (!isAllPackagesSelected && totalCount === 0)}
                  onChange={handleToggleSelectAll}
                  className="w-4 h-4 rounded border-[var(--border-strong)] text-[var(--primary)] focus:ring-[var(--focus-ring)]/30 cursor-pointer accent-[var(--primary)] disabled:opacity-50 disabled:cursor-not-allowed"
                  title={isAllPackagesSelected ? "Deselect all packages" : (isFiltered ? "Select all filtered packages (max 100)" : "Select all packages (max 100)")}
                />
              )}
              <span className="font-semibold text-white select-none">S.No.</span>
            </div>
          );
        },
        accessor: 'sno',
        sortable: false,
        headerClassName: 'sticky top-0 left-0 z-40 bg-[#24a1dd] border-r border-[#1b8ec5] shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)] min-w-[105px] text-white',
        cellClassName: 'sticky left-0 z-10 bg-[var(--bg-surface)] group-hover:bg-[var(--bg-muted)] dark:group-hover:bg-[var(--bg-elevated)] border-r border-[var(--border)] shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)] min-w-[105px]',
        render: (pkg, index, globalIndexOffset = 0, isExpanded = false) => (
          <div className="flex items-center gap-2">
            {selectAllLoading ? (
              <span
                className="inline-flex items-center justify-center w-4 h-4 shrink-0"
                aria-hidden="true"
              >
                <svg className="animate-spin w-3.5 h-3.5 text-[var(--primary)]" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4}></circle>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                </svg>
              </span>
            ) : (
              <input
                type="checkbox"
                checked={selectedPackageIds.has(pkg.id)}
                onChange={() => handleToggleSelectRow(pkg.id, pkg.total_fields)}
                onClick={(e) => e.stopPropagation()}
                className="w-4 h-4 rounded border-[var(--border-strong)] text-[var(--primary)] focus:ring-[var(--focus-ring)]/30 cursor-pointer accent-[var(--primary)]"
                title={`Select ${pkg.filename} (${pkg.total_fields || 0} rows)`}
              />
            )}
            <span
              className={`p-1 rounded-md text-[var(--text-disabled)] group-hover:text-[var(--primary)] transition-all duration-200 ${isExpanded ? 'rotate-90 text-[var(--primary)] bg-[var(--primary-soft)]' : ''
                }`}
              title={isExpanded ? 'Click to collapse row details' : 'Click to view row details'}
            >
              <svg className="w-3.5 h-3.5 transform transition-transform duration-200" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
              </svg>
            </span>
            <span className="font-mono text-xs font-semibold text-[var(--text-secondary)]">
              {sortConfig?.key === 'uploaded_at' && sortConfig?.direction === 'asc'
                ? globalIndexOffset + index + 1
                : Math.max(1, totalCount - (globalIndexOffset + index))}
            </span>
          </div>
        ),
      },
      {
        header: 'File Name',
        accessor: 'filename',
        sortable: true,
        headerClassName: 'whitespace-nowrap min-w-[160px]',
        render: (pkg) => (
          <Link
            to={`/dashboard/package/${encodePackageId(pkg.id)}`}
            onClick={(e) => e.stopPropagation()}
            className="font-semibold text-[var(--text-primary)] hover:text-[var(--primary)] hover:underline max-w-[140px] sm:max-w-xs truncate block cursor-pointer transition-colors"
            title={pkg.filename}
          >
            {pkg.filename}
          </Link>
        ),
      },
      {
        header: 'Loan ID',
        accessor: 'loan_id',
        sortable: true,
        headerClassName: 'whitespace-nowrap min-w-[100px]',
        render: (pkg) => (
          <span className="font-mono text-xs font-semibold text-[var(--text-primary)] whitespace-nowrap">
            {pkg.loan_id || '-'}
          </span>
        ),
      },
    ];

    if (isAdmin) {
      cols.push({
        header: 'Uploaded By',
        accessor: 'uploaded_by',
        sortable: true,
        render: (pkg) => (
          <div className="flex flex-col">
            <span className="font-semibold text-xs text-[var(--text-primary)]">
              {pkg.uploaded_by || 'System'}
            </span>
            {pkg.uploader_role && (
              <span className="text-[10px] text-[var(--text-disabled)]">
                {pkg.uploader_role}
              </span>
            )}
          </div>
        ),
      });
    }

    if (isSuperAdmin) {
      cols.push({
        header: 'Mode',
        accessor: 'ingestion_mode',
        filterOptions: MODE_FILTER_OPTIONS,
        sortable: true,
        align: 'center',
        width: '130px',
        cellClassName: 'whitespace-nowrap',
        render: (pkg) => {
          const mode = (pkg.ingestion_mode || '').toLowerCase();
          const isJunior = mode.includes('junior') || (pkg.uploader_role || '').toLowerCase().includes('junior');
          const chipStyle = isJunior
            ? 'bg-blue-50 text-blue-700 border-blue-200/60 dark:bg-[rgba(56,189,248,0.15)] dark:text-[#7DD3FC] dark:border-[rgba(56,189,248,0.3)]'
            : 'bg-teal-50 text-teal-700 border-teal-200/60 dark:bg-[rgba(45,212,191,0.15)] dark:text-[#5EEAD4] dark:border-[rgba(45,212,191,0.3)]';
          return (
            <span className={`inline-flex items-center justify-center w-[84px] py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap border ${chipStyle}`}>
              {isJunior ? 'Junior-UW' : 'Pre-UW'}
            </span>
          );
        },
      });
    }

    cols.push(
      {
        header: 'Date Uploaded',
        accessor: 'uploaded_at',
        sortable: true,
        render: (pkg) => {
          const parsed = parseUtcDate(pkg.uploaded_at);
          return (
            <span className="text-[var(--text-secondary)] text-xs">
              {parsed && !isNaN(parsed.getTime()) ? parsed.toLocaleString() : '-'}
            </span>
          );
        },
        sortValue: (pkg) => {
          const parsed = parseUtcDate(pkg.uploaded_at);
          return parsed && !isNaN(parsed.getTime()) ? parsed.getTime() : 0;
        },
      },
      {
        header: 'Total Fields',
        accessor: 'total_fields',
        filterType: 'number',
        sortable: true,
        align: 'center',
        render: (pkg) => (
          <span className="font-mono font-semibold text-[var(--text-primary)]">
            {pkg.total_fields ?? 0}
          </span>
        ),
      },
      {
        header: 'Final Valid',
        accessor: 'final_valid',
        filterType: 'number',
        sortable: true,
        align: 'center',
        render: (pkg) => (
          <span className="font-mono font-semibold text-[var(--success)]">
            {pkg.final_valid ?? 0}
          </span>
        ),
      },
      {
        header: 'Final Invalid',
        accessor: 'final_invalid',
        filterType: 'number',
        sortable: true,
        align: 'center',
        render: (pkg) => (
          <span className="font-mono font-semibold text-[var(--error)]">
            {pkg.final_invalid ?? 0}
          </span>
        ),
      },
      {
        header: 'Review Required',
        accessor: 'review_required',
        filterType: 'number',
        sortable: true,
        align: 'center',
        headerClassName: 'whitespace-nowrap min-w-[120px]',
        render: (pkg) => (
          <span className="font-mono font-semibold text-[var(--warning)]">
            {pkg.review_required ?? 0}
          </span>
        ),
      },
      {
        header: 'Yet to Take Action',
        accessor: 'yet_to_take_action',
        filterType: 'number',
        headerTooltip: 'Calculates only Invalid and Review Required',
        sortable: true,
        align: 'center',
        headerClassName: 'whitespace-nowrap min-w-[160px]',
        render: (pkg) => {
          const val = pkg.yet_to_take_action ?? 0;
          return (
            <span className={`font-mono font-semibold ${val > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-disabled)]'}`}>
              {val}
            </span>
          );
        },
      },
      {
        header: 'Corrected',
        accessor: 'action_corrected',
        filterType: 'number',
        sortable: true,
        align: 'center',
        headerClassName: 'whitespace-nowrap min-w-[100px]',
        render: (pkg) => {
          const val = pkg.action_corrected ?? 0;
          return (
            <span className={`font-mono font-semibold ${val > 0 ? 'text-[var(--success)]' : 'text-[var(--text-disabled)]'}`}>
              {val}
            </span>
          );
        },
      },
      {
        header: 'Incorrect Status',
        accessor: 'action_incorrect_status',
        filterType: 'number',
        sortable: true,
        align: 'center',
        headerClassName: 'whitespace-nowrap min-w-[125px]',
        render: (pkg) => {
          const val = pkg.action_incorrect_status ?? 0;
          return (
            <span className={`font-mono font-semibold ${val > 0 ? 'text-[var(--error)]' : 'text-[var(--text-disabled)]'}`}>
              {val}
            </span>
          );
        },
      },
      {
        header: 'Not Applicable',
        accessor: 'action_not_applicable',
        filterType: 'number',
        sortable: true,
        align: 'center',
        headerClassName: 'whitespace-nowrap min-w-[120px]',
        render: (pkg) => {
          const val = pkg.action_not_applicable ?? 0;
          return (
            <span className={`font-mono font-semibold ${val > 0 ? 'text-[var(--text-primary)]' : 'text-[var(--text-disabled)]'}`}>
              {val}
            </span>
          );
        },
      },
      {
        header: 'Need Review',
        accessor: 'action_need_review',
        filterType: 'number',
        sortable: true,
        align: 'center',
        headerClassName: 'whitespace-nowrap min-w-[110px]',
        render: (pkg) => {
          const val = pkg.action_need_review ?? 0;
          return (
            <span className={`font-mono font-semibold ${val > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-disabled)]'}`}>
              {val}
            </span>
          );
        },
      },
      {
        header: 'Review Completed',
        accessor: 'action_review_completed',
        filterType: 'number',
        sortable: true,
        align: 'center',
        headerClassName: 'whitespace-nowrap min-w-[140px]',
        render: (pkg) => {
          const val = pkg.action_review_completed ?? 0;
          return (
            <span className={`font-mono font-semibold ${val > 0 ? 'text-[#2DD4BF]' : 'text-[var(--text-disabled)]'}`}>
              {val}
            </span>
          );
        },
      },
      {
        header: 'Out of Scope',
        accessor: 'action_out_of_scope',
        filterType: 'number',
        sortable: true,
        align: 'center',
        headerClassName: 'whitespace-nowrap min-w-[110px]',
        render: (pkg) => {
          const val = pkg.action_out_of_scope ?? 0;
          return (
            <span className={`font-mono font-semibold ${val > 0 ? 'text-[#C084FC]' : 'text-[var(--text-disabled)]'}`}>
              {val}
            </span>
          );
        },
      },
      {
        header: 'Others',
        accessor: 'action_others',
        filterType: 'number',
        sortable: true,
        align: 'center',
        headerClassName: 'whitespace-nowrap min-w-[90px]',
        render: (pkg) => {
          const val = pkg.action_others ?? 0;
          return (
            <span className={`font-mono font-semibold ${val > 0 ? 'text-[#60A5FA]' : 'text-[var(--text-disabled)]'}`}>
              {val}
            </span>
          );
        },
      },
      {
        header: 'Action',
        accessor: 'actions',
        align: 'right',
        sortable: false,
        headerClassName: 'sticky top-0 right-0 z-40 bg-[#24a1dd] border-l border-[#1b8ec5] shadow-[-2px_0_5px_-2px_rgba(0,0,0,0.06)] text-white whitespace-nowrap min-w-[110px]',
        cellClassName: 'sticky right-0 z-10 bg-[var(--bg-surface)] group-hover:bg-[var(--bg-muted)] dark:group-hover:bg-[var(--bg-elevated)] border-l border-[var(--border)] shadow-[-2px_0_5px_-2px_rgba(0,0,0,0.06)] whitespace-nowrap min-w-[110px]',
        render: (pkg) => (
          <div className="flex justify-end gap-1.5 whitespace-nowrap">
            <Tooltip text="Audit Details" position="top">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(`/dashboard/package/${encodePackageId(pkg.id)}`);
                }}
                className="inline-flex items-center justify-center p-2 border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--primary-soft)] text-[var(--primary)] rounded-xl text-xs shadow-2xs hover:shadow-xs transition-all cursor-pointer"
                aria-label="Audit Details"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                </svg>
              </button>
            </Tooltip>
            <Tooltip text={`Export ${pkg.filename} to Excel`} position="top">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleExportRowPackage(pkg);
                }}
                disabled={rowExportLoadingId === pkg.id}
                className="inline-flex items-center justify-center p-2 border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--success-bg)] disabled:opacity-50 text-[var(--success)] rounded-xl text-xs shadow-2xs hover:shadow-xs transition-all cursor-pointer"
                aria-label="Export to Excel"
              >
                {rowExportLoadingId === pkg.id ? (
                  <svg className="animate-spin w-3.5 h-3.5 text-[var(--success)]" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4}></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                ) : (
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                )}
              </button>
            </Tooltip>
            {isAdmin && (
              <Tooltip text={`Delete ${pkg.filename}`} position="top">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeletePackage(pkg.id, pkg.filename);
                  }}
                  className="inline-flex items-center justify-center p-2 border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--error-bg)] text-[var(--error)] rounded-xl text-xs shadow-2xs hover:shadow-xs transition-all cursor-pointer"
                  aria-label="Delete Package"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>
              </Tooltip>
            )}
          </div>
        ),
      }
    );

    return cols;
  }, [
    isAdmin,
    isSuperAdmin,
    rowExportLoadingId,
    handleExportRowPackage,
    handleDeletePackage,
    selectedPackageIds,
    isAllPackagesSelected,
    isSomePackagesSelected,
    isFiltered,
    loading,
    totalCount,
    sortConfig,
    selectAllLoading,
    handleToggleSelectAll,
    handleToggleSelectRow
  ]);

  const packageHeaderActions = useCallback(() => {
    const isFiltered = Boolean(fromDate || toDate || searchTerm || Object.keys(columnFilters || {}).length > 0);
    const count = totalCount;

    return (
      <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap">
        {/* Date Range Picker Container */}
        <div className="inline-flex items-center bg-[var(--bg-elevated)] border border-[var(--border)] dark:border-[#334155] hover:border-[var(--border-strong)] rounded-lg shadow-2xs h-9 px-2 gap-1 sm:gap-1.5 transition-all shrink-0 max-w-full overflow-x-auto">
          <svg className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
          <div className="flex items-center text-xs text-[var(--text-primary)]">
            <DatePicker
              id="dashboard-from-date"
              value={fromDate}
              onChange={handleFromDateChange}
              max={toDate || undefined}
              placeholder="DD/MM/YYYY"
              title="From Date"
              ariaLabel="From Date"
              compact
            />
            <span className="text-[var(--text-disabled)] mx-0.5 sm:mx-1 select-none font-medium">→</span>
            <DatePicker
              id="dashboard-to-date"
              value={toDate}
              onChange={handleToDateChange}
              min={fromDate || undefined}
              placeholder="DD/MM/YYYY"
              title="To Date"
              ariaLabel="To Date"
              compact
            />
          </div>

          <div className="h-4 w-px bg-[var(--border)] dark:bg-[#334155] mx-0.5"></div>

          {/* Quick Presets Dropdown */}
          <select
            value={selectedPreset}
            onChange={(e) => handlePresetSelect(e.target.value)}
            className="bg-transparent border-0 py-0 pl-1 pr-5 text-xs font-medium text-[var(--text-primary)] focus:outline-none rounded cursor-pointer"
            aria-label="Date range quick presets"
          >
            <option value="" className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">All</option>
            {selectedPreset === 'custom' && <option value="custom" disabled hidden className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">Custom</option>}
            <option value="today" className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">Today</option>
            <option value="yesterday" className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">Yesterday</option>
            <option value="last7" className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">Last 7 Days</option>
            <option value="last30" className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">Last 30 Days</option>
            <option value="thisMonth" className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">This Month</option>
          </select>

          {/* Clear Filter Button */}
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

        {/* Action Utilities Group */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Export Button */}
          <Tooltip text={isFiltered ? `Export ${count} filtered package(s) to Excel` : 'Export all packages to excel'} position="bottom">
            <button
              type="button"
              onClick={handleExportPackages}
              disabled={loading || exportLoading || count === 0}
              className="h-9 px-2.5 inline-flex items-center justify-center gap-1.5 border border-[var(--border)] dark:border-[#334155] bg-[var(--bg-surface)] hover:bg-[var(--success-bg)] hover:border-[var(--success)]/40 text-[var(--success)] disabled:opacity-50 disabled:cursor-not-allowed font-medium rounded-lg text-xs transition-all shadow-2xs hover:shadow-xs cursor-pointer select-none whitespace-nowrap"
              aria-label="Export to Excel"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              {isFiltered && (
                <span className="px-1.5 py-0.2 rounded bg-[var(--success-bg)] text-[var(--success)] border border-[var(--success)]/40 font-mono text-[10px] font-bold">
                  {count}
                </span>
              )}
            </button>
          </Tooltip>

          {isAnyAdmin && (
            <Tooltip text="Delete All Packages" position="bottom">
              <button
                type="button"
                onClick={() => setShowDeleteAllModal(true)}
                disabled={loading || packages.length === 0}
                className="h-9 px-2.5 inline-flex items-center justify-center gap-1.5 border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--error-bg)] hover:border-[var(--error)]/40 text-[var(--error)] dark:bg-[rgba(239,68,68,0.12)] dark:text-[#F87171] dark:border-[rgba(239,68,68,0.3)] dark:hover:bg-[rgba(239,68,68,0.2)] dark:hover:border-[rgba(239,68,68,0.45)] disabled:opacity-50 disabled:cursor-not-allowed font-medium rounded-lg text-xs transition-all shadow-2xs hover:shadow-xs cursor-pointer select-none whitespace-nowrap"
                aria-label="Delete All Packages"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
                <span>Delete All</span>
              </button>
            </Tooltip>
          )}

          <Tooltip text="Refresh Packages" position="bottom">
            <button
              type="button"
              onClick={fetchPackages}
              disabled={loading}
              className="w-9 h-9 inline-flex items-center justify-center border border-[var(--border)] dark:border-[#334155] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] disabled:opacity-50 text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-medium rounded-lg transition-all shadow-2xs hover:shadow-xs cursor-pointer select-none"
              aria-label="Refresh Packages"
            >
              <svg className={`w-3.5 h-3.5 text-current ${loading ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
              </svg>
            </button>
          </Tooltip>
        </div>
      </div>
    );
  }, [
    totalCount,
    fromDate,
    toDate,
    selectedPreset,
    searchTerm,
    columnFilters,
    packages,
    isAdmin,
    loading,
    exportLoading,
    handleFromDateChange,
    handleToDateChange,
    handleClearDateFilter,
    handlePresetSelect,
    handleExportPackages,
    handleDeleteAll,
    fetchPackages
  ]);

  return (
    <div className="h-[100dvh] flex flex-col bg-[var(--bg-app)] text-[var(--text-primary)] overflow-hidden pt-[60px] transition-colors duration-200">
      <main className="flex-1 flex flex-col min-h-0 max-w-7xl 2xl:max-w-[1920px] mx-auto w-full px-3 sm:px-6 lg:px-8 py-3.5 sm:py-6">
        {/* Dashboard Main Area / Saved Packages DataTable */}
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="mb-3 sm:mb-4 flex-shrink-0 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <h1 className="text-lg sm:text-xl font-bold text-[var(--text-primary)] tracking-tight">
                {user?.username ? `Dashboard for ${user.username}` : 'Dashboard'}
              </h1>
              {(fromDate || toDate) && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/30">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--primary)]"></span>
                  Date Filter Active
                </span>
              )}
            </div>
          </div>

          <DataTable
            persistKey="dashboard_packages"
            data={dateFilteredPackages}
            columns={packageColumns}
            loading={loading}
            error={error}
            searchable={true}
            searchActions={bulkDownloadAction}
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
            emptyMessage={
              (fromDate || toDate) ? (
                <div className="flex flex-col items-center justify-center gap-2 py-4">
                  <span className="text-[var(--text-secondary)] font-medium">
                    No packages found for the selected date range ({fromDate || 'Start'} to {toDate || 'End'}).
                  </span>
                  <button
                    type="button"
                    onClick={handleClearDateFilter}
                    className="px-3 py-1.5 bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                  >
                    Clear Date Filter
                  </button>
                </div>
              ) : (
                'No Results Found'
              )
            }
            renderExpandedRow={(pkg, _, collapse, containerWidth) => (
              <PackageDetailedRowView
                pkg={pkg}
                onCollapse={collapse}
                containerWidth={containerWidth}
              />
            )}
            expandedRowKeys={expandedRowKeys}
            onToggleExpand={handleToggleExpand}
            expandOnRowClick={true}
            rowKey={(pkg) => pkg.id}
            onClearFilters={handleClearDateFilter}
            customHeader={packageHeaderActions}
            className="flex flex-col min-h-0"
          />
        </div>
      </main>

      {/* Delete All Confirmation Modal */}
      {showDeleteAllModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-[var(--bg-surface)] text-[var(--text-primary)] rounded-2xl shadow-2xl max-w-md w-full p-6 border border-[var(--border)] flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-[var(--error-bg)] text-[var(--error)] flex items-center justify-center shrink-0">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
              <div>
                <h3 className="text-lg font-semibold text-[var(--text-primary)]">Delete All Loan Packages</h3>
                <p className="text-xs text-[var(--text-secondary)]">This action cannot be undone.</p>
              </div>
            </div>
            <p className="text-sm text-[var(--text-secondary)]">
              Are you sure you want to delete all saved loan packages? All validation results, audited records, and package files will be permanently removed.
            </p>
            <div className="flex items-center justify-end gap-3 mt-2">
              <button
                type="button"
                onClick={() => setShowDeleteAllModal(false)}
                disabled={deleteAllLoading}
                className="px-4 py-2 text-sm font-medium text-[var(--text-primary)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-muted)] border border-[var(--border-strong)] rounded-xl transition-colors cursor-pointer select-none"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteAll}
                disabled={deleteAllLoading}
                className="px-4 py-2 text-sm font-medium text-white bg-[var(--error)] hover:opacity-90 disabled:opacity-50 rounded-xl transition-colors inline-flex items-center gap-2 shadow-xs cursor-pointer select-none"
              >
                {deleteAllLoading && (
                  <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4}></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                )}
                {deleteAllLoading ? 'Deleting...' : 'Confirm Delete All'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Selected Packages Confirmation Modal */}
      {showDeleteSelectedModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-[var(--bg-surface)] text-[var(--text-primary)] rounded-2xl shadow-2xl max-w-md w-full p-6 border border-[var(--border)] flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-[var(--error-bg)] text-[var(--error)] flex items-center justify-center shrink-0">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
              <div>
                <h3 className="text-lg font-semibold text-[var(--text-primary)]">Delete Selected Packages</h3>
                <p className="text-xs text-[var(--text-secondary)]">This action cannot be undone.</p>
              </div>
            </div>
            <p className="text-sm text-[var(--text-secondary)]">
              Are you sure you want to delete <span className="font-semibold text-[var(--text-primary)]">{selectedPackageIds.size}</span> selected loan package(s)? All corresponding validation records will be permanently removed.
            </p>
            <div className="flex items-center justify-end gap-3 mt-2">
              <button
                type="button"
                onClick={() => setShowDeleteSelectedModal(false)}
                disabled={bulkDeleteLoading}
                className="px-4 py-2 text-sm font-medium text-[var(--text-primary)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-muted)] border border-[var(--border-strong)] rounded-xl transition-colors cursor-pointer select-none"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteSelected}
                disabled={bulkDeleteLoading}
                className="px-4 py-2 text-sm font-medium text-white bg-[var(--error)] hover:opacity-90 disabled:opacity-50 rounded-xl transition-colors inline-flex items-center gap-2 shadow-xs cursor-pointer select-none"
              >
                {bulkDeleteLoading && (
                  <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4}></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                )}
                {bulkDeleteLoading ? 'Deleting...' : `Confirm Delete (${selectedPackageIds.size})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DashboardPage;



