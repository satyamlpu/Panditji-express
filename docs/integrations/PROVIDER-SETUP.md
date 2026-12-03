# Provider Setup & Environment Variable Matrix — Phase 02

_You configure credentials securely in the relevant dashboards; I never handle secret values. Backend secrets → **Vercel env** (project `panditji-express2`, Production). Client-safe values → **EAS env / `app.json` extra** as `EXPO_PUBLIC_*` (these ship inside the app — never put a secret here). **Missing credential ⇒ the integration stays disabled via its feature flag; unrelated features keep working.** Nothing paid is activated by me._

Var names below are grounded in `backend/app/core/config.py` (existing) + what Phase-02 adds (marked **NEW**).

## 1. Razorpay (Track D — payments)
**Dashboard:** Razorpay Dashboard → Settings → API Keys (use **Test Mode** first) → generate Key ID + Secret. Webhooks → add endpoint `https://panditji-express2.vercel.app/api/v1/mp/webhooks/razorpay` (**NEW**), select **`payment.captured`** and **`order.paid`** (the events `handle_webhook` records/acts on — see `_PAID_EVENTS`); `payment.failed` is optional (logged-and-ignored), and refunds are admin-initiated server-side, **not** via webhook. Set a webhook secret.

| Var | Where | Value |
|---|---|---|
| `PAYMENT_PROVIDER` | Vercel | `razorpay` (default `mock`; keeps mock until set) |
| `RAZORPAY_KEY_ID` | Vercel | test key id |
| `RAZORPAY_KEY_SECRET` | Vercel | test key secret |
| `RAZORPAY_WEBHOOK_SECRET` **NEW** | Vercel | webhook secret (distinct from `PAYMENT_WEBHOOK_SECRET`) |
| `PLATFORM_COMMISSION_PERCENT` / `GATEWAY_FEE_PERCENT` | Vercel | already set (15 / 2) — unchanged |
| `EXPO_PUBLIC_RAZORPAY_KEY_ID` **NEW** | EAS/app.json | **public** test Key ID only (checkout needs it; never the secret) |

Keep **Test Mode** until you explicitly approve live activation. No real payouts.

## 2. Google Maps Platform (Track E — maps/geo/routing)
**Dashboard:** Google Cloud Console → enable **Maps SDK for Android**, **Maps SDK for iOS**, **Places API**, **Geocoding API**, **Routes API** → create keys → **restrict** each (Android key → package `com.panditjiexpress.customer` + SHA-1; iOS key → bundle id; server key → **API restriction** (Geocoding + Routes only) — **not IP restriction**, because the backend calls Google from Vercel serverless functions whose egress IPs are dynamic; IP allow-listing is viable only on Vercel Enterprise static-IP egress) → set **quotas/budgets**.

**EAS signing SHA-1** (for the Android key restriction, from the current release keystore — confirm against `eas credentials -p android` before registering): customer `com.panditjiexpress.customer` = `F8:4D:A1:02:27:18:16:15:BE:78:3C:83:1C:54:39:3C:29:8A:E7:8D`; partner `com.panditjiexpress.partner` = `65:FD:C5:77:1C:AB:84:42:74:5A:84:C2:BB:1E:46:16:16:4B:54:A8`.

| Var | Where | Value |
|---|---|---|
| `GOOGLE_MAPS_SERVER_KEY` **NEW** | Vercel | server key (geocode/routes), **API-restricted** (Geocoding+Routes); not IP-restricted on standard Vercel (dynamic egress IPs) |
| `GEO_BACKEND` | Vercel | default `haversine` (code default; **not** in `.env.production`). Set to `postgis` only after confirming the extension/`base_geog`/trigger are provisioned — **confirm the live value** via `GET /api/v1/mp/admin/system/health` (`config.geo_backend`) or the Vercel dashboard; do not assume it is already `postgis`. See the activation runbook §6. |
| `EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY` **NEW** | EAS/app.json | Android-restricted key |
| `EXPO_PUBLIC_GOOGLE_MAPS_IOS_KEY` **NEW** | EAS/app.json | iOS-restricted key |

