# Provider Activation & Rollback Runbook — Phase 02

_Operational companion to [`docs/integrations/PROVIDER-SETUP.md`](../integrations/PROVIDER-SETUP.md). That doc lists **what** each variable is; this doc is the **procedure** to turn each provider on safely and the **exact rollback** if it misbehaves. You configure all secret values in the Vercel / EAS / provider dashboards — this runbook never contains or requests a secret. Every provider is independent and off by default; activate one, verify it, then move to the next._

## 0. Principles

- **Fail-safe default.** Each integration is gated by a feature flag with a safe default (`PAYMENT_PROVIDER=mock`, `PUSH_PROVIDER=none`, `GEO_BACKEND=haversine`, `OTP_PROVIDER=dev`). A missing credential ⇒ that feature stays off; the rest of the app keeps working.
- **Keys before flag.** Always set a provider's credentials first, redeploy, confirm they are present, and only then flip the selector flag. This avoids a window where the provider is "on" but its keys are missing.
- **Rollback = flip the flag back, redeploy.** For every provider, the fast rollback is to restore the flag to its safe default and redeploy. No data migration is involved; the integration tables tolerate being idle.
- **Backend changes** take effect on the next Vercel **redeploy**. **Mobile `EXPO_PUBLIC_*`** values are baked at **build time** — they take effect only on the next EAS build, never on a redeploy.
- **Verify on a physical device** before calling an integration live (see PROVIDER-SETUP.md §8).

---

## 1. Razorpay (payments) — keep in **Test Mode**

**Activate**
1. In Vercel (project `panditji-express2`, Production), set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (Test-mode values).
2. In the Razorpay dashboard add the webhook endpoint `https://panditji-express2.vercel.app/api/v1/mp/webhooks/razorpay` and subscribe **`payment.captured`** + **`order.paid`** (the events `handle_webhook` acts on — `_PAID_EVENTS`).
3. Add `EXPO_PUBLIC_RAZORPAY_KEY_ID` (public Key ID only) to the EAS **production** environment so the next build picks it up.
4. Flip `PAYMENT_PROVIDER=razorpay` in Vercel and redeploy.
5. Verify: `POST /api/v1/mp/webhooks/razorpay` with no signature → `401` (enabled). Place a test payment → the signed webhook flips the payment to `paid` and posts the ledger exactly once (re-send the same webhook → no double ledger).

**Rollback**
- Set `PAYMENT_PROVIDER=mock` in Vercel and redeploy. Checkout immediately returns to the mock gateway; `/mock/pay` stays 403 in production, so no fake "paid" bookings can be created. Leave the Razorpay keys in place (harmless while the provider is `mock`) or remove them — either is safe.

---

## 2. Google Maps (geo / routing)

**Activate**
1. In Vercel set `GOOGLE_MAPS_SERVER_KEY` — **API-restricted** to Geocoding + Routes (not IP-restricted; Vercel serverless egress IPs are dynamic). Redeploy.
2. Add `EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY` and `EXPO_PUBLIC_GOOGLE_MAPS_IOS_KEY` (each app/bundle-restricted + SHA-1) to the EAS **production** environment for the next build.
3. `GEO_BACKEND`: see §6 — leave at `haversine` unless you have deliberately provisioned PostGIS distance and want to switch.
4. Verify: `GET /api/v1/mp/geo/geocode?q=<address>` (authed) → lat/lng; `/geo/route` → road distance/ETA. In-app: tiles render.

**Rollback**
- Maps keys are additive. If geocode/route calls fail or over-bill, remove `GOOGLE_MAPS_SERVER_KEY` (or disable the key in Google Cloud) and redeploy — routing falls back to the built-in behavior. Set a Google Cloud **budget alert + per-key quota** before activating; the fastest cost rollback is disabling the key in Google Cloud Console.

---

## 3. Firebase / FCM push

**Activate**
1. Supply `google-services.json` to **EAS Cloud Build** securely as a **file-type env var** in the production environment — do **not** commit it:
   ```
   bunx eas-cli env:create --environment production --type file --name GOOGLE_SERVICES_JSON --value ./google-services.json
   ```
   (per app; both `customer-app/app.config.js` and `pandit-app/app.config.js` read `process.env.GOOGLE_SERVICES_JSON` and reference it only when present.)
