"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

/** localStorage key — also referenced by the inline no-flash boot script. */
export const THEME_STORAGE_KEY = "pje-theme";

/**
 * Inline script injected into <head> so the correct theme is on <html> before
 * first paint (no flash of the wrong theme). Kept in sync with the provider's
 * resolution logic below. Default is Light; "system" follows the OS.
 */
export const THEME_BOOT_SCRIPT = `(function(){try{var m=localStorage.getItem('${THEME_STORAGE_KEY}')||'light';var d=m==='dark'||(m==='system'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.setAttribute('data-theme',d?'dark':'light');}catch(e){}})();`;

function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function resolve(mode: ThemeMode): ResolvedTheme {
  if (mode === "system") return systemPrefersDark() ? "dark" : "light";
  return mode;
}

function applyToDocument(resolved: ResolvedTheme) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", resolved);
}

interface ThemeContextValue {
  /** The user's chosen mode (light/dark/system). */
  mode: ThemeMode;
  /** What is actually applied right now (system resolved to light/dark). */
  resolved: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  // SSR renders Light (matches the default in globals.css + boot script); the
  // stored preference is read on mount, so there is no hydration mismatch.
  const [mode, setModeState] = useState<ThemeMode>("light");
  const [resolved, setResolved] = useState<ResolvedTheme>("light");

  // Hydrate the chosen mode from localStorage once, on mount.
  useEffect(() => {
    let stored: ThemeMode = "light";
    try {
      const v = localStorage.getItem(THEME_STORAGE_KEY);
      if (v === "light" || v === "dark" || v === "system") stored = v;
    } catch {
      /* storage blocked (private mode, etc.) — fall back to Light */
    }
    setModeState(stored);
    const r = resolve(stored);
    setResolved(r);
    applyToDocument(r);
  }, []);

  // When following the system, react to OS theme changes live.
  useEffect(() => {
    if (mode !== "system" || typeof window === "undefined" || !window.matchMedia)
      return;
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const r: ResolvedTheme = mql.matches ? "dark" : "light";
      setResolved(r);
      applyToDocument(r);
    };
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [mode]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* storage blocked — theme still applies for this session */
    }
    const r = resolve(next);
    setResolved(r);
    applyToDocument(r);
  }, []);

  return (
    <ThemeContext.Provider value={{ mode, resolved, setMode }}>
      {children}
    </ThemeContext.Provider>
  );
}

/** Access + change the current theme. Safe to call outside the provider
 *  (returns a Light no-op) so isolated components never crash. */
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (ctx) return ctx;
  return { mode: "light", resolved: "light", setMode: () => {} };
}
