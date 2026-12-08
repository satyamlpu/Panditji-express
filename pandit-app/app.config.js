/**
 * Dynamic Expo config.
 *
 * `app.json` stays the static base; this file layers in the credential-dependent
 * native integrations ONLY when their client-safe config is actually present, so
 * the app builds and runs with NO Maps key and NO Firebase file (disabled-safe).
 *
 * Expo reads `app.json` and passes it in as `config`; whatever we return here is
 * the final config.
 *
 * Client-safe inputs (never secrets):
 *   • EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY — public Android Maps key. Absent ⇒
 *     the react-native-maps plugin is omitted and the app shows a "Map
 *     unavailable" placeholder (Navigate link + text ETA still work).
 *   • google-services.json — FCM file for Android push. Referenced ONLY when the
 *     file exists on disk, so a build without FCM credentials is unaffected.
 */
const fs = require("fs");
const path = require("path");

module.exports = ({ config }) => {
  const plugins = [...(config.plugins ?? [])];

  // expo-location — foreground live-ETA sharing, plus opt-in background updates
  // while on the way to an active booking. The background flags add the native
  // entitlements (iOS UIBackgroundModes: location; Android foreground-service +
  // ACCESS_BACKGROUND_LOCATION); at runtime everything is still gated behind the
  // user's permission grant.
  plugins.push([
    "expo-location",
    {
      locationWhenInUsePermission:
        "Pandit Ji Partner uses your location to share your live ETA with the customer during an active booking.",
      locationAlwaysAndWhenInUsePermission:
        "Pandit Ji Partner updates your live location in the background only while you are on the way to an active booking, so the customer can track your arrival.",
      isIosBackgroundLocationEnabled: true,
      isAndroidBackgroundLocationEnabled: true,
      isAndroidForegroundServiceEnabled: true,
    },
  ]);

  // react-native-maps (Google provider on Android) — added only when a public
  // Android Maps key is configured. Without it the native module is still linked
  // (iOS uses Apple Maps with no key); the app simply shows the placeholder.
  const androidMapsKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY;
  if (androidMapsKey) {
    plugins.push(["react-native-maps", { androidGoogleMapsApiKey: androidMapsKey }]);
  }

  const next = { ...config, plugins };

  // Firebase (FCM) prep: reference google-services.json only when present.
  // Honor the EAS file-type env var (GOOGLE_SERVICES_JSON) first — that is how
  // the file is supplied securely during EAS Cloud Build (it materializes to a
  // temp path outside the project) — then fall back to a local file. Absent ⇒
  // no-op, so a build without FCM credentials is unaffected.
  const googleServices =
    process.env.GOOGLE_SERVICES_JSON || path.join(__dirname, "google-services.json");
  if (fs.existsSync(googleServices)) {
    next.android = { ...(next.android ?? {}), googleServicesFile: googleServices };
  }

  // Self-hosted OTA: app.json carries the production manifest URL. For local or
  // isolated-backend development, EXPO_PUBLIC_OTA_UPDATE_URL repoints the client
  // at a test backend (e.g. http://10.0.2.2:8099/api/v1/updates/partner/manifest
  // from the Android emulator) WITHOUT editing the committed config. The channel
  // still comes from the EAS build profile (expo-updates sends expo-channel-name).
  const otaUpdateUrl = process.env.EXPO_PUBLIC_OTA_UPDATE_URL || "";
  if (otaUpdateUrl) {
    next.updates = { ...(next.updates ?? {}), url: otaUpdateUrl };
  }

  return next;
};
