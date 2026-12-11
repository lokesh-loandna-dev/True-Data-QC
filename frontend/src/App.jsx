import { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import ProtectedRoute from './components/ProtectedRoute';
import { PageSkeleton, PageContentSkeleton } from './components/SkeletonLoader';
import SessionTimeoutHandler from './components/SessionTimeoutHandler';
import Header from './layout/Header';
import { routeLoaders } from './routes/routeLoaders';

// Lazy imports for all page routes so initial bundle stays minimal
const LoginPage = lazy(routeLoaders['/login']);
const RegisterPage = lazy(routeLoaders['/register']);
const ForgotPasswordPage = lazy(routeLoaders['/forgot-password']);
const DashboardPage = lazy(routeLoaders['/dashboard']);
const PackageAuditPage = lazy(routeLoaders['/dashboard/package']);
const UserManagementPage = lazy(routeLoaders['/users']);
const DataDictionaryPage = lazy(routeLoaders['/data-dictionary']);
const UploadPage = lazy(routeLoaders['/upload']);
const ProhancePage = lazy(routeLoaders['/prohance']);

/**
 * Persistent authenticated shell so Header stays mounted across tab switches
 * and only the page content suspends during lazy chunk loading.
 */
const AuthenticatedLayout = () => (
  <ProtectedRoute>
    <Header />
    <Suspense fallback={<PageContentSkeleton />}>
      <Outlet />
    </Suspense>
  </ProtectedRoute>
);

const TOAST_OPTIONS = {
  duration: 4000,
  style: {
    fontFamily: 'inherit',
    backgroundColor: 'var(--bg-surface)',
    color: 'var(--text-primary)',
    border: '1px solid var(--border)',
    borderRadius: '12px',
    boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.2), 0 4px 6px -2px rgba(0, 0, 0, 0.1)',
  },
};

const AppRoutes = () => {
  return (
    <>
      <Toaster
        position="bottom-right"
        reverseOrder={false}
        gutter={8}
        toastOptions={TOAST_OPTIONS}
      />
      <Router>
        <SessionTimeoutHandler />
        <Suspense fallback={<PageSkeleton />}>
          <Routes>
            {/* Public authentication routes */}
            <Route path="/" element={<LoginPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />

            {/* Protected routes with persistent Header layout */}
            <Route element={<AuthenticatedLayout />}>
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/dashboard/package/:encryptedId" element={<PackageAuditPage />} />
              <Route path="/users" element={<UserManagementPage />} />
              <Route path="/data-dictionary" element={<DataDictionaryPage />} />
              <Route path="/upload" element={<UploadPage />} />
              <Route path="/prohance" element={<ProhancePage />} />
            </Route>

            {/* Catch all route - redirects to home page */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </Router>
    </>
  );
};

const App = () => {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </ThemeProvider>
  );
};

export default App;
