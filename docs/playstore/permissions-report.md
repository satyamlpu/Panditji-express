# Android permissions report — Pandit Ji Express apps

Grounded in the Expo config of each app as of 2026-12-09. The apps use Expo
Continuous Native Generation (CNG): most Android permissions are **injected by
config plugins** rather than listed explicitly, so the final
`AndroidManifest.xml` is not committed. Where a permission is injected, the
evidence is the plugin + its flags in `app.config.js` / `app.json`. Verify the
final merged manifest from an EAS build / `expo prebuild` output before release.

Legend: **[explicit]** listed in `app.json`; **[plugin]** injected by a config
plugin; **[implicit]** added automatically by a dependency (e.g. INTERNET).

---

## Customer app (`com.panditjiexpress.customer`)

Explicit `android.permissions` in `app.json`: **none declared.**
Plugins (`app.json` + `app.config.js`): `expo-router`, `expo-secure-store`,
`@sentry/react-native`, `expo-status-bar`, `expo-location` (when-in-use only),
`expo-notifications`, `react-native-maps`.

| Permission | Source | Why (code evidence) | Play policy implication |
|---|---|---|---|
| `INTERNET` / `ACCESS_NETWORK_STATE` | [implicit] RN/Expo | API calls over HTTPS (`src/lib/api.ts`), offline banner (`src/lib/net.ts`) | Standard; no special review |
| `ACCESS_FINE_LOCATION` + `ACCESS_COARSE_LOCATION` | [plugin] expo-location | One-time foreground fix for nearby-Pandit discovery + puja address (`src/lib/location.ts`, `requestForegroundPermissionsAsync`/`getCurrentPositionAsync`). Config sets only `locationWhenInUsePermission`. | Foreground location — allowed with in-context rationale. **No** background location here. Must complete the Location permissions declaration (foreground use + purpose) in Play Console. |
| `POST_NOTIFICATIONS` | [plugin] expo-notifications | Booking-update push (`src/lib/notifications.tsx`, Android 13+ runtime prompt) | Runtime permission (Android 13+); declare notification use. No special review. |
| `VIBRATE` | [plugin] expo-notifications | Notification vibration | Normal permission. |
| `RECEIVE_BOOT_COMPLETED` / `WAKE_LOCK` | [plugin] expo-notifications (possible) | Notification scheduling/delivery | Normal; confirm in merged manifest. |

Customer app declares **no** background location, **no** foreground service.
`react-native-maps` is linked but renders a placeholder unless a Maps key is set
(`src/lib/env.ts` `mapsEnabled()`).

---

## Partner app (`com.panditjiexpress.partner`)

Explicit `android.permissions` in `app.json`:
`android.permission.POST_NOTIFICATIONS`, `android.permission.VIBRATE`.
Plugins: `expo-router`, `expo-secure-store`, `@sentry/react-native`,
`expo-status-bar`, `expo-audio` (`enableBackgroundPlayback: false`,
`recordAudioAndroid: false`), `expo-notifications` (custom `offer_alert.wav`
sound), **`expo-image-picker` (`microphonePermission: false`)**, plus
`expo-location` (background enabled) and `react-native-maps` added in
`app.config.js`.

> **RECORD_AUDIO removed — corrected root cause (2026-12-09).** The vc6 AAB was
> inspected and *still* declared `android.permission.RECORD_AUDIO` despite the
> `expo-audio` `recordAudioAndroid: false` flag. Empirical manifest analysis
> showed the real source is **`expo-image-picker`** (auto-linked; used for KYC /
> verification-document capture), which injects both `RECORD_AUDIO` and `CAMERA`
> by default for its video-capture capability. The partner app only *captures
> photos* (no video) and only *plays* audio (`createAudioPlayer`,
> `src/lib/offerAlert.ts`) — it never records. The fix configures
> `expo-image-picker` with `microphonePermission: false`, which both skips the
> add and emits `<uses-permission android:name="…RECORD_AUDIO"
> tools:node="remove"/>` so no transitive dependency can re-introduce it, while
> keeping `CAMERA` for photo capture. The `expo-audio` `recordAudioAndroid:
> false` flag is retained as defence-in-depth. **Re-verify `RECORD_AUDIO` is
> absent in the rebuilt AAB manifest** (rebuild `b995729f`, versionCode 6). The
> customer app is unaffected — it has no `expo-image-picker` dependency and its
> vc6 AAB manifest already contains no `RECORD_AUDIO` / `CAMERA`.

