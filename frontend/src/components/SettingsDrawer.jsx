import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../context/ThemeContext';
import { showSuccess, showError } from '../utils/toast';

const formatRole = (role) => {
  if (!role || role === '--selected--') return 'User';
  const lower = role.toLowerCase();
  if (lower === 'super admin' || lower === 'super_admin' || lower === 'admin') return 'Super Admin';
  if (lower.includes('admin') && lower.includes('pre')) return 'Admin (Pre-UW)';
  if (lower.includes('admin') && lower.includes('junior')) return 'Admin (Junior-UW)';
  if (lower.includes('pre')) return 'Pre Underwriter';
  if (lower.includes('junior')) return 'Junior Underwriter';
  return role;
};

const MiniWireframe = ({ dark }) => {
  const bg = dark ? '#0B1120' : '#F8FAFC';
  const surface = dark ? '#111827' : '#FFFFFF';
  const elevated = dark ? '#1E293B' : '#F9FAFB';
  const border = dark ? '#2D3748' : '#E0E0E0';
  const muted = dark ? '#475569' : '#CBD5E1';
  const accent = dark ? '#38BDF8' : '#24A1DD';

  return (
    <div
      className="w-full h-full flex flex-col overflow-hidden rounded-[5px]"
      style={{ backgroundColor: bg, border: `1px solid ${border}` }}
    >
      {/* Top Header Bar */}
      <div
        className="h-3 w-full flex items-center justify-between px-1.5 shrink-0"
        style={{ backgroundColor: surface, borderBottom: `1px solid ${border}` }}
      >
        <div className="flex items-center gap-1">
          <div className="h-1 w-3 rounded-xs" style={{ backgroundColor: accent }} />
          <div className="h-1 w-2.5 rounded-xs" style={{ backgroundColor: muted }} />
          <div className="h-1 w-2.5 rounded-xs" style={{ backgroundColor: muted }} />
        </div>
        <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: accent }} />
      </div>

      {/* Dashboard Content: Title + Toolbar + Table */}
      <div className="flex-1 flex flex-col p-1.5 gap-1">
        <div className="flex items-center justify-between">
          <div className="h-1.5 w-6 rounded-xs" style={{ backgroundColor: muted }} />
          <div className="h-1.5 w-4 rounded-xs" style={{ backgroundColor: elevated, border: `1px solid ${border}` }} />
        </div>
        <div
          className="flex-1 rounded-xs overflow-hidden flex flex-col"
          style={{ backgroundColor: surface, border: `1px solid ${border}` }}
        >
          <div className="h-2 w-full" style={{ backgroundColor: '#24A1DD' }} />
          <div className="flex-1 p-1 flex flex-col justify-around">
            <div className="h-1 w-full rounded-xs" style={{ backgroundColor: elevated }} />
            <div className="h-1 w-full rounded-xs" style={{ backgroundColor: elevated }} />
            <div className="h-1 w-4/5 rounded-xs" style={{ backgroundColor: elevated }} />
          </div>
        </div>
      </div>
    </div>
  );
};

