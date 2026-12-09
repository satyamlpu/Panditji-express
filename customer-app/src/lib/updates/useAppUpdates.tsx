/**
 * The update orchestrator.
 *
 * On launch and on every foreground it runs two INDEPENDENT channels (see
 * APP-UPDATE-ARCHITECTURE §3):
 *
 *  1. OTA (class C) — `expo-updates`: check the release channel for a bundle
 *     compatible with this native runtimeVersion, download it in the background,
 *     and apply it with `reloadAsync()` ONLY at a safe boundary (user-confirmed
 *     restart, or the next cold start — never mid protected-activity).
 *  2. Native/maintenance (class D) — `GET /public/app-update-policy`: decide
 *     between maintenance, mandatory native update, optional native update, or
 *     nothing, using the running version/build.
 *
 * The two are orthogonal: OTA never crosses a runtime boundary; the policy only
 * governs binary updates + maintenance. If the policy service is unreachable we
 * keep running on the last good bundle and the last known policy (or none).
 */
import * as Updates from "expo-updates";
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
import { useIsLocked } from "./activityLock";
import { APP_TYPE } from "./appMeta";
import { APP_BUILD, APP_VERSION, IS_NATIVE_MOBILE, UPDATE_PLATFORM } from "./appVersion";
import { fetchUpdatePolicy } from "./client";
import { DISTRIBUTION, applyDistribution } from "./distribution";
import { reportUpdateError, reportUpdateEvent } from "./telemetry";
import type { UpdatePolicy } from "./types";

/** What the native-update policy resolves to for this build. */
export type PolicyKind = "ok" | "optional" | "mandatory" | "maintenance" | "unknown";

/** State of the OTA (expo-updates) channel. */
export type OtaStatus = "idle" | "checking" | "downloading" | "ready" | "error";

export interface AppUpdatesValue {
  policy: UpdatePolicy | null;
  policyKind: PolicyKind;
  ota: OtaStatus;
  /** A check (OTA or policy) is currently running. */
  checking: boolean;
  /** Last successful check reached the network. */
  online: boolean;
  lastError: string | null;
  /** Increments each time an OTA attempt fails — lets the UI re-surface a fresh failure. */
  otaErrorCount: number;
  /** User dismissed the current optional-update prompt (reset when a newer one appears). */
  optionalDismissed: boolean;
  appVersion: string;
  appBuild: number | undefined;
  runtimeVersion: string | null;
  updateId: string | null;
  /** Run both checks now; returns the resolved policy kind. For manual "Check for updates". */
  checkNow: () => Promise<PolicyKind>;
  /** Apply a downloaded OTA bundle via reloadAsync — refuses while an activity is locked. */
  applyDownloadedUpdate: () => Promise<void>;
  dismissOptional: () => void;
}

const noop = async () => "ok" as PolicyKind;
const Ctx = createContext<AppUpdatesValue>({
  policy: null,
  policyKind: "ok",
  ota: "idle",
  checking: false,
  online: true,
  lastError: null,
  otaErrorCount: 0,
  optionalDismissed: false,
  appVersion: APP_VERSION,
  appBuild: APP_BUILD,
  runtimeVersion: null,
  updateId: null,
  checkNow: noop,
  applyDownloadedUpdate: async () => {},
  dismissOptional: () => {},
});

function classify(p: UpdatePolicy): PolicyKind {
  let kind: PolicyKind;
  if (p.maintenance) kind = "maintenance";
  else if (p.update_required || (p.is_mandatory && p.update_available)) kind = "mandatory";
  else if (p.update_available) kind = "optional";
  else kind = "ok";
  // On a Play-distributed build, Google Play silently handles optional native
  // updates — never prompt the user to sideload the website APK for those.
  return applyDistribution(kind, DISTRIBUTION) as PolicyKind;
}

/** OTA is only meaningful on a native binary with updates enabled (not dev/Expo Go/web). */
const OTA_ENABLED = IS_NATIVE_MOBILE && Updates.isEnabled && !__DEV__;

