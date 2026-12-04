import { useState, useEffect, useRef } from 'react';

const TABLE_STATE_PREFIX = 'ops_qc_table_state:';

/**
 * Load persisted JSON state for a table/page from sessionStorage.
 * Returns `fallback` when unavailable, missing, or invalid JSON.
 */
export const loadPersistedTableState = (key, fallback = null) => {
  if (!key || typeof window === 'undefined' || !window.sessionStorage) {
    return fallback;
  }
  try {
    const raw = window.sessionStorage.getItem(`${TABLE_STATE_PREFIX}${key}`);
    if (raw === null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

/**
 * Save JSON state for a table/page to sessionStorage.
 */
export const savePersistedTableState = (key, value) => {
  if (!key || typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.setItem(`${TABLE_STATE_PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-mode errors
  }
};

/**
 * Remove a specific persisted table state from sessionStorage.
 */
export const removePersistedTableState = (key) => {
  if (!key || typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.removeItem(`${TABLE_STATE_PREFIX}${key}`);
  } catch {
    // Ignore storage errors
  }
};

/**
 * Clear all persisted table filter/search/pagination states from sessionStorage.
 * Called on logout so a new user session starts clean.
 */
export const clearAllPersistedTableStates = () => {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    const keysToRemove = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const storageKey = window.sessionStorage.key(i);
      if (storageKey && storageKey.startsWith(TABLE_STATE_PREFIX)) {
        keysToRemove.push(storageKey);
      }
    }
    keysToRemove.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    // Ignore storage errors
  }
};

/**
 * React state hook backed by sessionStorage when `key` is provided.
 */
export const useSessionStorageState = (key, defaultValue) => {
  const [state, setState] = useState(() => {
    const fallback = typeof defaultValue === 'function' ? defaultValue() : defaultValue;
    if (!key) {
      return fallback;
    }
    const saved = loadPersistedTableState(key, undefined);
    if (saved === undefined || saved === null) {
      return fallback;
    }
    if (Array.isArray(fallback) && !Array.isArray(saved)) {
      return fallback;
    }
    if (
      fallback !== null &&
      typeof fallback === 'object' &&
      !Array.isArray(fallback) &&
      (typeof saved !== 'object' || Array.isArray(saved))
    ) {
      return fallback;
    }
    return saved;
  });

  const isFirstWriteRef = useRef(true);
  useEffect(() => {
    if (!key) return;
    if (isFirstWriteRef.current) {
      isFirstWriteRef.current = false;
      return;
    }
    savePersistedTableState(key, state);
  }, [key, state]);

  return [state, setState];
};
