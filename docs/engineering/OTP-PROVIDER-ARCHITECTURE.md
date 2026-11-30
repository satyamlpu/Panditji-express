# Dual-provider OTP authentication

Phone + OTP → JWT login for **customers** and **pandits**, served by ONE
env-selected provider. Staff keep email/password. This document is the source of
truth for the architecture, the exact env vars, the production fail-closed rules,
and the runbooks for MSG91 go-live / the internal beta.

> Branch: `feat/dual-otp-auth`. Code: `backend/app/marketplace/otp_providers.py`,
> `otp.py`, `sms.py`, `routers/auth.py`; config in `app/core/config.py`.

---

## 1. Architecture

```
mobile app (customer / pandit)        backend
──────────────────────────────        ───────────────────────────────────────────
POST /api/v1/mp/auth/otp/request  ─▶  auth router ─▶ get_otp_provider()  ──┐
POST /api/v1/mp/auth/otp/resend   ─▶     (rate-limited, audited)           │
POST /api/v1/mp/auth/otp/verify   ─▶                                       ▼
                                                        ┌──────────────────────────┐
                                                        │  OtpProvider (interface) │
                                                        │   send / resend / verify │
                                                        └──────────────────────────┘
                                                           ▲                     ▲
                                              OTP_PROVIDER=dev          OTP_PROVIDER=msg91
                                              DevOtpProvider            Msg91OtpProvider
```

- **Provider-agnostic clients.** Both apps call the same three endpoints and read
  `{ access_token }` on verify. The provider is chosen on the backend by
  `OTP_PROVIDER` — **switching providers is a backend env change only; no APK
  rebuild** is needed. (A rebuild is only needed to change the *backend URL* a
  build points at.)
- **Shared OTP storage** (`otp.py`): every provider persists a hashed, single-use,
  expiring OTP row (`mp_otp_code`). Expiry, attempt cap and single-use are enforced
  identically regardless of provider. Codes are stored only as
  `HMAC-SHA256(OTP_PEPPER or JWT_SECRET, "phone:code")`.
- **Verify issues a REAL JWT** with real customer/pandit registration + session
  persistence (identical for both providers).

---

## 2. Providers

### DEV provider (`OTP_PROVIDER=dev`) — internal testing only
- Serves only numbers on the explicit `DEV_OTP_ALLOWED_NUMBERS` allowlist
  (unlisted → **403 `otp_not_allowed`**).
- The accepted code is the server secret `DEV_OTP_CODE` — **never hardcoded in
  source, never shipped in a mobile bundle.** If `DEV_OTP_CODE` or the allowlist is
  unset, the provider **refuses** (503 `otp_unavailable`).
- Still persists a real OTP row, so expiry / attempt-cap / rate-limit / single-use
  all apply exactly as in production, and issues real JWTs.
- `DEV_OTP_ECHO=true` returns the code in the request response (local/CI
  convenience); **never echoed in production** regardless of this flag.
- **Refused in production by default** — both at startup (boot refusal) and
  per-request (defence in depth) — **unless** the explicit pre-launch gate
  `PRELAUNCH_DEV_OTP=enabled` is set (see §4a). That gate is the ONLY way dev OTP
  runs in production, and only for the explicit allowlist with a 6–8 char code.

### MSG91 provider (`OTP_PROVIDER=msg91`) — production
- Issues a random 6-digit code, persists it, delivers it via MSG91's DLT **flow**
  API (`{MSG91_BASE_URL}/flow/`). The code is **never** returned to the client.
- Validates the MSG91 response **body** (MSG91 returns HTTP 200 even for logical
  failures; `{"type":"error"}` is treated as a failure, not a delivery).
- On any delivery failure it **fails closed** (503) — the persisted OTP simply
  expires unused. It never falls back to the dev provider.

---

## 3. Exact environment variables

### DEV provider (local / CI / internal beta)
| Var | Example | Meaning |
|---|---|---|
| `OTP_PROVIDER` | `dev` | Select the dev provider (non-production only). |
| `DEV_OTP_CODE` | `4729` | The single code testers enter. Server secret. |
| `DEV_OTP_ALLOWED_NUMBERS` | `+919000012345,+919000012346` | E.164 allowlist. `*` (any) is honoured ONLY outside production — use for local/CI, never beta. |
| `DEV_OTP_ECHO` | `true` / `false` | Echo the code in the request response (ignored/forced off in production). |
| `PRELAUNCH_DEV_OTP` | `enabled` | **Production opt-in** for dev OTP (see §4a). Unset → prod stays fail-closed. |
| `OTP_TTL_MINUTES` | `5` | OTP lifetime. |
| `OTP_MAX_VERIFY_ATTEMPTS` | `5` | Wrong-code attempts before the OTP is locked. |
| `OTP_RESEND_COOLDOWN_SECONDS` | `30` | Advisory resend cooldown (requests are also IP+phone rate-limited: 5 / 10 min). |