2. Upload the FCM V1 service-account credential to EAS (`eas credentials`).
3. Set `PUSH_PROVIDER=expo` in Vercel (+ `EXPO_ACCESS_TOKEN` if the backend calls Expo Push server-side) and redeploy. Rebuild both apps so the google-services file is baked in.
4. Verify: register a device token → trigger a booking notification → device receives it; a bad token is cleaned up; `mp_notification_delivery_attempt` logs the attempt.

**Rollback**
- Set `PUSH_PROVIDER=none` in Vercel and redeploy. Notifications stop being sent; nothing else is affected. The google-services file in a built app is inert without the flag.

---

## 4. Scheduler (future-dated bookings) & offer expiry

**What the `dispatch-due` endpoint does (two passes, both server-side):**
- **Scheduled dispatch** — `SCHEDULED` (future-time) bookings start dispatch when their time arrives (`skip_locked`, so overlapping cron runs never double-dispatch).
- **Expired-offer sweep** — offers past their 60s TTL are advanced to the next partner (or settled as no-match) by `dispatch.sweep_expired_offers()`, so recovery no longer depends on a customer happening to poll. (The lazy `dispatch.tick()` on read still runs as a belt-and-braces fast path; `accept_offer` still rejects an expired offer at accept time.)
- The endpoint is **disabled (503) until `SCHEDULER_SECRET` is set** (verified live: `POST /api/v1/mp/admin/scheduler/dispatch-due` → `503 scheduler_disabled`).

**Invocation is wired (no paid infra):** `.github/workflows/scheduler-dispatch.yml` runs every ~5 min (GitHub cron is best-effort, ~5-min minimum) and POSTs the endpoint with `X-Scheduler-Token`. It exits 0 (no-op) until configured, so it never spams failures.

**Activate**
1. Set `SCHEDULER_SECRET` in Vercel (project `panditji-express2`, Production) and redeploy.
2. Store the **same value** as the GitHub Actions repo secret `SCHEDULER_TOKEN` (the `BACKEND_URL` repo variable is already set). The workflow then starts dispatching on its schedule; trigger it once via **Run workflow** to confirm.
3. Verify: the authed POST returns `{"dispatched": N, "expired_swept": M, ...}`; an invalid token → `401`.
4. **Tighter SLA (optional):** GitHub's ~5-min cadence is slower than the 60s offer TTL. For near-real-time recovery point an external minute-cron (e.g. cron-job.org) or a **Vercel Pro Cron** at the SAME endpoint with the same header — no code change. (Vercel **Hobby** cron is once-daily only, so it is not sufficient on its own.)

**Rollback**
- Unset `SCHEDULER_SECRET` in Vercel and redeploy → the endpoint returns to `503` and the workflow is a no-op. Instant bookings are unaffected; offer expiry still works via the lazy read path.

---

## 5. MSG91 OTP (launch only — keep **DEV-OTP** until then)

**Activate** (at launch, after DLT template approval)
1. Set `MSG91_AUTH_KEY`, `MSG91_SENDER_ID`, `MSG91_DLT_TEMPLATE_ID` in Vercel.
2. Set `OTP_PROVIDER=msg91` (the **active** selector; `SMS_PROVIDER` is legacy back-compat and does **not** switch the provider). Redeploy.
3. **Unset `PRELAUNCH_DEV_OTP` last** (fail-closed) and redeploy. Verify a real SMS OTP to a non-allowlisted number; confirm DEV-OTP is now rejected. Revoke existing test sessions.

**Rollback**
- Set `OTP_PROVIDER=dev` and re-set `PRELAUNCH_DEV_OTP` (+ `DEV_OTP_ALLOWED_NUMBERS` / `DEV_OTP_CODE`) in Vercel and redeploy. Login returns to the restricted DEV-OTP gate for authorized testers. Do this before the next step if real SMS delivery is failing at launch.

---

## 6. `GEO_BACKEND` (verify actual production value)

