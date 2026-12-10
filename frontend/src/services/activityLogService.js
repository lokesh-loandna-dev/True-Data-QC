import { api } from './api';

const _buildActivityLogQuery = (params = {}) => {
  const query = new URLSearchParams();
  if (params.page !== undefined && params.page !== null) query.set('page', String(params.page));
  if (params.limit !== undefined && params.limit !== null) query.set('limit', String(params.limit));
  if (params.search) query.set('search', params.search);
  if (params.action_type && params.action_type !== 'ALL') query.set('action_type', params.action_type);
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

export const activityLogService = {
  getActivityLogs: async (params = {}, options = {}) => {
    const qs = _buildActivityLogQuery(params);
    return api.get(qs ? `/api/activity-logs/?${qs}` : '/api/activity-logs/', options);
  },

  getFilterOptions: async (params = {}, options = {}) => {
    const query = new URLSearchParams();
    if (params.column) query.set('column', params.column);
    if (params.search) query.set('search', params.search);
    if (params.global_search) query.set('global_search', params.global_search);
    if (params.action_type && params.action_type !== 'ALL') query.set('action_type', params.action_type);
    if (params.from_date) query.set('from_date', params.from_date);
    if (params.to_date) query.set('to_date', params.to_date);
    if (params.filters && Object.keys(params.filters).length > 0) {
      query.set('filters', JSON.stringify(params.filters));
    }
    if (params.limit) query.set('limit', String(params.limit));
    return api.get(`/api/activity-logs/filter-options?${query.toString()}`, options);
  },
};