Paid service — **you** enable billing; I will not. Document monthly budget + quota caps.

## 3. Firebase / FCM + Expo Push (Track F — push)
**Dashboard:** Firebase Console → create/choose project → add Android app (`com.panditjiexpress.customer` and `.partner`) → download **`google-services.json`** → Project Settings → Cloud Messaging → enable FCM **V1** → create a service-account key. Upload the FCM credential to **EAS** (`eas credentials`) so Expo Push can deliver to Android.

| Var / asset | Where | Value |
|---|---|---|
| `google-services.json` (× each app) | app config (EAS) | from Firebase |
| FCM V1 service-account | **EAS credentials** (not source) | uploaded via `eas credentials` |
| `EXPO_ACCESS_TOKEN` **NEW** (optional) | Vercel | if backend calls Expo Push API server-side |
| (iOS later) APNs key | EAS credentials | when iOS ships |

## 4. MSG91 (commercial OTP — replaces DEV-OTP at launch)
**Dashboard:** MSG91 → auth key; register **DLT** sender id + template (India regulatory, has lead time).

| Var | Where | Value |
|---|---|---|
| `OTP_PROVIDER` | Vercel | `msg91` (the **active** selector; currently `dev`. `SMS_PROVIDER` is retained for back-compat only and does **not** switch the provider) |
| `MSG91_AUTH_KEY` / `MSG91_SENDER_ID` / `MSG91_DLT_TEMPLATE_ID` | Vercel | from MSG91 |

At launch: set these, **unset `PRELAUNCH_DEV_OTP`** (fail-closed), verify real SMS, revoke test sessions.

## 5. Realtime + scheduler (Track F — dispatch/tracking)
| Var | Where | Value |
|---|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` **NEW** | EAS/app.json | Supabase project URL (public) |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` **NEW** | EAS/app.json | Supabase **anon** key (public, RLS-protected) |
| `SCHEDULER_SECRET` | Vercel | enables durable offer-expiry cron (503 until set) |

Supabase Realtime reuses the existing project (no new infra); respect plan channel limits.