export function AppUpdatesProvider({ children }: { children: ReactNode }) {
  const locked = useIsLocked();
  const lockedRef = useRef(locked);
  useEffect(() => {
    lockedRef.current = locked;
  }, [locked]);

  const [policy, setPolicy] = useState<UpdatePolicy | null>(null);
  const [policyKind, setPolicyKind] = useState<PolicyKind>("ok");
  const [ota, setOta] = useState<OtaStatus>("idle");
  const [checking, setChecking] = useState(false);
  const [online, setOnline] = useState(true);
  const [lastError, setLastError] = useState<string | null>(null);
  const [otaErrorCount, setOtaErrorCount] = useState(0);
  const [optionalDismissed, setOptionalDismissed] = useState(false);
  const inFlight = useRef(false);
  const dismissedVersion = useRef<string | null>(null);

  const runOta = useCallback(async () => {
    if (!OTA_ENABLED) return;
    try {
      setOta("checking");
      const res = await Updates.checkForUpdateAsync();
      if (!res.isAvailable) {
        setOta("idle");
        return;
      }
      reportUpdateEvent("ota_available");
      setOta("downloading");
      await Updates.fetchUpdateAsync();
      setOta("ready");
      reportUpdateEvent("ota_downloaded", { runtimeVersion: Updates.runtimeVersion });
    } catch (e) {
      // Keep running on the last good bundle — an OTA failure is never fatal.
      setOta("error");
      setOtaErrorCount((c) => c + 1);
      reportUpdateError("ota", e);
    }
  }, []);

  const runPolicy = useCallback(async () => {
    if (!IS_NATIVE_MOBILE) return "ok" as PolicyKind;
    try {
      const p = await fetchUpdatePolicy({
        appType: APP_TYPE,
        platform: UPDATE_PLATFORM,
        version: APP_VERSION,
        build: APP_BUILD,
      });
      const kind = classify(p);
      setPolicy(p);
      setPolicyKind(kind);
      setOnline(true);
      setLastError(null);
      // Reset the optional dismissal when a newer optional version shows up.
      if (kind === "optional" && p.latest_version !== dismissedVersion.current) {
        setOptionalDismissed(false);
      }
      return kind;
    } catch (e) {
      // Degrade gracefully: keep the last known policy; if we never had one, stay "unknown".
      setOnline(false);
      setLastError(e instanceof Error ? e.message : String(e));
      reportUpdateError("policy_fetch", e);
      let resolved: PolicyKind = "unknown";
      setPolicyKind((prev) => {
        resolved = prev === "ok" ? "ok" : prev;
        return prev;
      });
      return resolved;
    }
  }, []);

  const runCheck = useCallback(async (): Promise<PolicyKind> => {
    if (inFlight.current) return policyKind;
    inFlight.current = true;
    setChecking(true);
    try {
      const [, kind] = await Promise.all([runOta(), runPolicy()]);
      return kind;
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
  }, [runOta, runPolicy, policyKind]);

  const checkNow = useCallback(() => runCheck(), [runCheck]);

  const applyDownloadedUpdate = useCallback(async () => {
    // Safe boundary only: never reload while a protected activity is active.
    if (lockedRef.current) return;
    if (!OTA_ENABLED || ota !== "ready") return;
    try {
      reportUpdateEvent("ota_apply");
      await Updates.reloadAsync();
    } catch (e) {
      setOta("error");
      reportUpdateError("ota_reload", e);
    }
  }, [ota]);

  const dismissOptional = useCallback(() => {
    dismissedVersion.current = policy?.latest_version ?? null;
    setOptionalDismissed(true);
  }, [policy]);

  // Initial check on launch.
  useEffect(() => {
    runCheck();
  }, [runCheck]);

  // Re-check on foreground.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s: AppStateStatus) => {
      if (s === "active") runCheck();
    });
    return () => sub.remove();
  }, [runCheck]);

  const value = useMemo<AppUpdatesValue>(
    () => ({
      policy,
      policyKind,
      ota,
      checking,
      online,
      lastError,
      otaErrorCount,
      optionalDismissed,
      appVersion: APP_VERSION,
      appBuild: APP_BUILD,
      runtimeVersion: IS_NATIVE_MOBILE ? Updates.runtimeVersion : null,
      updateId: IS_NATIVE_MOBILE ? Updates.updateId : null,
      checkNow,
      applyDownloadedUpdate,
      dismissOptional,
    }),
    [
      policy,
      policyKind,
      ota,
      checking,
      online,
      lastError,
      otaErrorCount,
      optionalDismissed,
      checkNow,
      applyDownloadedUpdate,
      dismissOptional,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppUpdates(): AppUpdatesValue {
  return useContext(Ctx);
}
