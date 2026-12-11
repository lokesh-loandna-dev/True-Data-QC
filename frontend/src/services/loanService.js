import { api } from './api';

const _buildPackagesQuery = (params = {}) => {
  const query = new URLSearchParams();
  if (params.page !== undefined && params.page !== null) query.set('page', String(params.page));
  if (params.limit !== undefined && params.limit !== null) query.set('limit', String(params.limit));
  if (params.search) query.set('search', params.search);
  if (params.from_date) query.set('from_date', params.from_date);
  if (params.to_date) query.set('to_date', params.to_date);
  if (params.sort_by) query.set('sort_by', params.sort_by);
  if (params.sort_dir) query.set('sort_dir', params.sort_dir);
  if (params.filters && Object.keys(params.filters).length > 0) {
    query.set('filters', JSON.stringify(params.filters));
  }
  if (params.include_filter_options) {
    query.set('include_filter_options', 'true');
  }
  return query.toString();
};

export const loanService = {
  validateFile: async (file, mode = null, options = {}) => {
    const formData = new FormData();
    formData.append('file', file);
    if (mode) {
      formData.append('mode', mode);
    }
    return api.upload('/api/loans/validate', formData, options);
  },

  fetchAndValidateLoan: async (loanId, sellerName, mode = null, options = {}) => {
    return api.post('/api/loans/fetch-and-validate', {
      loan_id: loanId,
      seller_name: sellerName,
      mode: mode,
    }, options);
  },

  savePackage: async (filename, summary, records, loanId = null, ingestionMode = null, options = {}) => {
    return api.post('/api/loans/save', {
      filename,
      summary,
      records,
      loan_id: loanId,
      ingestion_mode: ingestionMode,
    }, options);
  },

  updatePackageRecords: async (packageId, records, options = {}) => {
    return api.put(`/api/loans/${packageId}/records`, { records }, options);
  },

  getPackages: async (params = {}, options = {}) => {
    const qs = _buildPackagesQuery(params);
    return api.get(qs ? `/api/loans/?${qs}` : '/api/loans/', options);
  },

  getFilterOptions: async (params = {}, options = {}) => {
    const query = new URLSearchParams();
    if (params.column) query.set('column', params.column);
    if (params.search) query.set('search', params.search);
    if (params.global_search) query.set('global_search', params.global_search);
    if (params.from_date) query.set('from_date', params.from_date);
    if (params.to_date) query.set('to_date', params.to_date);
    if (params.filters && Object.keys(params.filters).length > 0) {
      query.set('filters', JSON.stringify(params.filters));
    }
    if (params.limit) query.set('limit', String(params.limit));
    return api.get(`/api/loans/filter-options?${query.toString()}`, options);
  },

  getAllPackageIds: async (params = {}) => {
    const qs = _buildPackagesQuery(params);
    return api.get(qs ? `/api/loans/all-ids?${qs}` : '/api/loans/all-ids');
  },

  exportPackagesExcel: async (params = {}, onProgress = null) => {
    const qs = _buildPackagesQuery(params);
    return api.downloadBlob(
      qs ? `/api/loans/export-packages?${qs}` : '/api/loans/export-packages',
      { method: 'GET' },
      onProgress
    );
  },

  getPackageDetails: async (packageId) => {
    return api.get(`/api/loans/${packageId}`);
  },

  deletePackage: async (packageId) => {
    return api.delete(`/api/loans/${packageId}`);
  },

  clearAllPackages: async () => {
    return api.delete('/api/loans/clear-all');
  },

  bulkDeletePackages: async (packageIds) => {
    return api.post('/api/loans/bulk-delete', { package_ids: packageIds });
  },

  exportBulkPackagesExcel: async (packageIds, onProgress = null) => {
    return api.downloadBlob(
      '/api/loans/bulk-export',
      {
        method: 'POST',
        body: { package_ids: packageIds }
      },
      onProgress
    );
  },
};
