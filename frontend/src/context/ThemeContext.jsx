import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';

const STORAGE_KEYS = ['ops_qc_theme', 'apex_theme'];

const ThemeContext = createContext({
  theme: 'light',
  isDark: false,
  toggleTheme: () => {},
  setTheme: () => {},
});

export const ThemeProvider = ({ children }) => {
  const [theme, setThemeState] = useState(() => {
    try {
      for (const key of STORAGE_KEYS) {
        const saved = localStorage.getItem(key);
        if (saved === 'dark' || saved === 'light') {
          return saved;
        }
      }
    } catch {
      // Ignore localStorage errors
    }
    // Default theme fallback: Always default to light
    return 'light';
  });

  const isFirstRender = useRef(true);
  const rafRef = useRef(null);

  const applyTheme = useCallback((currentTheme, animate = false) => {
    const root = document.documentElement;
    const applyDomChanges = () => {
      if (animate) {
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
        }
        root.classList.add('theme-switching');
      }

      if (currentTheme === 'dark') {
        root.classList.add('dark');
        root.setAttribute('data-theme', 'dark');
        root.style.colorScheme = 'dark';
      } else {
        root.classList.remove('dark');
        root.setAttribute('data-theme', 'light');
        root.style.colorScheme = 'light';
      }

      if (animate) {
        // Flush style changes while per-element transitions are disabled
        void root.offsetHeight;
        rafRef.current = requestAnimationFrame(() => {
          root.classList.remove('theme-switching');
          rafRef.current = null;
        });
      }
    };

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

    if (animate && !prefersReducedMotion && typeof document.startViewTransition === 'function') {
      document.startViewTransition(applyDomChanges);
    } else {
      applyDomChanges();
    }
  }, []);

  useEffect(() => {
    const shouldDisableTransitions = !isFirstRender.current;
    isFirstRender.current = false;
    applyTheme(theme, shouldDisableTransitions);
    try {
      STORAGE_KEYS.forEach((key) => localStorage.setItem(key, theme));
    } catch {
      // Ignore localStorage errors
    }
  }, [theme, applyTheme]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      document.documentElement.classList.remove('theme-switching');
    };
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const setTheme = useCallback((newTheme) => {
    if (newTheme === 'dark' || newTheme === 'light') {
      setThemeState(newTheme);
    }
  }, []);

  const value = useMemo(
    () => ({
      theme,
      isDark: theme === 'dark',
      toggleTheme,
      setTheme,
    }),
    [theme, toggleTheme, setTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};

export default ThemeContext;