- **Config default is `haversine`** (`config.py:168`), and `GEO_BACKEND` is **not** present in `backend/.env.production`. Therefore, **unless it is set as a Vercel env var, production runs `haversine`** (straight-line distance — functional; PostGIS gives road-aware accuracy).
- The live value is **not readable anonymously**. The authoritative check is the admin endpoint `GET /api/v1/mp/admin/system/health` (super-admin only; verified it returns `401` unauthenticated) whose `config.geo_backend` field reports the running value. **Confirm it there, or read the `GEO_BACKEND` var in the Vercel dashboard.**
- **Action:** PROVIDER-SETUP.md previously implied `postgis` was "already" set. Do not assume it — confirm the live value before relying on PostGIS routing. If it is unset and you want PostGIS, ensure the extension + `base_geog` + sync trigger are provisioned (they were in release `de1035e6959b`), then set `GEO_BACKEND=postgis` and redeploy.

**Rollback**
- Set `GEO_BACKEND=haversine` (or unset it) in Vercel and redeploy. Distance math reverts to the always-available haversine path; no schema change needed.

---

## 7. EAS build environment & signing (verify before building)

- **Build profiles pin `"environment": "production"`** across `preview`, `production`, and the **`production-apk`** profile (added for the public download build) in `customer-app/eas.json` and `pandit-app/eas.json`. The consolidated public download **APK uses the `production-apk` profile** (installable `buildType: apk`, `channel: production`, `autoIncrement`) — this is the default the `mobile-release.yml` native job builds; `preview` remains for internal APK testing. Pinning the environment guarantees the build injects the **production** server-stored EAS env vars (the provider `EXPO_PUBLIC_*` keys), matching its prod API base. **Create all `EXPO_PUBLIC_*` provider vars under the EAS `production` environment** so every APK/AAB profile receives them.
- **CI credentials already configured (this PR):** the `BACKEND_URL` repo variable and the two OTA code-signing secrets (`EXPO_CODE_SIGNING_PRIVATE_KEY_CUSTOMER` / `_PARTNER`, uploaded from the offline key store, never printed) are set. **Still owner-set:** `EXPO_TOKEN` (generate at expo.dev → Access Tokens), `BACKEND_RELEASE_TOKEN` (= backend `RELEASE_REGISTRATION_TOKEN`), and `SCHEDULER_TOKEN` (= backend `SCHEDULER_SECRET`).
- **Signing certificates:** the SHA-1 fingerprints in PROVIDER-SETUP.md §2 were extracted from the **shipped APK signing certs** and are authoritative for those binaries (customer `com.panditjiexpress.customer`, partner `com.panditjiexpress.partner`). Before registering the Android Maps key restriction, confirm EAS will sign the next build with the **same** keystore:
  ```
  bunx eas-cli credentials -p android   # run per app; compare the SHA-1 to §2
  ```
  (interactive — requires EAS login; a **user** step.) If EAS reports a different keystore, the Maps Android-key SHA-1 restriction must use EAS's fingerprint, or restore the original keystore, so Maps keeps working in the new build.
- **Do not trigger EAS builds** until the user confirms the native provider configs (google-services files, Maps keys, Razorpay public key) are staged in the EAS `production` environment.

---

## 8. Live tracking transport

- Apps use **authenticated polling** today (no `@supabase` client dependency). **Keep polling for the initial release.**
- **Defer Supabase Realtime.** When it is wired later it must use Realtime **Broadcast** (backend publishes via the service role; clients subscribe to topics gated by an RLS policy on `realtime.messages`) — **not** Postgres-Changes, which delivers nothing under the current RLS + Data-API lockdown. See PROVIDER-SETUP.md §5.

---

## 9. Order of operations at go-live

1. Apply DB migrations (done through `e9f2a1b3c4d7`).
2. Razorpay (Test) → verify → 3. Google Maps → verify → 4. Push → verify → 5. Scheduler (only if scheduled bookings) → verify.
6. Confirm `GEO_BACKEND` value (§6).
7. Build both apps (user-triggered) with the `production-apk` profile once all `EXPO_PUBLIC_*` + google-services files are in the EAS `production` environment.
8. Physical-device E2E (PROVIDER-SETUP.md §8) for every activated integration.
9. **Last:** MSG91 + unset `PRELAUNCH_DEV_OTP`.

Any step misbehaves → apply that provider's rollback above (flip flag to default, redeploy); the others stay live.
