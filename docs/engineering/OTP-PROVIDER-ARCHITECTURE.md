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
  convenience); set `false` in a shared beta so testers know the code out-of-band.
- **Categorically refused in production** — both at startup (boot refusal) and
  per-request (defence in depth).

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
| `DEV_OTP_ECHO` | `true` / `false` | Echo the code in the request response. `false` for a shared beta. |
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
   backdoor; it must never serve production accounts).
3. `APP_ENV=production` + `OTP_PROVIDER=msg91` with any `MSG91_*` credential missing
   → **refuse to boot** (never silently disable OTP delivery).
4. **Never** auto-falls back msg91 → dev; a misconfigured provider raises
   `otp_unavailable` (503), it does not degrade to a backdoor.

`APP_ENV` values other than `production` (e.g. `development`, `staging`, `beta`) are
non-production, so the dev provider is permitted there — this is what the internal
beta uses.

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
5. Leave `OTP_PROVIDER=dev` only in the beta/staging environment.

## 6. Runbook — internal beta (DEV provider, isolated DB)

1. Provision a **separate** beta Supabase project (NOT production) — **needs the
   user's Supabase access (blocker B-7).** Do not point the beta at the prod DB.
2. Beta backend env: `APP_ENV=staging`, `DATABASE_URL=<beta Supabase URL>`,
   `OTP_PROVIDER=dev`, `DEV_OTP_CODE=<secret>`,
   `DEV_OTP_ALLOWED_NUMBERS=<explicit tester numbers>`, `DEV_OTP_ECHO=false`.
3. Run migrations on the beta DB: `alembic upgrade head`.
4. Build internal-testing APKs with `EXPO_PUBLIC_API_BASE=<beta backend URL>` via
   EAS — **needs Expo/EAS login (blocker B-8).**
5. Share `DEV_OTP_CODE` with authorized testers out-of-band; only allowlisted
   numbers can log in.

> ⚠️ **Vercel preview as beta backend — env caveat.** A Vercel *preview*
> deployment of this branch inherits the project's Preview/Production env. If the
> project has only production env, the preview would run `OTP_PROVIDER=dev`
> (the default) **against the production DATABASE_URL** — a dev-OTP backdoor on
> prod data. Do **not** use a preview as the beta backend unless you first set
> **Preview-scoped** env vars (`APP_ENV=beta`, an isolated beta `DATABASE_URL`,
> `OTP_PROVIDER=dev`, `DEV_OTP_*`). Safer: a dedicated beta project/service with
> its own env. Never point a DEV-OTP build at anything backed by the prod DB.

## 7. Runbook — local debug APK (no paid EAS)

A local Android debug build avoids EAS but needs a JDK + Android SDK:

1. Install a JDK 17 (e.g. Temurin) and the Android SDK (platform + build-tools);
   set `ANDROID_HOME`/`ANDROID_SDK_ROOT` and accept licenses (`sdkmanager
   --licenses`).
2. Per app: `EXPO_PUBLIC_API_BASE=<beta backend URL> npx expo prebuild -p android`
   then `cd android && ./gradlew assembleDebug` → `app/build/outputs/apk/debug/`.
3. Or, with an Expo account: `EXPO_PUBLIC_API_BASE=<beta URL> npx eas-cli build
   -p android --profile preview` (cloud; may consume the free tier).

> **Toolchain blocker (B-9).** This workstation has **no JDK and no configured
> Android SDK** (only a stray Homebrew `sdkmanager`), and the apps use CNG (no
> committed `android/`). A local debug APK cannot be built here until the JDK +
> Android SDK are installed, or an Expo/EAS login is available. Surfaced, not
> faked — no APK was produced and nothing was published to stores.

## 8. User-action checklist (what only the user can do)

| Action | Why | Blocker |
|---|---|---|
| Set `OTP_PROVIDER=msg91` + `MSG91_*` in **production** Vercel env before deploy | Prod fails closed otherwise (by design) | B-1 (MSG91 creds) |
| Create a **2nd free Supabase project** for beta; `alembic upgrade head` to `de1035e6959b` on it; put its **session-pooler :5432** URL in a gitignored `backend/.env.beta` (never in chat) | Isolated beta DB — never reuse the prod DB/schema | B-7 |
| Set **Preview-scoped** Vercel env (or a beta service): `APP_ENV=beta`, beta `DATABASE_URL`, `OTP_PROVIDER=dev`, `DEV_OTP_*` | Safe beta backend URL for the apps | B-7 |
| Install JDK 17 + Android SDK **or** provide Expo/EAS login | Build internal-testing APKs | B-9 / B-8 |

---

## 9. Tests

`backend/tests/test_otp_providers.py` (26 tests): provider selection; dev-provider
security (allowlist rejection, expiry, attempt cap, rate limit, single-use, real
JWT, echo on/off); MSG91 request/verify/resend/error paths (HTTP mocked, code never
echoed); production fail-closed (dev rejected in prod, missing MSG91 creds →
startup RuntimeError, invalid provider value → startup error). Runs on SQLite + (in
CI) PostgreSQL.