| Permission | Source | Why (code evidence) | Play policy implication |
|---|---|---|---|
| `INTERNET` / `ACCESS_NETWORK_STATE` | [implicit] | API over HTTPS; offline banner | Standard |
| `ACCESS_FINE_LOCATION` + `ACCESS_COARSE_LOCATION` | [plugin] expo-location | Foreground live tracking during active booking (`src/lib/locationTracking.ts`, `watchPositionAsync` High accuracy) + base coords at onboarding | Foreground location declaration required |
| **`ACCESS_BACKGROUND_LOCATION`** | [plugin] expo-location (`isAndroidBackgroundLocationEnabled: true`, `app.config.js`) | Opt-in background location **only while on the way to an active booking** (`startLocationUpdatesAsync` + `TaskManager`, separate `requestBackgroundPermissionsAsync` grant). Backend rejects pings outside an active booking (409, `routers/pandit.py:331`). | **High-scrutiny.** Requires: prominent in-app disclosure before the always-allow prompt; a Play Console **background location declaration form**; a justification video; and demonstrable core-feature need. See checklist below. |
| **`FOREGROUND_SERVICE`** + **`FOREGROUND_SERVICE_LOCATION`** | [plugin] expo-location (`isAndroidForegroundServiceEnabled: true`) | Android foreground service powering background location with a persistent notification ("Sharing your live location", `locationTracking.ts`) | Android 14+ requires the typed `FOREGROUND_SERVICE_LOCATION` permission and a declared FGS type; Play requires a foreground-service-use declaration matching the location use case. |
| `POST_NOTIFICATIONS` | [explicit] | New-offer pushes + the FGS/tracking notifications (`src/lib/push.ts`, `src/lib/notifications.ts`) | Runtime permission (Android 13+). Declare. |
| `VIBRATE` | [explicit] | Offer alert vibration (`src/lib/offerAlert.ts`) | Normal |
| `WAKE_LOCK` / `RECEIVE_BOOT_COMPLETED` | [plugin] expo-notifications / expo-location | Delivery + background updates | Confirm in merged manifest |
| iOS equivalent — `UIBackgroundModes: location` | [plugin] expo-location (`isIosBackgroundLocationEnabled: true`) | Same background ETA use; App Store, not Play, but noted for parity | — |

---

## Background location — Play review checklist (Partner app)

Google Play's Location Permissions policy (background location) requires, before
approval:

1. **Prominent in-app disclosure** shown *before* the system always-allow
   prompt, naming the app, that location is collected in the background, and the
   purpose ("share your live ETA with the customer while you travel to an active
   booking"). **IMPLEMENTED (2026-12-09).** `BackgroundLocationDisclosure`
   (`src/components/BackgroundLocationDisclosure.tsx`) is a dedicated in-app
   modal stating what/when (incl. background & screen-off)/why/how-to-disable;
   `startJobTracking` only calls `requestBackgroundPermissionsAsync` after this
   modal returns an explicit Allow (`src/lib/locationTracking.ts`,
   `confirmBackground` gate — covered by
   `src/lib/__tests__/bg-location-consent.test.ts`). The OS permission string
   (`locationAlwaysAndWhenInUsePermission`) remains as the secondary layer.
2. **Play Console Location declaration** — select background use, describe the
   core feature, and confirm it is the minimum needed. Evidence that background
   is opt-in and booking-scoped (409 gate) supports the "core feature" case.
3. **Justification video** (typical Google request) showing the feature and the
   disclosure flow.
4. **Foreground-service declaration** matching `FOREGROUND_SERVICE_LOCATION`.
5. Ensure the privacy policy covers background location (the live
   `/privacy-policy` page mentions location but was not confirmed to cover
   background use — **NEEDS OWNER CONFIRMATION**).

## Verification note
Permissions marked **[plugin]** / **[implicit]** are inferred from the Expo
config plugins and SDK behaviour, not from a committed `AndroidManifest.xml`
(none exists in the repo — CNG). Run `npx expo prebuild -p android` or inspect an
EAS build artifact to confirm the exact merged permission set before submission.

## Policy sources
- Google Play — Location permissions (background location): <https://support.google.com/googleplay/android-developer/answer/9799150> (seen 2026-12-09).
- Google Play — Foreground services policy: <https://support.google.com/googleplay/android-developer/answer/13392821> (seen 2026-12-09).
- Android `FOREGROUND_SERVICE_LOCATION` (Android 14+): <https://developer.android.com/develop/background-work/services/fgs/service-types> (seen 2026-12-09).
