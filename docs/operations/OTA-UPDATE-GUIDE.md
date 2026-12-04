# OTA Update Guide (EAS Update)

How developers ship over-the-air updates to the Customer and Partner apps, and
when a change instead needs a new native build. Target runtime: **Expo SDK 58 /
React Native 0.88** (verify against the installed SDK before changing config).

> The in-app `expo-updates` client is the next implementation slice. This guide
> is the spec + operator reference for it.

## 1. Can this change go OTA?

**Yes (class C)** — JS/TS, UI, business logic, translations, supported assets,
bug fixes, perf. **No (class D, needs a build)** — new native dependency,
permission, config plugin, SDK bump, or anything that changes `runtimeVersion`.
When unsure, assume D.

## 2. One-time setup (per app, `customer-app/` and `pandit-app/`)

1. `npx expo install expo-updates`
2. In `app.json` under `expo`:
   ```jsonc
   "runtimeVersion": "1.0.0",          // bump ONLY on a class-D change
   "updates": {
     "url": "https://u.expo.dev/6cef0738-6a0e-4053-b7b4-26b6f7be3f85", // customer projectId
     "enabled": true,
     "checkAutomatically": "ON_LOAD",
     "fallbackToCacheTimeout": 0        // never block launch on the network
   }
   ```
   (Partner app uses its own `projectId` / update URL.)
3. Keep `owner` and `projectId` as-is — **preserve application identifiers and
   signing credentials.**

## 3. Channels

- `preview` channel ← `preview` build profile (internal testing APK).
- `production` channel ← `production` build profile (store/AAB).
- `development` ← dev client only.

Publish to the testing channel first, verify on an installed build, then promote.

## 4. Publishing an OTA update

```bash
# from customer-app/ or pandit-app/
eas update --channel preview     --message "fix: booking list empty state"
# after verification on an installed preview build:
eas update --channel production  --message "fix: booking list empty state"
```

The update is delivered **only** to installs whose `runtimeVersion` matches.
Verify OTA on an **actual installed native build**, not a web export.

## 5. Code signing (before production OTA)

Enable EAS Update code signing so the app rejects a tampered manifest:
```bash
npx expo-updates codesigning:generate ...   # generates a key pair
npx expo-updates codesigning:configure ...   # wires the public key into the app
```
The private key stays in CI/secret storage — never in the repo or the app.
(Credential step — owner-run. Until then, EAS still serves TLS-signed manifests.)

## 6. When a native build is required (class D)

```bash
# bump runtimeVersion + versionCode/buildNumber first (preserve package IDs/signing)
eas build -p android --profile preview      # installable APK (versionCode 2)
eas build -p android --profile production    # AAB (autoIncrement)
```
Then verify, register the artifact (`register-build`), publish (runbook §2). Old
installs do **not** get the new runtime over the air — the native-update policy
routes them to `/download/{customer,partner}`.

## 7. Rollback & recovery

- **OTA rollback**: `eas update:republish` a previous known-good update to the
  channel (or `eas channel:edit` to point at an older branch). The app applies
  it at the next safe restart; a failed download keeps the last good bundle.
- **Native rollback**: use the CRM rollback action (runbook §3).

## 8. Lifecycle rules (client)

- Check on launch + foreground; download in background; apply at the next safe
  restart; **never** mid payment/booking/offer/navigation/puja/tracking/auth.
- Record update status + errors. Keep running on the last valid compatible
  bundle if the update service is unavailable.

## 9. Quotas & cost

EAS Update is billed by the Expo plan (monthly active users + bandwidth for
manifests/assets). Keep OTA asset payloads small; most updates are JS-only and
cheap. Review the plan's included MAU/bandwidth before a large rollout. **Do not
purchase additional services without approval.**
