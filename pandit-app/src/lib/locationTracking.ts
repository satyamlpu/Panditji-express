/**
 * locationTracking — real device-GPS tracking for an ACTIVE booking.
 *
 * Replaces the old fixed-point "preview" ping. While a booking is active and the
 * pandit has opted into sharing, this streams real positions to the backend
 * (`POST /api/v1/mp/partner/location`) so the customer sees a live ETA.
 *
 * Two paths, per the SDK-58 expo-location docs
 * (https://docs.expo.dev/versions/v58.0.0/sdk/location/):
 *
 *   • FOREGROUND — `watchPositionAsync(options, cb, errorHandler)`. Updates only
 *     occur while the app is in the foreground (documented). Battery-reasonable
 *     interval + distance filter. This is the primary, always-available path.
 *
 *   • BACKGROUND — `TaskManager.defineTask` + `startLocationUpdatesAsync`. Only
 *     started when the pandit has ALSO granted background ("Allow all the time")
 *     permission. The task posts each fix itself (no UI alive).
 *
 * HONEST OS LIMITS (not worked around):
 *   • Background location needs a development build (not Expo Go) and the
 *     background flags in the config plugin (iOS `UIBackgroundModes: location`,
 *     Android foreground-service + `ACCESS_BACKGROUND_LOCATION`).
 *   • If the user terminates (swipes away) the app, background updates stop; on
 *     Android a terminated app is NOT relaunched for location events. iOS may
 *     relaunch for region events only. We do not pretend otherwise.
 *   • Background permission is a separate, stricter grant; if it is denied we
 *     still share live location in the foreground and say so.
 *   • GPS off / permission denied / coarse-only are surfaced as explicit states,
 *     never silently retried into a fake position.
 *   • Web: no-op (this is a native-only concern).
 */
import { Platform } from "react-native";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { setToken } from "./api";
import { storageGet } from "./storage";
import { bookingsService } from "../services/partner";

const isNative = Platform.OS === "ios" || Platform.OS === "android";

/** Auth-token storage key (mirrors `src/lib/auth.tsx`). */
const TOKEN_KEY = "pje_partner_token";

/** Background task id — must be a stable string, registered at module load. */
export const LOCATION_TASK = "pje-partner-location";

/** A position report accuracy worse than this (metres) is flagged "low accuracy". */
const LOW_ACCURACY_M = 80;
/** No fresh fix within this window (ms) while tracking ⇒ "stale". */
const STALE_MS = 25_000;

/** Foreground: a fix roughly every 8s or every 20m moved (battery-reasonable). */
const FG_TIME_MS = 8_000;
const FG_DISTANCE_M = 20;
/** Background: looser cadence to spare battery. */
const BG_TIME_MS = 15_000;
const BG_DISTANCE_M = 40;

export type LocationStatus =
  | "idle"
  | "requesting"
  | "denied" // foreground permission refused
  | "services-off" // device location services (GPS) disabled
  | "tracking" // streaming good fixes
  | "low-accuracy" // streaming, but last fix was coarse
  | "stale" // no recent fix (signal lost)
  | "unsupported" // web / no native module
  | "error";

export interface LocationFix {
  lat: number;
  lng: number;
  accuracyM: number | null;
  at: number; // epoch ms
}

export interface TrackingHandle {
  stop: () => Promise<void>;
  /** True if background ("all the time") updates were also started. */
  background: boolean;
}

/* ── Background task definition (registered once at module load, native only) ──
 * Posts the most recent location to the backend. Reads the stored auth token so
 * it works even when the React auth context is not the one that set it. */
if (isNative) {
  try {
    TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
      if (error || !data) return;
      const { locations } = data as { locations: Location.LocationObject[] };
      const last = locations?.[locations.length - 1];
      if (!last) return;
      try {
        // Make sure the API client has a token (background JS may be a fresh
        // runtime on some platforms). Best-effort.
        const t = await storageGet(TOKEN_KEY);
        if (t) setToken(t);
        await bookingsService.pingLocation(
          last.coords.latitude,
          last.coords.longitude,
          last.coords.accuracy ?? 20,
        );
      } catch {
        // Backend rejects location unless a booking is active; ignore — the
        // foreground path and the next fix will reconcile.
      }
    });
  } catch {
    // defineTask throws if called twice (fast refresh) — safe to ignore.
  }
}

/** Current foreground permission status without prompting. */
export async function foregroundGranted(): Promise<boolean> {
  if (!isNative) return false;
  try {
    const { status } = await Location.getForegroundPermissionsAsync();
    return status === "granted";
  } catch {
    return false;
  }
}

let watchSub: Location.LocationSubscription | null = null;
let staleTimer: ReturnType<typeof setInterval> | null = null;
let lastFixAt = 0;
let bgStarted = false;

function clearStaleTimer() {
  if (staleTimer) {
    clearInterval(staleTimer);
    staleTimer = null;
  }
}

