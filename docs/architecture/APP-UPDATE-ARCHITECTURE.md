# App Update & Release Architecture

How Pandit Ji Express ships changes to the Customer and Partner apps without an
unnecessary APK rebuild, and how it governs the updates that *do* need a new
binary. This document is the contract the mobile OTA client is built against.

> Status (2026-12-03): backend policy/config/flag API, website download routes,
> and this documentation are implemented. The in-app OTA client (expo-updates +
> update UI) and the CI publish pipeline are the next slice — see
> [OTA-UPDATE-GUIDE](../operations/OTA-UPDATE-GUIDE.md) and
> [APP-RELEASE-RUNBOOK](../operations/APP-RELEASE-RUNBOOK.md).

## 1. The four change classes

Every change falls into exactly one of these, and each ships differently:

| Class | Examples | Ships via | APK rebuild? |
|---|---|---|---|
| **A. Backend-only** | API logic, DB (additive), pricing rules | Vercel deploy | No |
| **B. Remote config** | Banners, support contact, announcements, feature *visibility*, maintenance | CRM → `setting` table → app polls `/public/app-config` + `/public/feature-flags` | No |
| **C. OTA-compatible mobile** | JS/TS, UI, business logic, translations, supported assets, bug fixes | `eas update` to the app's release channel; `expo-updates` downloads + applies at a safe boundary | No |
| **D. Native** | New native dependency, permission, SDK bump, runtime change | EAS Build → register in `app_release` → publish → users update the binary | Yes |

The platform's job is to keep as much as possible in A–C. Only class D needs a
store/APK update, gated by the native-update policy below.

## 2. Runtime version = the OTA safety fence

`expo-updates` must **never** deliver a JS bundle to an incompatible native
binary. We use a **fingerprint-free, explicit `runtimeVersion`** policy: the
native `runtimeVersion` is set in `app.json` and bumped **only** when a class-D
change lands. An `eas update` is delivered only to installs whose
`runtimeVersion` matches the published update's. So:

- Class C update → same `runtimeVersion` → delivered over the air.
- Class D build → new `runtimeVersion` → old installs do **not** receive it as
  OTA; instead the **native-update policy** tells them to download the new APK.

`app_release.runtime_version` records which runtime a given native release
carries, so the policy and the CRM can reason about compatibility.

## 3. Two independent update channels

```
            ┌─────────────────────────── OTA (class C) ───────────────────────────┐
            │  eas update --channel <production|preview>                            │
 developer ─┤                                                                       ├─> app applies at next safe restart
            │  expo-updates runtime (checkOnLaunch, downloads in background)         │
            └───────────────────────────────────────────────────────────────────────┘

            ┌───────────────────────── Native (class D) ──────────────────────────┐
 EAS Build ─┤  artifact → verify → register (draft) → publish → app_release         ├─> app reads GET /public/app-update-policy
            │  website /download/{customer,partner} serves the latest published     │    → optional / mandatory / none
            └───────────────────────────────────────────────────────────────────────┘
```

The two are **orthogonal**: OTA never crosses a runtime boundary; the native
policy only governs binary updates + maintenance. The backend
`/public/app-update-policy` endpoint is **not** involved in OTA delivery.

## 4. Backend surfaces (implemented)

All under `/api/v1`. App-facing endpoints are public (no auth) and **read-only**;
all writes are staff-gated + audited.

### App-facing (consumed by the apps)
- `GET /public/app-update-policy?app_type=&platform=&version=&build=` → `UpdatePolicy`:
  `update_required` (block), `update_available` (optional), `is_mandatory`,
  `maintenance` (+ EN/HI message), `latest_version/build`, `min_supported_version`,
  `download_url` / `store_url`, `runtime_version`, `size_bytes`, release notes.
  Decision logic in `app/services/app_update.py::evaluate_update_policy`
  (lenient semver compare; unknown client version never force-blocks).
- `GET /public/app-config?app_type=` → `AppConfig` (banners, support, announcement,
  payment/location *visibility* hints, feature_visibility, notices). **ETag**
  conditional (304 on no change). Typed + validated; a broken stored config
  degrades to safe defaults, never an empty screen.
- `GET /public/feature-flags?app_type=&platform=&version=` → resolved `{flags}`.
  Evaluated per client context (global enable, kill switch, app/platform gate,
  min-version, tester allow-list, % rollout). **Visibility only.**
- `GET /public/app-releases` → the `/download` feed (unchanged, enriched).

### Admin (CRM)
- `/admin/app-releases` CRUD **+** `POST /{id}/publish|unpublish|archive|rollback`
  and `POST /register-build` (CI hook: verified build → **draft**, never
  auto-published, never a null-URL publish).
- `/admin/app-config/{app_type}` GET/PUT, `/admin/app-maintenance/{app_type}`
  GET/PUT, `/admin/feature-flags` list / PUT `{name}` / DELETE `{name}`.

### Storage
- Remote config + flags reuse the existing **`setting`** key/value table
  (namespaced keys `app_config:*`, `app_maintenance:*`, `feature_flags`) — no new
  table. The only schema change is additive columns on `app_release` (migration
  `b7c8d9e0f1a2`, chained onto prod head `e9f2a1b3c4d7`; see
  [MIGRATION-SAFETY-b7c8d9e0f1a2](../operations/MIGRATION-SAFETY-b7c8d9e0f1a2.md)).

## 5. In-app update lifecycle (spec for the OTA client)

On launch and on foreground (never during a protected activity — see §6):

1. `expo-updates` checks the channel for a compatible OTA update.
2. In parallel, call `/public/app-update-policy` with the running version/build.
3. Resolve to one of: **maintenance** (show maintenance screen), **mandatory
   native** (blocking update screen → /download route), **optional native**
   (dismissible modal), **OTA** (download in background), or **none**.
4. OTA: download in background → verify → apply at the **next safe restart**.
5. Record update status/errors (telemetry); keep running on the last good bundle
   if the update service is unavailable.

Config + flags are fetched with ETag on foreground, cached as **last-known-good**
so the app works offline and degrades to safe defaults.

## 6. Protected activities — never force a reload during

OTA application and mandatory-update prompts are deferred while any of these is
active: payment checkout, booking creation, an active booking offer (partner),
partner navigation, an ongoing puja, live location tracking, or an auth
transaction. Updates apply only at safe lifecycle boundaries.

## 7. Trust & security boundaries

- Feature flags and config are **presentation only** — they never grant
  authorization. Every security-sensitive action (payments, payouts, role gates)
  stays server-authoritative on its own endpoint.
- Provider-activation flags (payments/push/maps) are **not** app feature flags;
  they live in backend env and are out of scope here.
- OTA authenticity: EAS Update serves signed manifests; **code signing** should
  be enabled before production OTA (see OTA-UPDATE-GUIDE §5). Runtime-version
  matching is enforced by `expo-updates`.
- Download URLs are never fabricated: a release with no verified artifact cannot
  be published and shows an honest "coming soon".
- EAS tokens / service-role keys are **never** shipped in the app or exposed to
  the CRM frontend.

## 8. Backward compatibility

- All `app_release` columns are additive; `is_active` remains the single "live"
  flag the publish/unpublish actions keep in sync with `status`.
- The policy endpoint tolerates unknown/missing client version (no false block).
- Backend deployments stay backward-compatible (additive fields, graceful
  missing-field handling); breaking DB changes use expand-and-contract.
