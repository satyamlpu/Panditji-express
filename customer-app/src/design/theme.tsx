/**
 * Theme runtime: resolves the active color scheme from a user preference
 * (Light / Dark / System) persisted across launches, and exposes semantic tokens.
 * Shared design system — mirrored byte-identically into both apps.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { AccessibilityInfo, useColorScheme } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  darkColors,
  lightColors,
  type ColorScheme,
  type SemanticColors,
} from "./tokens";

/** User-facing theme preference. "system" follows the OS appearance. */
export type ThemePreference = "light" | "dark" | "system";

const STORAGE_KEY = "pje.theme.preference";
/** New users default to Light (per product design); they can opt into Dark/System. */
const DEFAULT_PREFERENCE: ThemePreference = "light";

export interface Theme {
  scheme: ColorScheme;
  dark: boolean;
  colors: SemanticColors;
  /** The user's stored preference (light | dark | system). */
  preference: ThemePreference;
  /** Persist a new preference; applies immediately, no restart. */
  setPreference: (p: ThemePreference) => void;
  /** True once the persisted preference has loaded (avoids a theme flash on launch). */
  ready: boolean;
}

const ThemeCtx = createContext<Theme>({
  scheme: "light",
  dark: false,
  colors: lightColors,
  preference: DEFAULT_PREFERENCE,
  setPreference: () => {},
  ready: false,
});

function isPreference(v: unknown): v is ThemePreference {
  return v === "light" || v === "dark" || v === "system";
}

/**
 * Resolves the active scheme from the persisted user preference, falling back to
 * the OS appearance when the preference is "system". `app.json` sets
 * `userInterfaceStyle: "automatic"`, so the OS value is available for that mode.
 * Preference changes apply instantly (no restart) and survive relaunches.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setPref] = useState<ThemePreference>(DEFAULT_PREFERENCE);
  const [ready, setReady] = useState(false);

  // Load the persisted preference once on mount. Any storage error (private mode,
  // cleared data, web) degrades to the default — the app still themes correctly.
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((v) => {
        if (active && isPreference(v)) setPref(v);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const setPreference = useCallback((p: ThemePreference) => {
    setPref(p); // instant, no restart
    AsyncStorage.setItem(STORAGE_KEY, p).catch(() => {});
  }, []);

  const scheme: ColorScheme =
    preference === "system" ? (system === "dark" ? "dark" : "light") : preference;

  const value = useMemo<Theme>(
    () => ({
      scheme,
      dark: scheme === "dark",
      colors: scheme === "dark" ? darkColors : lightColors,
      preference,
      setPreference,
      ready,
    }),
    [scheme, preference, setPreference, ready],
  );

  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeCtx);
}

/** Convenience: semantic colors for the active scheme. */
export function useColors(): SemanticColors {
  return useContext(ThemeCtx).colors;
}

/** Convenience: `[preference, setPreference]` for a theme chooser. */
export function useThemePreference(): [ThemePreference, (p: ThemePreference) => void] {
  const { preference, setPreference } = useContext(ThemeCtx);
  return [preference, setPreference];
}

/** Respects the OS "Reduce Motion" setting so animations can be disabled. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => active && setReduced(v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (v) =>
      setReduced(v),
    );
    return () => {
      active = false;
      sub.remove();
    };
  }, []);
  return reduced;
}
