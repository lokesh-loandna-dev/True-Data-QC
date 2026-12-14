import { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../context/ThemeContext';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import logoDark from '../assets/loandna_logo_dark.png';
import logoLight from '../assets/loandna_logo_light.png';
import { prefetchRoute } from '../routes/routeLoaders';
import SettingsDrawer from '../components/SettingsDrawer';

const isAnyAdmin = (role) => {
  const lower = (role || '').trim().toLowerCase();
  return (
    lower === 'super admin' ||
    lower === 'super_admin' ||
    lower === 'admin' ||
    (lower.includes('admin') && lower.includes('pre')) ||
    (lower.includes('admin') && lower.includes('junior')) ||
    lower.includes('admin')
  );
};

const Header = () => {
  const { user, logout } = useAuth();
  const { toggleTheme, isDark } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const dropdownRef = useRef(null);
  const navRef = useRef(null);
  const tabRefs = useRef(new Map());
  const hasMeasuredIndicator = useRef(false);
  const [pendingNav, setPendingNav] = useState(null);
  const [indicatorStyle, setIndicatorStyle] = useState({ left: 0, width: 0, visible: false, animate: false });

  const effectivePath = pendingNav && pendingNav.from === location.pathname ? pendingNav.to : location.pathname;

  // Close desktop dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  // Lock body scroll when mobile drawer is open
  useEffect(() => {
    if (isMobileMenuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobileMenuOpen]);

  // Close menus on Escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsMobileMenuOpen(false);
        setIsDropdownOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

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

  const navLinks = useMemo(() => {
    const links = [
      {
        name: 'Dashboard',
        path: '/dashboard',
        icon: (
          <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
          </svg>
        ),
      },
      {
        name: 'Ingest Data',
        path: '/upload',
        icon: (
          <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
          </svg>
        ),
      },
      {
        name: 'Data Dictionary',
        path: '/data-dictionary',
        icon: (
          <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
          </svg>
        ),
      },
    ];

    if (isAnyAdmin(user?.role)) {
      links.push({
        name: 'User Management',
        path: '/users',
        icon: (
          <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
          </svg>
        ),
      });
      links.push({
        name: 'Prohance',
        path: '/prohance',
        icon: (
          <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
          </svg>
        ),
      });
    }

    return links;
  }, [user?.role]);

  // Prefetch accessible JS route chunks on idle so tab switching avoids chunk load delay
  // without firing speculative API requests for unvisited tabs.
  useEffect(() => {
    if (!user) return;
    const paths = navLinks.map((l) => l.path);
    const warmRoutes = () => {
      paths.forEach((p) => {
        prefetchRoute(p);
      });
    };

    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const id = window.requestIdleCallback(warmRoutes, { timeout: 1200 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(warmRoutes, 600);
    return () => clearTimeout(timer);
  }, [navLinks, user]);

  const updateIndicator = useCallback((shouldAnimate) => {
    const navEl = navRef.current;
    const activeLink = navLinks.find(
      (link) => effectivePath === link.path || effectivePath.startsWith(link.path + '/')
    );
    const activeEl = activeLink ? tabRefs.current.get(activeLink.path) : null;
    if (!navEl || !activeEl) {
      setIndicatorStyle((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }

    const labelEl = activeEl.querySelector('span') || activeEl;
    const navRect = navEl.getBoundingClientRect();
    const linkRect = activeEl.getBoundingClientRect();
    const labelRect = labelEl.getBoundingClientRect();
    const width = labelRect.width;
    const center = (linkRect.left + linkRect.width / 2) - navRect.left + navEl.scrollLeft;
    const left = center - width / 2;
    const animate = shouldAnimate && hasMeasuredIndicator.current;
    hasMeasuredIndicator.current = true;
    setIndicatorStyle({ left, width, visible: true, animate });
  }, [effectivePath, navLinks]);

  useLayoutEffect(() => {
    updateIndicator(true);
  }, [updateIndicator]);

  useEffect(() => {
    const navEl = navRef.current;
    if (!navEl) return;

    let ro = null;
    let resizeRafId = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
        resizeRafId = requestAnimationFrame(() => {
          resizeRafId = null;
          updateIndicator(false);
        });
      });
      ro.observe(navEl);
      tabRefs.current.forEach((el) => {
        if (el) ro.observe(el);
      });
    }

    let cancelled = false;
    const handleFontLoaded = () => {
      if (!cancelled) updateIndicator(false);
    };
    if (typeof document !== 'undefined' && document.fonts) {
      document.fonts.ready.then(handleFontLoaded).catch(() => {});
      document.fonts.addEventListener?.('loadingdone', handleFontLoaded);
    }

    return () => {
      cancelled = true;
      if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
      ro?.disconnect();
      if (typeof document !== 'undefined' && document.fonts) {
        document.fonts.removeEventListener?.('loadingdone', handleFontLoaded);
      }
    };
  }, [updateIndicator]);

  const renderLogo = (imgClassName) => (
    <Link to="/dashboard" aria-label="Go to Dashboard" className="flex items-center px-1 overflow-visible">
      <img
        src={isDark ? logoLight : logoDark}
        alt="LoanDNA Logo"
        width="140"
        height="36"
        decoding="async"
        className={`${imgClassName} object-contain object-left ${isDark ? 'brightness-110 contrast-110' : ''}`}
        onError={(e) => {
          e.target.style.display = 'none';
          if (e.target.parentElement) {
            const h2 = document.createElement('h2');
            h2.style.color = isDark ? '#F8FAFC' : 'var(--primary)';
            h2.style.margin = '0';
            h2.style.fontSize = '20px';
            h2.style.fontWeight = 'bold';
            h2.innerText = 'loanDNA';
            e.target.parentElement.appendChild(h2);
          }
        }}
      />
    </Link>
  );

  return (
    <>
      <header className="w-full h-[60px] bg-[var(--bg-header)] border-b border-[var(--border)] shadow-sm flex items-center px-4 sm:px-6 justify-between z-40 fixed top-0 left-0 transition-colors duration-200">
        {/* Left Side: Brand Logo & Desktop Navigation */}
        <div className="flex items-center space-x-3 sm:space-x-6 lg:space-x-8 h-full flex-1 min-w-0 mr-2 sm:mr-4">
          {/* Logo area */}
          <div className="flex items-center px-1 sm:px-2 pr-4 sm:pr-6 lg:pr-8 md:border-r border-[var(--border)] h-full cursor-pointer flex-shrink-0 overflow-visible">
            {renderLogo("h-[28px] sm:h-[35px] w-auto flex-shrink-0 transition-opacity duration-200")}
          </div>

          {/* Desktop Navigation Tabs (Hidden on mobile) */}
          <nav ref={navRef} className="hidden md:flex flex-1 h-full items-center overflow-x-auto no-scrollbar relative">
            {navLinks.map((link) => {
              const isActive = effectivePath === link.path || effectivePath.startsWith(link.path + '/');
              return (
                <Link
                  key={link.name}
                  ref={(el) => {
                    if (el) tabRefs.current.set(link.path, el);
                    else tabRefs.current.delete(link.path);
                  }}
                  to={link.path}
                  onMouseEnter={() => {
                    prefetchRoute(link.path);
                  }}
                  onFocus={() => {
                    prefetchRoute(link.path);
                  }}
                  onPointerDown={() => {
                    if (location.pathname !== link.path) {
                      setPendingNav({ from: location.pathname, to: link.path });
                    }
                  }}
                  className={`flex items-center px-3 sm:px-4 lg:px-6 h-full cursor-pointer transition-colors duration-150 relative text-[13px] sm:text-[14px] lg:text-[15px] whitespace-nowrap font-creato flex-shrink-0 ${
                    isActive
                      ? 'text-[var(--primary)] font-bold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] font-normal'
                  }`}
                >
                  <span className="inline-block">{link.name}</span>
                </Link>
              );
            })}
            {/* Sliding active tab indicator (exact text width, immune to DPI scaleX rounding) */}
            {indicatorStyle.visible && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 left-0 h-[3px] bg-[var(--primary)] rounded-t-sm will-change-transform motion-reduce:transition-none"
                style={{
                  width: `${indicatorStyle.width}px`,
                  transform: `translate3d(${indicatorStyle.left}px, 0, 0)`,
                  transition: indicatorStyle.animate
                    ? 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1), width 160ms cubic-bezier(0.22, 1, 0.36, 1)'
                    : 'none',
                }}
              />
            )}
          </nav>
        </div>

        {/* Right Side: Theme Toggle, User Profile & Mobile Menu Toggle */}
        <div className="flex items-center space-x-2 sm:space-x-4 flex-shrink-0">
          {/* Quick-Access Light/Dark Toggle in Header */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
            className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] border border-[var(--border)] transition-colors cursor-pointer flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]/25"
          >
            {isDark ? (
              <svg className="w-4 h-4 text-[var(--primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
              </svg>
            ) : (
              <svg className="w-4 h-4 text-[var(--text-secondary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
              </svg>
            )}
          </button>

          {/* User Profile Dropdown */}
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => setIsDropdownOpen((prev) => !prev)}
              aria-expanded={isDropdownOpen}
              aria-haspopup="true"
              aria-label="User profile options"
              className="w-8 h-8 rounded-full border-2 border-[var(--border)] text-white flex items-center justify-center font-semibold text-[13px] shadow-sm transition-transform hover:scale-105 focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]/30 cursor-pointer font-creato"
              style={{
                background: 'linear-gradient(120deg, var(--primary) 0.68%, var(--primary-hover) 99.94%)',
              }}
            >
              {(user?.username || 'U').charAt(0).toUpperCase()}
            </button>

            {/* User Dropdown Panel (Ratelock UI) */}
            {isDropdownOpen && (
              <div className="absolute right-0 mt-2 w-[256px] bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg shadow-lg overflow-hidden z-50 animate-fadeIn font-creato">
                {/* Section 1: Organization / App Header */}
                <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-[var(--border)]">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-7 h-7 rounded-md bg-[var(--primary-soft)] flex items-center justify-center shrink-0">
                      <svg className="w-[15px] h-[15px] text-[var(--primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                      </svg>
                    </div>
                    <span className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                      True Data QC
                    </span>
                  </div>
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/20 shrink-0 whitespace-nowrap">
                    {formatRole(user?.role)}
                  </span>
                </div>

                {/* Section 2: User Identity Block */}
                <div className="flex flex-col items-center gap-1 px-4 py-4 border-b border-[var(--border)]">
                  <div
                    className="w-16 h-16 rounded-2xl border-2 border-[var(--border)] text-white flex items-center justify-center font-semibold text-[26px] shadow-sm"
                    style={{
                      background: 'linear-gradient(120deg, var(--primary) 0.68%, var(--primary-hover) 99.94%)',
                    }}
                  >
                    {(user?.username || 'U').charAt(0).toUpperCase()}
                  </div>
                  <p className="text-base font-semibold text-[var(--text-primary)] mt-1 truncate max-w-full" title={user?.username || 'User'}>
                    {user?.username || 'User'}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)] truncate max-w-full" title={user?.email || ''}>
                    {user?.email || '—'}
                  </p>
                </div>

                {/* Section 3: Menu Items */}
                <div className="p-1.5 flex flex-col" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsDropdownOpen(false);
                      setIsSettingsOpen(true);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
                  >
                    <svg className="w-[15px] h-[15px] text-[var(--text-secondary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                    Settings
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsDropdownOpen(false);
                      logout();
                      navigate('/login', { replace: true });
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-[13px] font-medium text-[var(--error)] hover:bg-[var(--error-bg)] transition-colors cursor-pointer"
                  >
                    <svg className="w-[15px] h-[15px] text-[var(--error)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                    </svg>
                    Logout
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Mobile Menu Toggle Button (Visible only on < md screens) */}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            aria-label={isMobileMenuOpen ? 'Close navigation drawer' : 'Open navigation drawer'}
            aria-expanded={isMobileMenuOpen}
            className="md:hidden p-2 rounded-lg text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] border border-[var(--border)] transition-colors cursor-pointer flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]/25"
          >
            {isMobileMenuOpen ? (
              <svg className="w-5 h-5 text-[var(--text-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            ) : (
              <svg className="w-5 h-5 text-[var(--text-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            )}
          </button>
        </div>
      </header>

      {/* Mobile Navigation Drawer & Backdrop (Rendered on < md screens) */}
      {isMobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex justify-end">
          {/* Backdrop overlay with blur */}
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs animate-backdropFadeIn transition-opacity"
            onClick={() => setIsMobileMenuOpen(false)}
            aria-hidden="true"
          />

          {/* Drawer Panel */}
          <aside
            className="relative w-[290px] max-w-[85vw] h-full bg-[var(--bg-surface)] border-l border-[var(--border)] shadow-2xl flex flex-col justify-between z-10 animate-slideDrawerIn font-creato overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile Navigation Menu"
          >
            {/* Top Section: Header & User Details */}
            <div className="flex flex-col">
              {/* Drawer Top Bar */}
              <div className="h-[60px] px-4 border-b border-[var(--border)] flex items-center justify-between bg-[var(--bg-header)] shrink-0">
                <div className="flex items-center">
                  {renderLogo("h-[26px] w-auto")}
                </div>
                <button
                  type="button"
                  onClick={() => setIsMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] border border-[var(--border)] transition-colors cursor-pointer"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              {/* User Profile Card in Drawer */}
              <div className="p-4 border-b border-[var(--border)] bg-[var(--bg-elevated)]/40 flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-[var(--primary)] text-white flex items-center justify-center font-bold text-base shadow-sm shrink-0">
                  {(user?.username || 'U').charAt(0).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-[var(--text-primary)] truncate">
                    {user?.username || 'User'}
                  </p>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/20">
                      {formatRole(user?.role)}
                    </span>
                  </div>
                  {user?.email && (
                    <p className="text-xs text-[var(--text-secondary)] truncate mt-1">
                      {user.email}
                    </p>
                  )}
                </div>
              </div>

              {/* Navigation Links */}
              <div className="py-3 px-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-disabled)] px-3 mb-2">
                  Navigation
                </p>
                <nav className="space-y-1">
                  {navLinks.map((link) => {
                    const isActive = location.pathname === link.path || location.pathname.startsWith(link.path + '/');
                    return (
                      <Link
                        key={link.name}
                        to={link.path}
                        onMouseEnter={() => {
                          prefetchRoute(link.path);
                        }}
                        onFocus={() => {
                          prefetchRoute(link.path);
                        }}
                        onClick={() => setIsMobileMenuOpen(false)}
                        className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors duration-150 ${
                          isActive
                            ? 'bg-[var(--primary-soft)] text-[var(--primary)] font-bold border-l-4 border-[var(--primary)] shadow-2xs'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                        }`}
                      >
                        <span className={isActive ? 'text-[var(--primary)]' : 'text-[var(--text-secondary)]'}>
                          {link.icon}
                        </span>
                        <span className="inline-block">{link.name}</span>
                      </Link>
                    );
                  })}
                </nav>
              </div>
            </div>

            {/* Bottom Section: Theme & Sign Out */}
            <div className="p-4 border-t border-[var(--border)] bg-[var(--bg-header)]/60 space-y-3 shrink-0">
              {/* Theme toggle row */}
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-medium text-[var(--text-secondary)]">Appearance</span>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--border)] text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
                >
                  {isDark ? (
                    <>
                      <svg className="w-3.5 h-3.5 text-[var(--primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
                      </svg>
                      Dark
                    </>
                  ) : (
                    <>
                      <svg className="w-3.5 h-3.5 text-[var(--text-secondary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
                      </svg>
                      Light
                    </>
                  )}
                </button>
              </div>

              {/* Settings Button */}
              <button
                type="button"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  setIsSettingsOpen(true);
                }}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] rounded-xl transition-colors cursor-pointer border border-[var(--border)]"
              >
                <svg className="w-4 h-4 text-[var(--text-secondary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                Settings
              </button>

              {/* Sign Out Button */}
              <button
                type="button"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  logout();
                  navigate('/login', { replace: true });
                }}
                className="w-full flex items-center justify-center gap-2 px-3 py-2.5 text-sm font-semibold text-[var(--error)] bg-[var(--error-bg)] hover:opacity-90 rounded-xl transition-all cursor-pointer border border-[var(--error)]/20"
              >
                <svg className="w-4 h-4 text-[var(--error)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                </svg>
                Sign out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Ratelock-style Settings Drawer */}
      <SettingsDrawer isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
    </>
  );
};

export default Header;