/**
 * Start foreground GPS tracking for the active job.
 *
 * `onFix` is called for every good position (the screen POSTs it and reads back
 * the ETA). `onStatus` reports permission / GPS / accuracy / staleness states so
 * the UI can be honest about what's happening. Returns a handle whose `stop()`
 * tears everything (incl. any background updates) down.
 */
export async function startJobTracking(cbs: {
  onFix: (fix: LocationFix) => void;
  onStatus: (status: LocationStatus) => void;
  /**
   * Google Play policy gate: resolve `true` only after the user has seen the
   * prominent background-location disclosure and tapped Allow. Called IMMEDIATELY
   * before the OS background-permission request. If omitted or it resolves
   * `false`, background updates are never requested (foreground sharing still
   * runs). Not called when background permission is already granted.
   */
  confirmBackground?: () => Promise<boolean>;
}): Promise<TrackingHandle> {
  const { onFix, onStatus, confirmBackground } = cbs;

  if (!isNative) {
    onStatus("unsupported");
    return { stop: async () => {}, background: false };
  }

  onStatus("requesting");

  // 1) Foreground permission (required).
  let fg: Location.LocationPermissionResponse;
  try {
    fg = await Location.requestForegroundPermissionsAsync();
  } catch {
    onStatus("error");
    return { stop: async () => {}, background: false };
  }
  if (fg.status !== "granted") {
    onStatus("denied");
    return { stop: async () => {}, background: false };
  }

  // 2) Location services (GPS) actually enabled?
  try {
    const on = await Location.hasServicesEnabledAsync();
    if (!on) {
      onStatus("services-off");
      return { stop: async () => {}, background: false };
    }
  } catch {
    // If we can't tell, continue — the watch error handler will catch failures.
  }

  // 3) Foreground watch.
  try {
    watchSub = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        timeInterval: FG_TIME_MS,
        distanceInterval: FG_DISTANCE_M,
      },
      (loc) => {
        lastFixAt = Date.now();
        const accuracyM = loc.coords.accuracy ?? null;
        onFix({
          lat: loc.coords.latitude,
          lng: loc.coords.longitude,
          accuracyM,
          at: lastFixAt,
        });
        onStatus(accuracyM != null && accuracyM > LOW_ACCURACY_M ? "low-accuracy" : "tracking");
      },
      () => onStatus("error"),
    );
  } catch {
    onStatus("error");
    return { stop: async () => {}, background: false };
  }

  // 4) Staleness watchdog — flag "signal lost" if no fix arrives for a while.
  lastFixAt = Date.now();
  clearStaleTimer();
  staleTimer = setInterval(() => {
    if (lastFixAt && Date.now() - lastFixAt > STALE_MS) onStatus("stale");
  }, 5_000);

  // 5) Opt-in background updates (best-effort; failures don't affect foreground).
  bgStarted = false;
  try {
    const current = await Location.getBackgroundPermissionsAsync();
    let granted = current.status === "granted";
    if (!granted && current.canAskAgain) {
      // Play policy: show the prominent in-app disclosure and get an explicit
      // "Allow" BEFORE requesting the background permission. No disclosure
      // (or a decline) ⇒ never request it; foreground sharing still runs.
      const consented = confirmBackground ? await confirmBackground() : false;
      if (consented) {
        // On Android 11+ this opens the system settings page; the permission
        // strings in the config plugin explain why beforehand.
        const asked = await Location.requestBackgroundPermissionsAsync();
        granted = asked.status === "granted";
      }
    }
    if (granted) {
      const already = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(
        () => false,
      );
      if (!already) {
        await Location.startLocationUpdatesAsync(LOCATION_TASK, {
          accuracy: Location.Accuracy.High,
          timeInterval: BG_TIME_MS,
          distanceInterval: BG_DISTANCE_M,
          pausesUpdatesAutomatically: false,
          showsBackgroundLocationIndicator: true,
          foregroundService: {
            notificationTitle: "Sharing your live location",
            notificationBody: "The customer can see your ETA while you're on the way.",
          },
        });
      }
      bgStarted = true;
    }
  } catch {
    // Background is an enhancement; the foreground watch already covers the
    // common case. Never let this break tracking.
    bgStarted = false;
  }

  return {
    background: bgStarted,
    stop: stopJobTracking,
  };
}

/** Stop all tracking (foreground watch + any background task). Safe to call anytime. */
export async function stopJobTracking(): Promise<void> {
  clearStaleTimer();
  lastFixAt = 0;
  if (watchSub) {
    try {
      watchSub.remove();
    } catch {
      /* ignore */
    }
    watchSub = null;
  }
  if (isNative && bgStarted) {
    try {
      const running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(
        () => false,
      );
      if (running) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    } catch {
      /* ignore */
    }
    bgStarted = false;
  }
}
