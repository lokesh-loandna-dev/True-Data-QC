/**
 * Centralized lazy route loaders so both React.lazy() and hover/idle prefetching
 * share the exact same dynamic import promises.
 */
export const routeLoaders = {
  '/login': () => import('../pages/LoginPage'),
  '/register': () => import('../pages/RegisterPage'),
  '/forgot-password': () => import('../pages/ForgotPasswordPage'),
  '/dashboard': () => import('../pages/DashboardPage'),
  '/dashboard/package': () => import('../pages/PackageAuditPage'),
  '/users': () => import('../pages/UserManagementPage'),
  '/data-dictionary': () => import('../pages/DataDictionaryPage'),
  '/activity-log': () => import('../pages/ActivityLogPage'),
  '/upload': () => import('../pages/UploadPage'),
  '/prohance': () => import('../pages/ProhancePage'),
};

const prefetchedPaths = new Set();

/**
 * Prefetches the JS chunk for a given route path at most once.
 */
export const prefetchRoute = (path) => {
  if (!path || prefetchedPaths.has(path)) return;
  const loader = routeLoaders[path];
  if (!loader) return;
  prefetchedPaths.add(path);
  loader().catch(() => {
    // Allow retry if network transiently failed
    prefetchedPaths.delete(path);
  });
};
