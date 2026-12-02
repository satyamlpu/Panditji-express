/**
 * push — remote push registration + notification deep-linking.
 *
 * Complements `src/lib/notifications.ts` (which owns the Android channel, the
 * foreground handler, and local notifications). This module:
 *
 *   • registers the device's EXPO push token with the backend
 *     (`POST /api/v1/mp/partner/push-token`) after login, so the server can
 *     deliver new-offer pushes. The backend's transport sends to Expo's push
 *     service, so an Expo push token (not a raw FCM token) is what it wants.
 *   • wires notification-response deep-linking: tapping a new-offer notification
 *     (foreground, background, or cold start) routes the pandit to the dashboard
 *     where the live offer + in-app alert are shown.
 *
 * FIREBASE (FCM) PREP — honest state: Android remote push ultimately rides on
 * FCM. The `google-services.json` is referenced by the dynamic config
 * (`app.config.js`) ONLY when the file is present, so a build without FCM
 * credentials is unaffected and this whole path simply no-ops (no token, no
 * crash). No FCM secret lives in the app. The in-app offer sound/vibration
 * (`useOfferArrival`) remains the foreground alert path regardless.
 *
 * Everything here is best-effort: push is an enhancement, never a blocker.
 * No-op on web and when run off a supported device.
 */
import { Platform } from "react-native";
import { router } from "expo-router";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { partnerService } from "../services";

const isNative = Platform.OS === "ios" || Platform.OS === "android";

/** EAS project id — required by `getExpoPushTokenAsync` to mint an Expo token. */
function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? (Constants as { easConfig?: { projectId?: string } }).easConfig?.projectId;
}

let registeredToken: string | null = null;

/**
 * Obtain the Expo push token and register it with the backend. Called after a
 * successful login. Idempotent (registering the same token is a no-op server
 * side). Swallows every failure — permission denied, no projectId, offline,
 * Expo Go on Android, running on web, etc.
 */
export async function registerPushToken(): Promise<void> {
  if (!isNative) return;
  try {
    // Need notification permission before a token is meaningful. The channel is
    // already created in initNotifications(); on Android 13+ the OS only shows
    // the token after a channel exists, which it does by now.
    const perm = await Notifications.getPermissionsAsync();
    let granted = perm.granted || perm.status === "granted";
    if (!granted && perm.canAskAgain) {
      const asked = await Notifications.requestPermissionsAsync();
      granted = asked.granted || asked.status === "granted";
    }
    if (!granted) return;

    const pid = projectId();
    if (!pid) return; // no EAS project id ⇒ can't mint an Expo token; skip safely.

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: pid });
    if (!token || token === registeredToken) return;

    await partnerService.registerPushToken(token, Platform.OS);
    registeredToken = token;
  } catch {
    // best-effort: never let push registration surface to the user.
  }
}

/** Forget the locally-cached token (call on sign-out so a re-login re-registers). */
export function resetPushRegistration(): void {
  registeredToken = null;
}

/** A notification we recognise as an incoming-offer push routes to the dashboard. */
function routeForResponse(response: Notifications.NotificationResponse | null): void {
  if (!response) return;
  const data = response.notification.request.content.data as
    | { url?: string; kind?: string }
    | undefined;
  // Prefer an explicit deep-link url if the server sent one; otherwise new-offer
  // notifications land on the dashboard (the live offer list + alert live there).
  const target = typeof data?.url === "string" && data.url ? data.url : "/(tabs)";
  try {
    router.replace(target as never);
  } catch {
    /* navigation not ready yet — ignore */
  }
}

/**
 * Set up notification-response deep-linking. Handles taps while the app is
 * running AND a cold start where the app was launched by tapping a push.
 * Returns a cleanup function. No-op on web.
 */
export function initPushDeepLinks(): () => void {
  if (!isNative) return () => {};

  // Cold start: the app was opened from a notification tap.
  Notifications.getLastNotificationResponseAsync()
    .then((response) => {
      if (response) routeForResponse(response);
    })
    .catch(() => {});

  const sub = Notifications.addNotificationResponseReceivedListener(routeForResponse);
  return () => {
    try {
      sub.remove();
    } catch {
      /* ignore */
    }
  };
}
