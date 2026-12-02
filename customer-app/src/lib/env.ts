/**
 * Client-safe runtime config + feature gates.
 *
 * Every native integration is credential-independent: with no key/flag the app
 * still runs and all existing flows keep working. These helpers are the single
 * place that decides whether a provider feature is "configured". `EXPO_PUBLIC_*`
 * vars are inlined into the JS bundle at build time (public config only — never
 * secrets), so they can be read directly here.
 */
import { Platform } from "react-native";

/** Google Maps Android key (public, package/SHA restricted). "" = unconfigured. */
export const GOOGLE_MAPS_ANDROID_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY ?? "";
export const GOOGLE_MAPS_IOS_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_IOS_KEY ?? "";

/** Razorpay publishable key id (public id, NOT the secret). "" = unconfigured. */
export const RAZORPAY_KEY_ID = process.env.EXPO_PUBLIC_RAZORPAY_KEY_ID ?? "";
export const RAZORPAY_BUSINESS_NAME =
  process.env.EXPO_PUBLIC_RAZORPAY_BUSINESS_NAME || "Pandit Ji Express";

/**
 * Whether a native Google map can render. react-native-maps has no web support,
 * and without a platform key the map would be blank — so we gate on both and
 * fall back to a clear placeholder + textual ETA elsewhere.
 */
export function mapsEnabled(): boolean {
  if (Platform.OS === "web") return false;
  if (Platform.OS === "android") return GOOGLE_MAPS_ANDROID_KEY.trim().length > 0;
  // iOS uses an Apple-maps provider by default (no key needed); a Google key is
  // optional there. We still require the module to be present (native builds).
  return true;
}

/**
 * Whether client-side Razorpay checkout can be attempted. Requires a key id and
 * a native platform (the WebView checkout does not run on web export). The
 * backend remains the source of truth — a true here only means "try the real
 * flow"; when false we use the sandbox mock-payment path.
 */
export function razorpayEnabled(): boolean {
  if (Platform.OS === "web") return false;
  return RAZORPAY_KEY_ID.trim().length > 0;
}
