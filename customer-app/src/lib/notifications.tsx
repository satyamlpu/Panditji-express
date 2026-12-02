/**
 * Push notifications: foreground display, device-token registration, and
 * deep-linking a tapped notification to the right booking.
 *
 * Disabled-safe by design:
 *   - On web, and in Expo Go on Android (SDK 53+), remote push is unavailable —
 *     every call is wrapped so the app runs normally with push as a no-op.
 *   - Firebase/FCM creds are absent; getExpoPushTokenAsync is best-effort and
 *     any failure is swallowed. No credentials are required for the app to work.
 *   - Token registration only runs once the customer is authenticated.
 */
import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import { AndroidImportance } from "expo-notifications";
import Constants from "expo-constants";
import { router } from "expo-router";
import { useAuth } from "./auth";
import { pushService } from "../services/push";

// Module-scope handler: how a notification behaves while the app is foregrounded.
// Safe to call on every platform (no-op where unsupported).
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

function projectId(): string | undefined {
  // Matches the Expo-recommended lookup order.
  return (
    (Constants as { easConfig?: { projectId?: string } }).easConfig?.projectId ??
    Constants.expoConfig?.extra?.eas?.projectId
  );
}

/** Resolve a booking deep-link from a notification's data payload. */
function routeFromData(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (typeof d.url === "string" && d.url.startsWith("/")) return d.url;
  const bookingId = d.booking_id ?? d.bookingId;
  if (typeof bookingId === "string" && bookingId.length > 0) return `/booking/${bookingId}`;
  return null;
}

function navigateTo(path: string) {
  // router.push accepts any in-app route string.
  router.push(path as never);
}

/**
 * Register the device's Expo push token with the backend. Returns the token so
 * the caller can later unregister it. Never throws.
 */
export async function registerForPush(): Promise<string | null> {
  if (Platform.OS === "web") return null;
  try {
    // Android needs a channel before a token is requested (and for the 13+ prompt).
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "Booking updates",
        importance: AndroidImportance.DEFAULT,
      });
    }

    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== "granted" && existing.canAskAgain) {
      status = (await Notifications.requestPermissionsAsync()).status;
    }
    if (status !== "granted") return null;

    const pid = projectId();
    if (!pid) return null; // no EAS project id → cannot mint an Expo token
    const token = (await Notifications.getExpoPushTokenAsync({ projectId: pid })).data;
    await pushService.register(token, Platform.OS).catch(() => {});
    return token;
  } catch {
    // Expo Go on Android, missing FCM creds, offline, etc. — push stays a no-op.
    return null;
  }
}

/**
 * Mounts once (inside the auth + router tree) and:
 *  - registers the push token when authenticated, unregisters on sign-out,
 *  - wires foreground-received + tap-response listeners for deep-linking,
 *  - handles a cold start opened from a notification.
 * Renders nothing.
 */
export function NotificationsGate() {
  const { token: authToken } = useAuth();
  const pushTokenRef = useRef<string | null>(null);

  // Register when authenticated; unregister this device's token on sign-out.
  useEffect(() => {
    let active = true;
    if (authToken) {
      registerForPush().then((t) => {
        if (active) pushTokenRef.current = t;
      });
    } else if (pushTokenRef.current) {
      const t = pushTokenRef.current;
      pushTokenRef.current = null;
      pushService.unregister(t).catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [authToken]);

  // Tap-to-open deep links (foreground/background taps) + cold start.
  useEffect(() => {
    if (Platform.OS === "web") return;
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const path = routeFromData(response.notification.request.content.data);
      if (path) navigateTo(path);
    });
    // Cold start: opened by tapping a notification while the app was killed.
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        const path = response && routeFromData(response.notification.request.content.data);
        if (path) navigateTo(path);
      })
      .catch(() => {});
    return () => sub.remove();
  }, []);

  return null;
}
