/**
 * Remote config + feature-flag provider.
 *
 * - Loads last-known-good config/flags from AsyncStorage synchronously-ish on
 *   mount, so the app renders instantly offline with real previous values.
 * - Fetches `/public/app-config` and `/public/feature-flags` with ETag
 *   (If-None-Match); a 304 keeps the cached value and costs nothing.
 * - Refreshes on foreground (AppState) so a CRM change appears without a
 *   relaunch.
 * - Falls back to safe defaults (DEFAULT_APP_CONFIG) if nothing is cached and
 *   the network is unavailable — never an empty screen.
 *
 * Flags are **visibility only**. `useFeatureFlag` must never gate a
 * security-sensitive action; the backend remains authoritative.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState, type AppStateStatus } from "react-native";
import { APP_TYPE } from "./appMeta";
import { APP_VERSION, UPDATE_PLATFORM, IS_NATIVE_MOBILE } from "./appVersion";
import { cacheGet, cacheSet, CACHE_KEYS } from "./cache";
import { fetchAppConfig, fetchFeatureFlags } from "./client";
import { DEFAULT_APP_CONFIG, type AppConfig, type FeatureFlags } from "./types";
import { reportUpdateError } from "./telemetry";

interface RemoteConfigValue {
  config: AppConfig;
  flags: FeatureFlags;
  /** True once the first load (cache or network) has settled. */
  ready: boolean;
  /** Re-fetch now (used by pull-to-refresh / manual check). */
  refresh: () => void;
}

const Ctx = createContext<RemoteConfigValue>({
  config: DEFAULT_APP_CONFIG,
  flags: {},
  ready: false,
  refresh: () => {},
});

export function RemoteConfigProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AppConfig>(DEFAULT_APP_CONFIG);
  const [flags, setFlags] = useState<FeatureFlags>({});
  const [ready, setReady] = useState(false);
  const configEtag = useRef<string | null>(null);
  const flagsEtag = useRef<string | null>(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (!IS_NATIVE_MOBILE) {
      setReady(true);
      return;
    }
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const [cfgRes, flagRes] = await Promise.allSettled([
        fetchAppConfig(APP_TYPE, configEtag.current),
        fetchFeatureFlags(APP_TYPE, UPDATE_PLATFORM, APP_VERSION, flagsEtag.current),
      ]);

      if (cfgRes.status === "fulfilled") {
        configEtag.current = cfgRes.value.etag;
        if (!cfgRes.value.notModified && cfgRes.value.data) {
          setConfig(cfgRes.value.data);
          cacheSet(CACHE_KEYS.config, cfgRes.value.data);
          cacheSet(CACHE_KEYS.configEtag, cfgRes.value.etag);
        }
      } else {
        reportUpdateError("config_fetch", cfgRes.reason);
      }

      if (flagRes.status === "fulfilled") {
        flagsEtag.current = flagRes.value.etag;
        if (!flagRes.value.notModified && flagRes.value.data) {
          setFlags(flagRes.value.data);
          cacheSet(CACHE_KEYS.flags, flagRes.value.data);
          cacheSet(CACHE_KEYS.flagsEtag, flagRes.value.etag);
        }
      } else {
        reportUpdateError("flags_fetch", flagRes.reason);
      }
    } finally {
      inFlight.current = false;
      setReady(true);
    }
  }, []);

  // Prime from cache (last-known-good) then fetch.
  useEffect(() => {
    let active = true;
    (async () => {
      const [cfg, cfgEtag, fl, flEtag] = await Promise.all([
        cacheGet<AppConfig>(CACHE_KEYS.config),
        cacheGet<string>(CACHE_KEYS.configEtag),
        cacheGet<FeatureFlags>(CACHE_KEYS.flags),
        cacheGet<string>(CACHE_KEYS.flagsEtag),
      ]);
      if (!active) return;
      if (cfg) setConfig(cfg);
      if (fl) setFlags(fl);
      // Only reuse an ETag when we also have the matching cached body, so a 304
      // can never leave us with no data.
      configEtag.current = cfg ? cfgEtag : null;
      flagsEtag.current = fl ? flEtag : null;
      refresh();
    })();
    return () => {
      active = false;
    };
  }, [refresh]);

  // Refresh when the app returns to the foreground.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s: AppStateStatus) => {
      if (s === "active") refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const value = useMemo<RemoteConfigValue>(
    () => ({ config, flags, ready, refresh }),
    [config, flags, ready, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRemoteConfig(): RemoteConfigValue {
  return useContext(Ctx);
}

/**
 * Read a feature flag's resolved value. VISIBILITY ONLY — never use this to
 * authorize a payment, payout, role gate, or any security-sensitive action.
 */
export function useFeatureFlag(name: string, fallback = false): boolean {
  const { flags } = useContext(Ctx);
  return name in flags ? flags[name] : fallback;
}
