# Panditji Express — Google Play Store release preparation

Prep package for submitting both Android apps to Google Play. **Nothing here submits to Play or
starts a public rollout** — AABs are built as controlled artifacts, and Play upload is a gated,
owner-driven step. No signing keys are regenerated or exported. No paid services.

## Apps

| | Customer | Partner |
|---|---|---|
| Package | `com.panditjiexpress.customer` | `com.panditjiexpress.partner` |
| Stack | Expo SDK 58, React Native 0.88.1 | same |
| versionName | 1.0.1 | 1.0.1 |
| Play AAB versionCode | **5** | **5** |

## Contents

- `compat-audit.md` — Play compatibility/compliance audit (target/compile/min SDK, 16 KB page size, 64-bit, AAB, permissions, billing, account deletion). Fixable-in-code vs owner/Play-Console items.
- `data-safety-customer.md`, `data-safety-partner.md` — Google Data Safety worksheets, grounded in code with file citations.
- `permissions-report.md` — every Android permission, justification, and Play-policy implication (background location, foreground service, notifications).
- `payments-policy.md` — Razorpay vs Google Play Billing position for in-person physical services.
- `store-listing-customer.md`, `store-listing-partner.md` — listing content, English + Hindi.
- `graphic-assets.md` + `assets/` — 512×512 hi-res icons (generated); feature graphic + screenshots flagged.
- `aab-build-evidence.md` — the actual AAB build IDs, versionCode, package id, signing cert, SHA-256, size (appended when the EAS builds finish).

## Versioning

- `android.versionCode` set to **5** in both `app.json` (was 3; the public website APK is build **4**).
  5 > 4, so the Play build strictly exceeds the distributed APK. versionName stays `1.0.1`.
- `eas.json` `production` profile `autoIncrement` turned **off** so the AAB versionCode is
  deterministic (exactly 5), not bumped per build.
- No Play upload has ever occurred, so there is no prior Play versionCode to exceed. **Owner to
  confirm** in Play Console that no higher versionCode was uploaded before enabling the track.

## Signing — three distinct certificates (do not conflate)

1. **Play app-signing key** — held by Google (Play App Signing). Signs what users install. Enroll in
   Play Console; Google manages it. Not in this repo.
2. **Upload key** — the EAS-managed Android keystore used to sign the uploaded AAB. Already exists
   on EAS (`eas build` reused "remote Android credentials"); **never regenerated or exported here.**
3. **OTA code-signing certificate** — `customer-app/certs/certificate.pem` and
   `pandit-app/certs/certificate.pem`, used by the self-hosted expo-updates pipeline to sign OTA
   manifests. Per-app and **different** from each other and from the above. Unrelated to Play.

## Distribution channels (CRM)

The `app_release` model now carries a `distribution` field: `website_apk` | `play_store` | `ota`.
The public website `/download` feed and the native update policy surface **only** `website_apk`
rows, so Play AABs (`play_store`) and OTA records never appear as a sideloadable APK. See the
backend migration `c1d2e3f4a5b6_app_release_distribution` and `playstore-release.yml`.

## CI/CD

`.github/workflows/playstore-release.yml` (manual `workflow_dispatch`, `production-release`
environment gate): builds the AAB, verifies package id + versionCode (> 4) + V2/V3 signing via
bundletool, archives the `.aab` on a **draft** GitHub Release (controlled, not the public APK),
and registers a `play_store` **draft** in the CRM. Play `internal`-track submit is an opt-in,
fail-closed step (requires an owner-provided Play service account in EAS; never production).

## Known fixable-in-code items (see compat-audit.md / permissions-report.md)

Done in this package: versionCode, deterministic AAB profile, CRM channel separation, Play CI
workflow, public account-deletion page (`/account-deletion`), Play listing content, 512 icons.

Still recommended (mobile, flagged — not changed blind): drop `RECORD_AUDIO` from the partner app
(expo-audio `recordAudioAndroid: false`), add the in-app prominent-disclosure dialog before the
partner app requests background location, and add an in-app "Delete account" action wired to a
backend deletion endpoint.

## Owner / Play-Console-only (cannot be automated here)

Developer identity verification; closed-testing track (new personal accounts: ~12 testers × 14
days); background-location declaration + demo video for the partner app; Data Safety form
submission; Play App Signing enrollment; content rating questionnaire; and the final production
rollout decision.