**RLS / Data-API compatibility (important):** production revokes the Supabase Data-API and enables RLS with **no anon/authenticated policies**, so Realtime **Postgres Changes** would deliver nothing to app clients (row delivery is authorized through RLS for the subscriber's role). Use Realtime **Broadcast** instead: the backend (service role) publishes via `realtime.broadcast_changes()`, and clients subscribe to topics gated by an RLS policy on `realtime.messages`. This keeps the table lockdown intact. The apps currently use **polling** (no `@supabase` client dependency yet), so Realtime is optional — and when wired, it must be Broadcast, not Postgres-Changes.

## 6. Already-live / optional
| Var | Status |
|---|---|
| `DATABASE_URL`, `JWT_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `REVALIDATE_SECRET` | set (prod) |
| `STORAGE_BACKEND=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_STORAGE_BUCKET` | **confirm** KYC private bucket enabled |
| `OTP_PROVIDER` / `PRELAUNCH_DEV_OTP` / `DEV_OTP_CODE` / `DEV_OTP_ALLOWED_NUMBERS` | live (prelaunch gate) — unchanged |
| `REDIS_URL` or `UPSTASH_REDIS_REST_URL`/`_TOKEN` | optional (rate-limit at scale) |
| `SENTRY_DSN` (+ app DSNs) | optional (monitoring) |

## 7. Feature-flag activation order
Each integration is independent and off by default; enable one at a time and verify before the next. Recommended order:
1. **Apply migration `e9f2a1b3c4d7`** first (after the safety report is approved) so the integration tables exist. (Code already tolerates their absence while flags are off, so this can also be done anytime — but do it before enabling payments/push, which write to them.)
2. **Razorpay (test)**: set `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET` + `RAZORPAY_WEBHOOK_SECRET`, then `PAYMENT_PROVIDER=razorpay`. (Set the keys before flipping the provider so there's no window where the provider is on but keys are missing.) `EXPO_PUBLIC_RAZORPAY_KEY_ID` in EAS for the apps.
3. **Google Maps**: set `GOOGLE_MAPS_SERVER_KEY` (Vercel) and `EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY`/`_IOS_KEY` (EAS). Leave `GEO_BACKEND` at its default `haversine` unless you have confirmed PostGIS is provisioned and deliberately set `postgis` (runbook §6).
4. **Push**: upload FCM creds to EAS + add `google-services.json`, then `PUSH_PROVIDER=expo` (+ `EXPO_ACCESS_TOKEN` if server-side).
5. **Realtime/scheduler**: `EXPO_PUBLIC_SUPABASE_URL` + `EXPO_PUBLIC_SUPABASE_ANON_KEY` (EAS) and `SCHEDULER_SECRET` (Vercel).
6. **MSG91 (launch only)**: set `MSG91_*` + `OTP_PROVIDER=msg91` (the active selector — **not** `SMS_PROVIDER`, which is legacy), then **unset `PRELAUNCH_DEV_OTP`** last.
Redeploy the backend after each Vercel change; mobile keys take effect on the next EAS build.

## 8. Integration verification steps
- **Razorpay**: `POST /api/v1/mp/webhooks/razorpay` with no/invalid signature → `401` (enabled) or `503 provider_disabled` (still off). Create a test order from the app → a test UPI/card payment → confirm the signed webhook flips the payment to `paid` and posts the ledger exactly once (dedupe a re-sent webhook → no double ledger). Refund a test payment → ledger REFUND row.
- **Google Maps**: `GET /api/v1/mp/geo/geocode?q=<address>` (authed) → returns lat/lng; `/geo/route` → road distance/ETA (never straight-line). In-app: map tiles render, address autocomplete works.
- **Push**: register a device token → trigger a booking notification → device receives it; a bad token is cleaned up; `mp_notification_delivery_attempt` logs sent/failed.
- **Realtime**: an offer/status change reaches the app over the channel; kill the socket → polling fallback still updates; offer expiry fires via the scheduler.
- **MSG91**: a real SMS OTP is delivered to a non-allowlisted number; DEV-OTP is rejected once `PRELAUNCH_DEV_OTP` is unset.
Each step must pass on a **physical device** before that integration counts as live.

## 9. Expected operating costs & quotas (order-of-magnitude, pre-scale)
| Service | Pre-launch / low volume | Quota / control |
|---|---|---|
| Vercel + Supabase | existing plans (Free/low) | no new infra; watch Supabase Realtime channel + row limits |
| Razorpay | ₹0 fixed; ~2% per **live** txn (test mode free) | stays test-mode until you approve live |
| Google Maps Platform | free monthly credit covers low volume; then metered per call (Maps SDK / Places / Geocoding / Routes each priced separately) | **set per-key quotas + a billing budget alert**; restrict keys by app/IP — largest variable cost |
| FCM / Expo Push | free tier covers launch | — |
| MSG91 SMS | per-SMS + one-time DLT template setup | India DLT registration lead time |
| Sentry / Upstash | free tiers for launch | optional |

Figures depend on volume + chosen plans. **Nothing paid is activated without your approval**, and Google Maps keys must carry quotas/budgets before enabling.

## 10. Native build targets
Android **minSdk 24 (Android 7.0)**, targetSdk 36, compileSdk 37 — confirmed via `aapt2 dump badging` on the shipped APK; no `minSdkVersion` override in `app.json`/`app.config.js` (Expo SDK 58 default). Consolidated builds use the EAS **`preview`** profile (installable `apk`), Android **`versionCode 2`**, ids `com.panditjiexpress.customer` / `com.panditjiexpress.partner`, signing keystore unchanged.

## Security rules
Secrets only in Vercel/EAS, never source/logs/docs/chat. Only `EXPO_PUBLIC_*` client-safe values go in the app, and never a Razorpay/Maps **secret** — only restricted public keys. Each integration is flag-gated so a missing key disables just that feature.
