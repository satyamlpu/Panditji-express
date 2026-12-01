# Provider Setup & Environment Variable Matrix — Phase 02

_You configure credentials securely in the relevant dashboards; I never handle secret values. Backend secrets → **Vercel env** (project `panditji-express2`, Production). Client-safe values → **EAS env / `app.json` extra** as `EXPO_PUBLIC_*` (these ship inside the app — never put a secret here). **Missing credential ⇒ the integration stays disabled via its feature flag; unrelated features keep working.** Nothing paid is activated by me._

Var names below are grounded in `backend/app/core/config.py` (existing) + what Phase-02 adds (marked **NEW**).

## 1. Razorpay (Track D — payments)
**Dashboard:** Razorpay Dashboard → Settings → API Keys (use **Test Mode** first) → generate Key ID + Secret. Webhooks → add endpoint `https://panditji-express2.vercel.app/api/v1/mp/webhooks/razorpay` (**NEW**), select `payment.captured`, `payment.failed`, `refund.processed`; set a webhook secret.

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
**Dashboard:** Google Cloud Console → enable **Maps SDK for Android**, **Maps SDK for iOS**, **Places API**, **Geocoding API**, **Routes API** → create keys → **restrict** each (Android key → package `com.panditjiexpress.customer` + SHA-1; iOS key → bundle id; server key → IP/API restriction) → set **quotas/budgets**.

| Var | Where | Value |
|---|---|---|
| `GOOGLE_MAPS_SERVER_KEY` **NEW** | Vercel | server key (geocode/routes), IP-restricted |
| `GEO_BACKEND` | Vercel | `postgis` (already) |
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
| `SMS_PROVIDER` | Vercel | `msg91` (currently `none`/dev gate) |
| `MSG91_AUTH_KEY` / `MSG91_SENDER_ID` / `MSG91_DLT_TEMPLATE_ID` | Vercel | from MSG91 |

At launch: set these, **unset `PRELAUNCH_DEV_OTP`** (fail-closed), verify real SMS, revoke test sessions.

## 5. Realtime + scheduler (Track F — dispatch/tracking)
| Var | Where | Value |
|---|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` **NEW** | EAS/app.json | Supabase project URL (public) |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` **NEW** | EAS/app.json | Supabase **anon** key (public, RLS-protected) |
| `SCHEDULER_SECRET` | Vercel | enables durable offer-expiry cron (503 until set) |

Supabase Realtime reuses the existing project (no new infra); respect plan channel limits.

## 6. Already-live / optional
| Var | Status |
|---|---|
| `DATABASE_URL`, `JWT_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `REVALIDATE_SECRET` | set (prod) |
| `STORAGE_BACKEND=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_STORAGE_BUCKET` | **confirm** KYC private bucket enabled |
| `OTP_PROVIDER` / `PRELAUNCH_DEV_OTP` / `DEV_OTP_CODE` / `DEV_OTP_ALLOWED_NUMBERS` | live (prelaunch gate) — unchanged |
| `REDIS_URL` or `UPSTASH_REDIS_REST_URL`/`_TOKEN` | optional (rate-limit at scale) |
| `SENTRY_DSN` (+ app DSNs) | optional (monitoring) |

## Security rules
Secrets only in Vercel/EAS, never source/logs/docs. Only `EXPO_PUBLIC_*` client-safe values go in the app, and never a Razorpay/Maps **secret** — only restricted public keys. Each integration is flag-gated so a missing key disables just that feature.