### MSG91 provider (production)
| Var | Where to get it | Meaning |
|---|---|---|
| `OTP_PROVIDER` | — | `msg91` |
| `SMS_PROVIDER` | — | `msg91` (low-level transport switch used by the provider) |
| `MSG91_AUTH_KEY` | MSG91 dashboard → Account → API → Auth Key | API auth key (secret) |
| `MSG91_SENDER_ID` | MSG91 → DLT-approved header | 6-char sender id, e.g. `PJEXPR` |
| `MSG91_DLT_TEMPLATE_ID` | MSG91 → Flow/OTP template | approved template id carrying the OTP variable |
| `MSG91_BASE_URL` | default | `https://control.msg91.com/api/v5` (override only for a sandbox) |

All MSG91 values are **secrets** → set them in the deployment env (Vercel), never
commit them. `.env.example` carries placeholders only.

---

## 4. Production fail-closed rules

Enforced by `Settings.validate_runtime()` (runs at startup, `app/main.py`):

1. `OTP_PROVIDER` must be `dev` or `msg91`, else **refuse to boot**.
2. `APP_ENV=production` + `OTP_PROVIDER=dev` → **refuse to boot** (dev is a testing
   backdoor; it must never serve production accounts) — **unless** the pre-launch
   gate in §4a is set.
3. `APP_ENV=production` + `OTP_PROVIDER=msg91` with any `MSG91_*` credential missing
   → **refuse to boot** (never silently disable OTP delivery).
4. **Never** auto-falls back msg91 → dev; a misconfigured provider raises
   `otp_unavailable` (503), it does not degrade to a backdoor.

`APP_ENV` values other than `production` (e.g. `development`, `staging`, `beta`) are
non-production, so the dev provider is permitted there.

### 4a. Authorized PRE-LAUNCH mode (dev OTP on the production backend)

This project tests the real app on the **existing production backend** before SMS
billing is live. `PRELAUNCH_DEV_OTP=enabled` (plus `OTP_PROVIDER=dev`) is an
explicit, auditable opt-in that permits dev OTP in production — **strictly gated**:

- Serves **only** the explicit `DEV_OTP_ALLOWED_NUMBERS` (a `*` wildcard is
  **rejected at boot** in production). Non-allowlisted numbers get **403** and
  cannot authenticate.
- Requires a **6–8 char `DEV_OTP_CODE`**; the app **refuses to boot** if the gate
  is on but the code is weak/missing or the allowlist is empty/`*`.
- The code is **never echoed** in production responses.
- All limits apply: 5-min expiry, 5-attempt cap, 5/10-min rate limit, single-use.
- Dev OTP mints only **customer/pandit** principals — it can never access the
  staff/admin CMS (`/api/v1/auth/*`, `/api/v1/admin/*`), which require an
  `AdminUser` email/password login. **No privileged/staff access, no universal
  bypass.**
- **Commercial mode is unaffected:** with `OTP_PROVIDER=msg91`, dev OTP is not used
  even if this gate is set, and missing MSG91 creds still fail closed (no fallback).

Unset / any value other than `enabled` → production is **exactly** as fail-closed
as before this feature.

---

## 5. Runbook — MSG91 go-live (when credentials arrive)

> ⚠️ **PRE-MERGE / PRE-DEPLOY (production will fail closed by design).** Because
> `OTP_PROVIDER` defaults to `dev` and production refuses to boot on
> `OTP_PROVIDER=dev` or on `msg91` with missing credentials, the production
> backend **will not boot** after this change unless its Vercel env sets
> `OTP_PROVIDER=msg91` **and** all `MSG91_*` creds. This is intentional (no silent
> dev backdoor in prod). Set the vars below in the Production environment in the
> **same change window** as merging/deploying this branch.

1. In the MSG91 dashboard: create/confirm the DLT-approved OTP **flow template**;
   note the template id, the auth key, and the approved sender id.
2. In **Vercel** (backend project) → Settings → Environment Variables, set for the
   Production environment:
   - `OTP_PROVIDER=msg91`
   - `SMS_PROVIDER=msg91`
   - `MSG91_AUTH_KEY=<key>`
   - `MSG91_SENDER_ID=<sender>`
   - `MSG91_DLT_TEMPLATE_ID=<template id>`
3. **Redeploy** the backend (env changes require a new deployment). If any
   `MSG91_*` var is missing, the deployment will **fail to boot by design** — add
   the missing var and redeploy.
4. Verify on production: `POST /api/v1/mp/auth/otp/request` for a real phone →
   the SMS arrives, the response does **not** contain `dev_code`, `provider` is
   `msg91`; then `/otp/verify` with the received code returns an `access_token`.
