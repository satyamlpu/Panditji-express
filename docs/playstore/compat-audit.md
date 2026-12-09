# Google Play Store Submission Readiness Audit

**Apps audited**

| App | Android package | versionName | versionCode (AAB) |
|---|---|---|---|
| `customer-app` — "Pandit Ji Express" | `com.panditjiexpress.customer` | 1.0.1 | 5 |
| `pandit-app` — "Pandit Ji Partner" | `com.panditjiexpress.partner` | 1.0.1 | 5 |

**Stack (verified from repo):** Expo SDK 58 (`sdkVersion: '58.0.0'`), React Native 0.88.1, React 19.3.0, `expo-updates ~58.0.23` (self-hosted OTA). EAS-managed Android keystores already exist (key regeneration is explicitly out of scope).

**Audit date:** 2026-12-09. Read-only; no code was modified and no git commands were run.

---

## 1. Effective Android build configuration (Expo SDK 58)

Resolved from the installed Expo gradle plugin
`pandit-app/node_modules/expo-modules-autolinking/android/expo-gradle-plugin/expo-autolinking-plugin/.../ExpoRootProjectPlugin.kt` (lines 204–207), which are the shipped SDK 58 defaults, and confirmed against the SDK 58 docs:

| Property | SDK 58 default | Android version |
|---|---|---|
| `minSdkVersion` | **24** | Android 7.0 |
| `compileSdkVersion` | **37** | — |
| `targetSdkVersion` | **36** | Android 16 |
| `buildToolsVersion` | 37.0.0 | — |

