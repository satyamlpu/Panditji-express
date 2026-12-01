/**
 * notifications — the OS notification path for incoming bookings.
 *
 * This prepares the ground for remote push (FCM credentials come LATER) and
 * makes the local-notification path work today:
 *   • a high-importance Android channel (`booking-offers`) carrying the bundled
 *     custom chime + a vibration pattern, created at app init;
 *   • a runtime permission request (Android 13+ `POST_NOTIFICATIONS`);
 *   • `presentOfferNotification()` — fires a LOCAL notification on that channel
 *     right now (used when the app is NOT in the foreground; in the foreground
 *     the dashboard plays the in-app `expo-audio` alert instead, so we never
 *     double-alert).
 *
 * SDK 58 (expo-notifications) API used — confirmed against
 * https://docs.expo.dev/versions/v58.0.0/sdk/notifications/ :
 *   • `setNotificationChannelAsync(channelId, { name, importance, sound,
 *     vibrationPattern, enableVibrate, lightColor, lockscreenVisibility })`
 *     — `importance: AndroidImportance.MAX` (heads-up), `sound: 'offer-alert.wav'`
 *     (base filename only; the file ships via the `expo-notifications` config
 *     plugin `sounds` array in app.json).
 *   • `setNotificationHandler({ handleNotification })` — foreground policy. We
 *     set `shouldPlaySound: false` so a notification arriving while the app is
 *     open does not sound over the in-app audio alert.
 *   • `getPermissionsAsync()` / `requestPermissionsAsync()`.
 *   • `scheduleNotificationAsync({ content, trigger: { channelId } })` — present
 *     immediately on a specific Android channel.
 *
 * Limits (honest): custom channel sound + the bundled asset require a
 * development build (not Expo Go). Remote push needs FCM credentials, not yet
 * configured — only the channel and local path are wired here. On web this
 * module is a no-op.
 */
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
// Enums are re-exported from expo-notifications via `export *`, which the
// eslint `import/namespace` rule can't follow (tsc resolves them fine); a direct
// named import keeps both happy.
import { AndroidImportance, AndroidNotificationVisibility } from "expo-notifications";

export const OFFER_CHANNEL_ID = "booking-offers";

// Bundled via the expo-notifications config plugin `sounds` array (base filename
// only, per the SDK-58 docs).
const OFFER_SOUND = "offer-alert.wav";

// Mirrors the in-app vibration feel from useOfferArrival: two firm buzzes.
const OFFER_VIBRATION_PATTERN = [0, 450, 220, 450];

const isNative = Platform.OS === "ios" || Platform.OS === "android";

let initialized = false;

/**
 * Create the channel, set the foreground handler, and request permission.
 * Idempotent; safe to call on every launch. No-op on web.
 */
export async function initNotifications(): Promise<void> {
  if (!isNative || initialized) return;
  initialized = true;

  // Foreground: don't sound/alert over the in-app audio (we handle that path).
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });

  if (Platform.OS === "android") {
    try {
      await Notifications.setNotificationChannelAsync(OFFER_CHANNEL_ID, {
        name: "Booking offers",
        importance: AndroidImportance.MAX,
        sound: OFFER_SOUND,
        vibrationPattern: OFFER_VIBRATION_PATTERN,
        enableVibrate: true,
        lightColor: "#C1121F",
        lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
      });
    } catch {
      // channel creation is best-effort; a failure must not break app init
    }
  }

  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") {
      await Notifications.requestPermissionsAsync();
    }
  } catch {
    // permission flow is best-effort
  }
}

/**
 * Present a local "incoming booking" notification NOW on the offers channel.
 * Intended for when the app is not foregrounded; the channel supplies the
 * custom sound + vibration. No-op on web. Best-effort (never throws).
 */
export async function presentOfferNotification(title: string, body: string): Promise<void> {
  if (!isNative) return;
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        sound: OFFER_SOUND,
      },
      trigger:
        Platform.OS === "android" ? { channelId: OFFER_CHANNEL_ID } : null,
    });
  } catch {
    // best-effort
  }
}