5. Going commercial replaces the pre-launch gate (§6): set these MSG91 vars and
   remove `PRELAUNCH_DEV_OTP` (+ `OTP_PROVIDER=msg91`).

## 6. Runbook — PRE-LAUNCH on the existing production backend

Tests the real apps on the **existing** backend (`panditji-express2`) + its
database, with dev OTP gated to a tester allowlist. **Exact production Vercel env
vars** (backend project → Settings → Environment Variables, Production scope):

| Var | Example value | Notes |
|---|---|---|
| `OTP_PROVIDER` | `dev` | selects the dev provider |
| `PRELAUNCH_DEV_OTP` | `enabled` | the explicit opt-in gate (exact string) |
| `DEV_OTP_CODE` | `Prl4Nch8` | **6–8 chars**, strong; share with testers out-of-band |
| `DEV_OTP_ALLOWED_NUMBERS` | `+9190000XXXXX,+9190000YYYYY` | explicit E.164 tester numbers; **no `*`** |

That is the whole change to turn it on. **Without these vars the production
backend stays fail-closed/unchanged** (and, because `OTP_PROVIDER` defaults to
`dev`, an unset `OTP_PROVIDER` in production refuses to boot until EITHER this gate
OR the MSG91 vars in §5 are set — set one set in the same window as the merge).

Steps:
1. Set the four vars above in the production Vercel project; redeploy.
2. Confirm boot + `GET /api/v1/public/services` 200; `POST /api/v1/mp/auth/otp/request`
   for an allowlisted number → `provider: "dev"`, `dev_code: null`; verify with
   `DEV_OTP_CODE` → `access_token`. A non-allowlisted number → **403**.
3. Run `backend/scripts/prelaunch_smoke.py` against the backend
   (`API_BASE_URL=https://panditji-express2.vercel.app`, `DEV_OTP_CODE=…`,
   allowlisted `TEST_*` numbers) for the full E2E. It creates REAL records — track
   them for cleanup.
4. To go commercial later: set the §5 MSG91 vars and remove `PRELAUNCH_DEV_OTP`
   (+ `OTP_PROVIDER=msg91`); no APK rebuild needed.

## 7. Runbook — local debug APK (no paid EAS)

A local Android debug build avoids EAS but needs a JDK + Android SDK:

1. Install a JDK 17 (e.g. Temurin) and the Android SDK (platform + build-tools);
   set `ANDROID_HOME`/`ANDROID_SDK_ROOT` and accept licenses (`sdkmanager
   --licenses`).
2. Per app: `npx expo prebuild -p android` then `cd android && ./gradlew
   assembleDebug` → `app/build/outputs/apk/debug/` (points at the existing backend
   via the app's default `EXPO_PUBLIC_API_BASE`).
3. Or, with an Expo account: `npx eas-cli build -p android --profile preview`
   (cloud; the `preview` profile already targets `panditji-express2.vercel.app`).

> **Toolchain blocker (B-9).** This workstation has **no JDK and no configured
> Android SDK** (only a stray Homebrew `sdkmanager`), and the apps use CNG (no
> committed `android/`). A local debug APK cannot be built here until the JDK +
> Android SDK are installed, or an Expo/EAS login is available. Surfaced, not
> faked — no APK was produced and nothing was published to stores.

## 8. User-action checklist (what only the user can do)

| Action | Why | Blocker |
|---|---|---|
| Set the four §6 pre-launch vars in **production** Vercel + redeploy + coordinate the merge | Turns on allowlisted dev OTP on the real backend | user (Vercel) |
| Later: set `OTP_PROVIDER=msg91` + `MSG91_*` and drop `PRELAUNCH_DEV_OTP` | Commercial SMS OTP | B-1 (MSG91 creds) |
| Run EAS cloud builds (account `sbsharma3434`) on the `preview` profile | Internal-distribution APKs on the existing backend | B-8 (Expo login / consumes free tier) |
| Or install JDK 17 + Android SDK for a local debug APK | Build APKs locally | B-9 |

---

## 9. Tests

`backend/tests/test_otp_providers.py` (40 tests): provider selection; dev-provider
security (allowlist rejection, expiry, attempt cap, rate limit, single-use, real
JWT, echo on/off); MSG91 request/verify/resend/error paths (HTTP mocked, code never
echoed); production fail-closed (dev rejected in prod, missing MSG91 creds →
startup RuntimeError, invalid provider value → startup error); and **pre-launch
mode** — allowlisted number authenticates, non-allowlisted → 403, dev token cannot
reach the staff CMS, commercial mode rejects dev, missing MSG91 creds never fall
back to dev, mode-switch preserves functionality, and boot refusals for a
weak/missing code, empty allowlist or `*` while the gate is on. Runs on SQLite +
(in CI) PostgreSQL.