Source: [docs.expo.dev/versions/v58.0.0](https://docs.expo.dev/versions/v58.0.0/) (seen 2026-12-09) + the installed `ExpoRootProjectPlugin.kt`. No `expo-build-properties` override is present in either app, so these defaults apply.

### Resolved Android permissions (`npx expo config --type public`)

**customer-app:** `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION` (from `expo-location` plugin). `INTERNET` is added by React Native by default. **`POST_NOTIFICATIONS`** is not in `app.json` but is merged into the final manifest from the `expo-notifications` module manifest (`node_modules/expo-notifications/android/src/main/AndroidManifest.xml`), so the built app does declare it.

**pandit-app:** `POST_NOTIFICATIONS`, `VIBRATE` (explicit in `app.json`), **`RECORD_AUDIO` + `MODIFY_AUDIO_SETTINGS`** (injected by the `expo-audio` plugin — see finding P1), `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`, `RECEIVE_BOOT_COMPLETED`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION` (from `expo-location` with background flags).

---

## 2. Requirements table

| Requirement | Current app state (repo) | Status | Exact fix / action |
|---|---|---|---|
| **Target API level** — new apps & updates must target **API 36 / Android 16** (deadline Aug 31 2026, now passed) | SDK 58 → `targetSdkVersion 36` for both apps (`ExpoRootProjectPlugin.kt`) | **OK** | None. Compliant. Don't add an `expo-build-properties` override lowering it. |
| **64-bit (arm64-v8a)** required | EAS cloud AAB; no ABI filter in config | **OK** | EAS release AABs include `arm64-v8a` (+ `x86_64`); satisfies the 64-bit rule. |
| **Android App Bundle (.aab)** for new submissions | `eas.json` → `production` profile `android.buildType: "app-bundle"` (both apps) | **OK** | Build & upload with `--profile production`. (`preview`/`production-apk` emit APKs for sideload only.) |
| **Play App Signing** (Play holds the app-signing key; you hold the upload key) | EAS-managed keystore exists (= upload key) | **OWNER-ACTION** | Enroll app in Play App Signing at first upload (default for new apps). See cert note below — three distinct certs. |
| **16 KB native page-size support** (new apps/updates targeting Android 15+; update-block from Feb 1 2027) | RN 0.88.1 + Hermes; native libs from `react-native-maps`, `expo-*`, `@sentry/react-native` | **FIXABLE-IN-CODE / verify** | RN core & Hermes are 16 KB-aligned on 64-bit since RN 0.77/0.81; 0.88 inherits this. **Verify** third-party `.so`s with APK Analyzer / `check_elf_alignment.sh` on a release AAB; bump any non-aligned lib. See finding 16K. |
| **Android 13+ `POST_NOTIFICATIONS` runtime permission** | pandit: explicit in `app.json`. customer: merged from `expo-notifications` manifest | **OK** | None for the manifest. Ensure the app requests it at runtime before posting notifications (expo-notifications `requestPermissionsAsync`). |
| **Background location policy** (pandit-app) — permission-declaration form + video + in-app prominent disclosure + privacy policy | `ACCESS_BACKGROUND_LOCATION` + `FOREGROUND_SERVICE_LOCATION` declared; `pandit-app/src/lib/locationTracking.ts` requests background perm relying on OS rationale strings only — **no in-app prominent-disclosure dialog** before the request | **FIXABLE-IN-CODE + OWNER-ACTION** | Add an in-app prominent-disclosure screen (Accept/Deny) shown *before* `requestBackgroundPermissionsAsync()`. Owner then submits the Play permissions-declaration form + screen-recorded demo. See finding BGL. |
| **Account deletion** — in-app path **and** web URL required for apps with accounts | Both apps have phone-login accounts (`login.tsx`); **no** in-app "delete account" in either `profile.tsx`; web has `privacy-policy` but **no** account-deletion page | **FIXABLE-IN-CODE + OWNER-ACTION** | Add in-app "Delete account" action calling a backend delete endpoint; add a public web deletion page (e.g. `/account-deletion`); enter that URL in the Data safety form. See finding DEL. |
| **Data safety form** | Not a repo artifact | **OWNER-ACTION** | Complete in Play Console: declare location (fore/background), notifications, phone number/account data, payment handling, and — if `RECORD_AUDIO` stays — microphone. Must match the manifest. |
| **Developer verification / closed testing** for new personal accounts | Not a repo artifact | **OWNER-ACTION** | Personal accounts created after 2023-11-13 must run closed testing with **≥12 testers for 14 continuous days** before production (the old "20 testers" figure was lowered to 12). Plus developer identity verification. See finding TEST. |
| **Google Play Billing** applicability | Payments via Razorpay WebView hosted checkout (`customer-app/src/components/RazorpayCheckout.tsx`); services are in-person physical puja bookings | **OK (owner confirm)** | Physical/in-person services are exempt from Play's billing mandate — Razorpay is allowed. Condition: the app must sell **no digital-only** goods. See finding PAY. |
| **Privacy policy** link in listing & app | Web `privacy-policy` page exists (`frontend/src/app/(site)/privacy-policy/page.tsx`) | **OWNER-ACTION** | Add the privacy-policy URL in Play Console; it is also required in-app for the background-location review. |

---

## 3. Technically fixable now (code / config)

Concrete changes, with file paths. (This audit does not apply them.)

- **P1 — Drop the microphone permission from pandit-app.** `expo-audio` injects `RECORD_AUDIO` **by default** (`node_modules/expo-audio/plugin/src/withAudio.ts`: `recordAudioAndroid = true`). The app only *plays* an alert sound (`enableBackgroundPlayback: false`, no recording), so `RECORD_AUDIO` is unnecessary and triggers sensitive-permission scrutiny + a Data safety "Audio/microphone" declaration. Fix in `pandit-app/app.json` plugin entry:
  ```jsonc
  ["expo-audio", { "enableBackgroundPlayback": false, "recordAudioAndroid": false }]
  ```
  (Leaves only `MODIFY_AUDIO_SETTINGS`, which is benign.)

- **BGL — In-app prominent disclosure for background location** (`pandit-app/src/lib/locationTracking.ts`, ~lines 214–224). Today it goes straight to `requestBackgroundPermissionsAsync()` and relies on the config-plugin rationale strings. Google requires an in-app disclosure dialog naming background collection and its purpose, with explicit Accept/Deny, shown *before* the OS prompt. Add that gate.

- **DEL — In-app account deletion.** No delete action in `customer-app/src/app/(tabs)/profile.tsx` or `pandit-app/src/app/(tabs)/profile.tsx`. Add a "Delete account" control wired to a backend deletion endpoint (none found in `backend/` for user self-deletion). Pair with the web deletion page (below).

- **Account-deletion web page.** `frontend/src/app/(site)/` has `privacy-policy` but no deletion route. Add e.g. `frontend/src/app/(site)/account-deletion/page.tsx` so the Data safety form can cite a functional web URL.

- **16K — Verify native-lib alignment.** Build a release AAB and run Google's `check_elf_alignment.sh` (or APK Analyzer) over `react-native-maps`, `@sentry/react-native`, and the `expo-*` modules' `.so` files; bump any lib not 16 KB-aligned. RN 0.88 core/Hermes are already aligned on 64-bit.

- **Minor:** Sentry org/project not configured (`@sentry/react-native/expo … Missing config for organization, project`) — not a Play blocker, but symbolication relies on env vars at build time. Optional.

---

## 4. Owner / Play Console only

Items that cannot be resolved in the repo:

- **Developer identity verification** — complete Google's developer account verification (D-U-N-S for org accounts; identity/D.O.B/address checks for personal accounts).
- **Closed testing track** — if the publishing account is a personal account created after 2023-11-13: run closed testing with **≥12 testers opted in for 14 continuous days** before requesting production access. Applies per app, so both apps separately. (Organization accounts with a D-U-N-S number are exempt.)
- **Background location review (pandit-app)** — submit the permissions-declaration form, a screen-recorded demo showing the in-app disclosure → feature → enablement, and ensure the privacy policy is live in Console and in-app. Expect manual review; approval gates updates once background location ships.
- **Data safety form** — declare all collected/shared data and the account-deletion web URL; must match the final manifest (re-check after the P1 microphone fix).
- **Play App Signing enrollment** — opt in at first upload.
- **Privacy decisions** — confirm the payment-data handling disclosure for Razorpay and the scope of location sharing between pandit and customer.
- **Store listing assets** — icon, feature graphic, screenshots, content rating questionnaire, target-audience declaration (not in repo).

---

## 5. Three different certificates (do not conflate)

1. **Play app-signing certificate** — held by Google under Play App Signing; signs the APKs delivered to devices. Managed by Google after enrollment.
2. **Upload certificate / key** — the EAS-managed Android keystore; signs the AAB you upload. Already exists (do not regenerate).
3. **OTA code-signing certificate** — `customer-app/certs/certificate.pem` and `pandit-app/certs/certificate.pem` (referenced by `updates.codeSigningCertificate` in each `app.json`, alg `rsa-v1_5-sha256`). Signs self-hosted `expo-updates` OTA bundles only; unrelated to Play signing. Play's policy requires OTA updates to not materially change app behavior/permissions beyond the reviewed binary.

---

## 6. Sources (all seen 2026-12-09)

- Target API level: [support.google.com/.../11926878](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en) · [developer.android.com/google/play/requirements/target-sdk](https://developer.android.com/google/play/requirements/target-sdk)
- 16 KB page size: [android-developers.googleblog.com 2025/05](https://android-developers.googleblog.com/2025/05/prepare-play-apps-for-devices-with-16kb-page-size.html?hl=en) · [developer.android.com/guide/practices/page-sizes](https://developer.android.com/guide/practices/page-sizes?hl=en) · [expo/fyi android-16kb-page-sizes](https://github.com/expo/fyi/blob/main/android-16kb-page-sizes.md) · RN status: [reactnative.dev/blog 0.81](https://reactnative.dev/blog/2025/08/12/react-native-0.81), [reactnative.dev/blog 0.88](https://reactnative.dev/blog/2026/10/19/react-native-0.88)
- Account deletion: [support.google.com/.../13327111](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en)
- Background location: [support.google.com/.../9799150](https://support.google.com/googleplay/android-developer/answer/9799150?hl=en)
- Closed testing (12 testers / 14 days): [support.google.com/.../14151465](https://support.google.com/googleplay/android-developer/answer/14151465) · [androidauthority.com 3510580](https://www.androidauthority.com/google-play-app-testing-requirement-3510580)
- Play Billing physical-services exemption: [support.google.com/.../9858738](https://support.google.com/googleplay/android-developer/answer/9858738?hl=en) · [support.google.com/.../10281818](https://support.google.com/googleplay/android-developer/answer/10281818?hl=en)
- Expo SDK 58 defaults: [docs.expo.dev/versions/v58.0.0](https://docs.expo.dev/versions/v58.0.0/) + installed `ExpoRootProjectPlugin.kt`

**Unverified / caveats:** Google's current page states a **Feb 1 2027** 16 KB update-block, while the May 2025 blog cited **Nov 1 2025** for new apps/updates targeting Android 15+ — treat Feb 1 2027 as the live hard-block but assume new submissions are checked now. Explicit per-field 16 KB alignment of RN 0.88's Hermes artifacts and the bundled third-party `.so`s is **not independently verified here** — confirm against a built AAB. Reported 32-bit (armeabi-v7a) RN alignment issues are moot for Play (64-bit requirement) but relevant if a 32-bit split ships.