const LiveAppPreview = ({ dark, userInitial }) => {
  const palette = dark
    ? {
        bodyBg: '#0B1120',
        surface: '#111827',
        elevated: '#1E293B',
        border: '#2D3748',
        textDark: '#F8FAFC',
        textMuted: '#94A3B8',
        primary: '#38BDF8',
        primaryHover: '#7DD3FC',
        tableHeader: '#24A1DD',
        successBg: 'rgba(74, 222, 128, 0.14)',
        successText: '#4ADE80',
        warnBg: 'rgba(251, 191, 36, 0.14)',
        warnText: '#FBBF24',
        errBg: 'rgba(248, 113, 113, 0.14)',
        errText: '#F87171',
      }
    : {
        bodyBg: '#F8FAFC',
        surface: '#FFFFFF',
        elevated: '#F9FAFB',
        border: '#E0E0E0',
        textDark: '#303030',
        textMuted: '#6B7280',
        primary: '#24A1DD',
        primaryHover: '#1D71AB',
        tableHeader: '#24A1DD',
        successBg: 'rgba(34, 197, 94, 0.12)',
        successText: '#16A34A',
        warnBg: 'rgba(250, 173, 20, 0.14)',
        warnText: '#D97706',
        errBg: 'rgba(229, 57, 53, 0.12)',
        errText: '#DC2626',
      };

  return (
    <div
      className="h-[212px] rounded-lg overflow-hidden flex flex-col text-[10px] select-none transition-colors duration-200"
      style={{
        backgroundColor: palette.bodyBg,
        border: `1px solid ${palette.border}`,
        color: palette.textDark,
      }}
    >
      {/* Top Navigation Header (matches Header.jsx) */}
      <div
        className="h-8 px-3 flex items-center justify-between shrink-0"
        style={{ backgroundColor: palette.surface, borderBottom: `1px solid ${palette.border}` }}
      >
        <div className="flex items-center gap-3 h-full">
          <div
            className="flex items-center gap-1 pr-2.5 h-5"
            style={{ borderRight: `1px solid ${palette.border}` }}
          >
            <span
              className="w-3.5 h-3.5 rounded flex items-center justify-center text-[7px] font-bold text-white"
              style={{ backgroundColor: palette.primary }}
            >
              TD
            </span>
            <span className="font-bold text-[9px] tracking-tight">loanDNA</span>
          </div>

          <div className="flex items-center gap-2.5 h-full">
            {['Dashboard', 'Ingest Data', 'Data Dictionary', 'Users'].map((tab, idx) => (
              <span
                key={tab}
                className="relative h-full flex items-center text-[9px]"
                style={{
                  color: idx === 0 ? palette.primary : palette.textMuted,
                  fontWeight: idx === 0 ? 700 : 500,
                }}
              >
                {tab}
                {idx === 0 && (
                  <span
                    className="absolute bottom-0 left-0 right-0 h-[2px] rounded-t-xs"
                    style={{ backgroundColor: palette.primary }}
                  />
                )}
              </span>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className="w-4 h-4 rounded flex items-center justify-center text-[8px]"
            style={{ border: `1px solid ${palette.border}`, color: palette.textMuted }}
          >
            {dark ? '☀' : '☾'}
          </span>
          <span
            className="w-4 h-4 rounded-full flex items-center justify-center text-[8px] font-semibold text-white"
            style={{
              background: `linear-gradient(120deg, ${palette.primary} 0.68%, ${palette.primaryHover} 99.94%)`,
            }}
          >
            {userInitial}
          </span>
        </div>
      </div>

      {/* Main Dashboard Area (matches DashboardPage.jsx) */}
      <div className="flex-1 p-3 flex flex-col gap-2 overflow-hidden">
        {/* Page Title + Search/Action Bar */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold tracking-tight">Dashboard</span>
          <div className="flex items-center gap-1.5">
            <div
              className="h-5 w-28 rounded px-2 flex items-center text-[8px]"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                color: palette.textMuted,
              }}
            >
              Search packages...
            </div>
            <div
              className="h-5 px-2 rounded flex items-center text-[8px] font-semibold"
              style={{
                backgroundColor: palette.elevated,
                border: `1px solid ${palette.border}`,
                color: palette.textMuted,
              }}
            >
              Export
            </div>
          </div>
        </div>

        {/* Saved Packages DataTable */}
        <div
          className="flex-1 rounded-md overflow-hidden flex flex-col"
          style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
        >
          <div
            className="px-2.5 py-1.5 grid grid-cols-4 text-[8px] font-semibold text-white"
            style={{ backgroundColor: palette.tableHeader }}
          >
            <span>Loan #</span>
            <span>Borrower</span>
            <span>QC Status</span>
            <span className="text-right">Action</span>
          </div>
          <div className="divide-y flex-1" style={{ borderColor: palette.border }}>
            {[
              { id: 'LN-84920', name: 'A. Carter', status: 'Final Valid', bg: palette.successBg, fg: palette.successText },
              { id: 'LN-84921', name: 'M. Rivera', status: 'Review Req.', bg: palette.warnBg, fg: palette.warnText },
              { id: 'LN-84922', name: 'D. Chen', status: 'Invalid', bg: palette.errBg, fg: palette.errText },
            ].map((row) => (
              <div
                key={row.id}
                className="px-2.5 py-1.5 grid grid-cols-4 items-center text-[8.5px]"
                style={{ borderColor: palette.border }}
              >
                <span className="font-semibold" style={{ color: palette.primary }}>
                  {row.id}
                </span>
                <span className="truncate" style={{ color: palette.textMuted }}>
                  {row.name}
                </span>
                <span>
                  <span
                    className="inline-block px-1.5 py-0.5 rounded-full text-[7.5px] font-semibold"
                    style={{ backgroundColor: row.bg, color: row.fg }}
                  >
                    {row.status}
                  </span>
                </span>
                <span className="text-right font-medium" style={{ color: palette.primary }}>
                  View
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

const SettingsDrawerContent = ({ onClose, initialTab = 'profile' }) => {
  const { user, updateProfile } = useAuth();
  const { themeMode, systemTheme, setTheme } = useTheme();

  const [activeTab, setActiveTab] = useState(initialTab);
  const [isMaximized, setIsMaximized] = useState(false);
  const [pendingUsername, setPendingUsername] = useState(user?.username || '');
  const [pendingMode, setPendingMode] = useState(themeMode || 'light');
  const [saving, setSaving] = useState(false);
  const [usernameError, setUsernameError] = useState('');

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const trimmedUsername = pendingUsername.trim();
  const hasUsernameChange = trimmedUsername !== (user?.username || '');
  const hasThemeChange = pendingMode !== themeMode;
  const hasChanges = hasUsernameChange || hasThemeChange;

  const previewIsDark = useMemo(() => {
    if (pendingMode === 'system') return systemTheme === 'dark';
    return pendingMode === 'dark';
  }, [pendingMode, systemTheme]);

  const previewLabel = useMemo(() => {
    if (pendingMode === 'system') {
      return `True Data QC · System (${systemTheme === 'dark' ? 'Dark' : 'Light'})`;
    }
    return `True Data QC · ${pendingMode === 'dark' ? 'Dark' : 'Light'}`;
  }, [pendingMode, systemTheme]);

  const handleDiscard = () => {
    setPendingUsername(user?.username || '');
    setPendingMode(themeMode || 'light');
    setUsernameError('');
    onClose();
  };

  const handleSave = async () => {
    if (hasUsernameChange) {
      if (trimmedUsername.length < 3) {
        setActiveTab('profile');
        setUsernameError('Username must be at least 3 characters.');
        return;
      }
      if (trimmedUsername.length > 100) {
        setActiveTab('profile');
        setUsernameError('Username must be at most 100 characters.');
        return;
      }
    }

    setSaving(true);
    setUsernameError('');
    try {
      if (hasUsernameChange) {
        await updateProfile(trimmedUsername);
      }
      if (hasThemeChange) {
        setTheme(pendingMode);
      }
      showSuccess('Settings saved successfully');
      onClose();
    } catch (err) {
      const msg = err?.message || 'Failed to save settings';
      setUsernameError(msg);
      showError(msg);
    } finally {
      setSaving(false);
    }
  };

  const userInitial = (pendingUsername.trim() || user?.username || 'U').charAt(0).toUpperCase();

  const navItems = [
    {
      id: 'profile',
      label: 'Profile',
      icon: (
        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
        </svg>
      ),
    },
    {
      id: 'appearance',
      label: 'Appearance',
      icon: (
        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
        </svg>
      ),
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end font-creato" role="dialog" aria-modal="true" aria-label="Settings">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-[1px] animate-backdropFadeIn"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Right-docked Drawer */}
      <aside
        className={`relative h-full bg-[var(--bg-surface)] border-l border-[var(--border)] shadow-2xl flex flex-col z-10 animate-slideDrawerIn transition-[max-width] duration-200 w-full ${
          isMaximized ? 'max-w-[96vw]' : 'max-w-[720px]'
        }`}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[var(--border)] bg-[var(--bg-surface)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="p-1 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Settings</h2>
          </div>

          <button
            type="button"
            onClick={() => setIsMaximized((prev) => !prev)}
            aria-label={isMaximized ? 'Restore drawer size' : 'Maximize drawer'}
            title={isMaximized ? 'Restore size' : 'Maximize'}
            className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          >
            {isMaximized ? (
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7" />
              </svg>
            ) : (
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
              </svg>
            )}
          </button>
        </div>

        {/* Body: Two-Pane Layout */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Left Navigation Sidebar */}
          <nav
            aria-label="Settings sections"
            className="w-[160px] sm:w-[200px] shrink-0 border-r border-[var(--border)] bg-[var(--bg-surface)] p-2 flex flex-col gap-1 overflow-y-auto"
          >
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 px-2.5 py-2.5 rounded-lg text-left text-xs font-medium cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-[var(--primary-soft)] text-[var(--primary)] dark:text-[var(--primary)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Content Area */}
          <div className="flex-1 min-w-0 overflow-y-auto p-5 bg-[var(--bg-app)]/50">
            {activeTab === 'profile' && (
              <div>
                <div className="mb-4">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">Profile</h3>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                    Manage your account name and identity details
                  </p>
                </div>

                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 space-y-5">
                  {/* Identity Header */}
                  <div className="flex items-center gap-4 pb-4 border-b border-[var(--border)]">
                    <div
                      className="w-14 h-14 rounded-2xl border-2 border-[var(--border)] text-white flex items-center justify-center font-semibold text-2xl shadow-sm shrink-0"
                      style={{
                        background: 'linear-gradient(120deg, var(--primary) 0.68%, var(--primary-hover) 99.94%)',
                      }}
                    >
                      {userInitial}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                        {trimmedUsername || user?.username || 'User'}
                      </p>
                      <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
                        {user?.email || '—'}
                      </p>
                      <span className="inline-flex items-center mt-1.5 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/20">
                        {formatRole(user?.role)}
                      </span>
                    </div>
                  </div>

                  {/* Username Field */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="settings-username-input"
                      className="block text-xs font-semibold text-[var(--text-primary)]"
                    >
                      Username
                    </label>
                    <input
                      id="settings-username-input"
                      type="text"
                      value={pendingUsername}
                      onChange={(e) => {
                        setPendingUsername(e.target.value);
                        if (usernameError) setUsernameError('');
                      }}
                      placeholder="Enter your username"
                      maxLength={100}
                      className={`w-full px-3 py-2 text-sm rounded-lg border bg-[var(--bg-elevated)] text-[var(--text-primary)] placeholder:text-[var(--text-disabled)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]/25 transition-colors ${
                        usernameError
                          ? 'border-[var(--error)] focus:border-[var(--error)]'
                          : 'border-[var(--border)] focus:border-[var(--primary)]'
                      }`}
                    />
                    {usernameError ? (
                      <p className="text-[11px] text-[var(--error)]">{usernameError}</p>
                    ) : (
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        Minimum 3 characters. This name is displayed in your header and activity logs.
                      </p>
                    )}
                  </div>

                  {/* Read-only Email & Role */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <span className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                        Email Address
                      </span>
                      <div className="px-3 py-2 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)]/60 text-[var(--text-secondary)] truncate">
                        {user?.email || '—'}
                      </div>
                    </div>
                    <div>
                      <span className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                        Assigned Role
                      </span>
                      <div className="px-3 py-2 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)]/60 text-[var(--text-secondary)] truncate">
                        {formatRole(user?.role)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'appearance' && (
              <div>
                <div className="mb-4">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">Appearance</h3>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                    Theme and color mode preferences
                  </p>
                </div>

                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 flex flex-col gap-5">
                  {/* Live Preview */}
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-[var(--text-primary)]">Preview</p>
                        <p className="text-[10px] text-[var(--text-secondary)]">
                          How the app will look once you save.
                        </p>
                      </div>
                      <span className="rounded-full border border-[var(--border)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] whitespace-nowrap">
                        {previewLabel}
                      </span>
                    </div>
                    <LiveAppPreview dark={previewIsDark} userInitial={userInitial} />
                  </div>

                  {/* Mode Selection */}
                  <div className="flex flex-col gap-2.5">
                    <div>
                      <p className="text-xs font-semibold text-[var(--text-primary)]">Mode</p>
                      <p className="text-[10px] text-[var(--text-secondary)]">
                        System follows your device setting and switches automatically.
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5" role="radiogroup" aria-label="Theme mode">
                      {/* Light Mode */}
                      <button
                        type="button"
                        role="radio"
                        aria-checked={pendingMode === 'light'}
                        onClick={() => setPendingMode('light')}
                        className={`p-1.5 rounded-lg border flex flex-col gap-1.5 text-left transition-all cursor-pointer ${
                          pendingMode === 'light'
                            ? 'border-[var(--primary)] ring-1 ring-[var(--primary)] bg-[var(--primary-soft)]/20'
                            : 'border-[var(--border)] hover:border-[var(--primary)]'
                        }`}
                      >
                        <div className="h-14 w-full">
                          <MiniWireframe dark={false} />
                        </div>
                        <div className="flex items-center gap-1.5 px-0.5">
                          <svg className="w-3 h-3 text-[var(--text-secondary)] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
                          </svg>
                          <span className="text-[11px] font-medium text-[var(--text-primary)]">Light</span>
                        </div>
                      </button>

                      {/* Dark Mode */}
                      <button
                        type="button"
                        role="radio"
                        aria-checked={pendingMode === 'dark'}
                        onClick={() => setPendingMode('dark')}
                        className={`p-1.5 rounded-lg border flex flex-col gap-1.5 text-left transition-all cursor-pointer ${
                          pendingMode === 'dark'
                            ? 'border-[var(--primary)] ring-1 ring-[var(--primary)] bg-[var(--primary-soft)]/20'
                            : 'border-[var(--border)] hover:border-[var(--primary)]'
                        }`}
                      >
                        <div className="h-14 w-full">
                          <MiniWireframe dark={true} />
                        </div>
                        <div className="flex items-center gap-1.5 px-0.5">
                          <svg className="w-3 h-3 text-[var(--text-secondary)] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
                          </svg>
                          <span className="text-[11px] font-medium text-[var(--text-primary)]">Dark</span>
                        </div>
                      </button>

                      {/* System Mode */}
                      <button
                        type="button"
                        role="radio"
                        aria-checked={pendingMode === 'system'}
                        onClick={() => setPendingMode('system')}
                        className={`p-1.5 rounded-lg border flex flex-col gap-1.5 text-left transition-all cursor-pointer ${
                          pendingMode === 'system'
                            ? 'border-[var(--primary)] ring-1 ring-[var(--primary)] bg-[var(--primary-soft)]/20'
                            : 'border-[var(--border)] hover:border-[var(--primary)]'
                        }`}
                      >
                        <div className="h-14 w-full relative">
                          <div
                            className="absolute inset-0"
                            style={{ clipPath: 'polygon(0 0, 100% 0, 0 100%)' }}
                          >
                            <MiniWireframe dark={false} />
                          </div>
                          <div
                            className="absolute inset-0"
                            style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' }}
                          >
                            <MiniWireframe dark={true} />
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-1 px-0.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <svg className="w-3 h-3 text-[var(--text-secondary)] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                            </svg>
                            <span className="text-[11px] font-medium text-[var(--text-primary)]">System</span>
                          </div>
                          <span className="text-[9px] text-[var(--text-secondary)] shrink-0">
                            {systemTheme === 'dark' ? 'Dark now' : 'Light now'}
                          </span>
                        </div>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[var(--border)] bg-[var(--bg-surface)] flex justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={handleDiscard}
            disabled={saving}
            className="px-3.5 py-1.5 rounded-lg border border-[var(--border)] text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer disabled:opacity-50"
          >
            Discard
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || !hasChanges}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold text-white bg-[var(--primary)] hover:bg-[var(--primary-hover)] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? 'Saving...' : 'Save changes'}
          </button>
        </div>
      </aside>
    </div>
  );
};

const SettingsDrawer = ({ isOpen, onClose, initialTab = 'profile' }) => {
  if (!isOpen) return null;
  return <SettingsDrawerContent onClose={onClose} initialTab={initialTab} />;
};

export default SettingsDrawer;
