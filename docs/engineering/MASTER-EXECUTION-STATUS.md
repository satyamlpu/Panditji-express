# Master Execution Status — Pandit Ji Express

> **Purpose.** The single persistent program-status document. A future session (human or
> agent) should be able to read *only this file* and know what is live, what is in flight,
> what order to merge in, and where every decision and blocker lives — without re-deriving it
> from git, PRs, or other docs.
>
> **Last updated:** 2026-11-29 · maintained by the **Track 05 (docs/ci)** session.
> Update the date and the relevant rows whenever a track lands a PR or a blocker clears.

---

## 1. Production baseline (the stable, deployed truth)

| Fact | Value |
|---|---|
| Deployed branch | `main` |
| Deployed commit | `f052be9` (`Merge pull request #30 from satyamlpu/feat/crm-consolidated`) |
| Backend host | Vercel project `panditji-express2` (also deployable to Render — see `render.yaml`) |
| Frontend host | Vercel (`panditjiexpress.com`) |
| Database | Supabase Postgres **17.11**, project ref `easvvosvjaiaqcjuggki` |
| **Alembic head (prod)** | **`de1035e6959b`** — migrated from `c3e6a9f1d4b7` on **2026-11-29** (drift-safe variant) |
| Repo | `satyamlpu/Panditji-express` (pushes use the `satyamlpu` gh account) |

Production migration detail: see [`../production/PROD-MIGRATION-HISTORY.md`](../production/PROD-MIGRATION-HISTORY.md)
and the as-executed SQL [`../production/PROD-MIGRATE-driftsafe-EXECUTED.sql`](../production/PROD-MIGRATE-driftsafe-EXECUTED.sql).

**Golden rules for every track** (carried from the program brief):
- `main` is the deployed baseline — never force-push, never delete unique work, never commit real secrets.
- Clean Architecture · SOLID · DRY · KISS · YAGNI. No new paid infra (stay on Supabase Free + Vercel).
- One focused PR per track, left **open for review**. Do **not** self-merge and do **not** deploy.
- Migrations are **additive** and run **before** the deploy (see migration history doc).

---

## 2. Track status

Five parallel refactor tracks, each in its own worktree/branch off `main`, each producing **one**
PR. Track 04 is intentionally held.

| Track | Scope | Branch | Session | PR | Status |
|---|---|---|---|---|---|
| **01** | Backend architecture (FastAPI, services, domain) | `claude/refactor-backend-services-7f95a2` | `track01-backend` | — | 🟡 in progress |
| **02** | Website & Admin-CRM frontend (Next.js) | `claude/refactor-frontend-components-89d62a` | `track02-frontend` | — | 🟡 in progress |
| **03** | Mobile apps (Expo customer + pandit) | `claude/refactor-mobile-architecture-eee6b6` | `track03-mobile` | — | 🟡 in progress |
| **04** | Integrations (OTP / payments / push delivery) | `feat/dual-otp-auth` (OTP sub-track) | this session | OTP: PR open | 🟢 **OTP auth code-complete** (dual-provider, env-selected, prod fail-closed; MSG91 activation still needs creds — B-1). Payments/push still held. |
| **05** | Docs / CI / env / status (this track) | `claude/documentation-and-ci-476730` | this session | this PR | 🟢 PR open for review |

> Branch/session/PR columns are the source of truth — update them as tracks land. Tracks 01–03
> were still running when this doc was written, so their PR numbers are blank.

### Track 04 — OTP authentication (LANDED, code-complete)
A secure **dual-provider OTP architecture** is implemented on `feat/dual-otp-auth`
(full design: [`OTP-PROVIDER-ARCHITECTURE.md`](./OTP-PROVIDER-ARCHITECTURE.md)):

- **One `OtpProvider` interface** (`backend/app/marketplace/otp_providers.py`) with
  env selection `OTP_PROVIDER=dev|msg91`. Both mobile apps + the auth routes are
  provider-agnostic — switching providers is a **backend env change only, no APK rebuild**.
- **DEV provider** (internal testing): accepts a server-side secret `DEV_OTP_CODE` for an
  explicit `DEV_OTP_ALLOWED_NUMBERS` allowlist. Issues REAL JWTs with REAL DB persistence;
  enforces expiry, attempt cap, rate limit, single-use. The secret is **never** in source or
  any mobile bundle, and the provider is **categorically refused in production**.
- **MSG91 provider** (prepared, creds-later): request/deliver/verify/resend, provider-error
  handling, response-body validation, rate limiting, secure env config. Code never echoed.
- **Fail-closed production rules** (`settings.validate_runtime`, runs at startup): production
  **refuses to boot** with `OTP_PROVIDER=dev`, or with `msg91` and any MSG91 credential missing;
  **never** auto-falls back msg91→dev. Proven by tests + a live boot check.
- **Tests:** `backend/tests/test_otp_providers.py` (26) — selection, dev-provider security
  (allowlist/expiry/attempt-cap/rate-limit/single-use), MSG91 request/verify/resend/error
  (HTTP mocked), prod fail-closed. Fixed a latent bug: the attempt counter was rolled back on
  a failed verify (401) and never enforced across requests — now committed before raising.

**Workflow verification (end-to-end API tests, all passing on SQLite + CI PG):**
customer registration, partner registration + lifecycle, KYC submission, CRM/partner
admin approval, service discovery, booking lifecycle (create→assign→accept→complete),
scheduled dispatch, and the payment sandbox are each covered by `test_marketplace.py`,
`test_partner_lifecycle.py`, `test_partners_admin.py`, `test_marketplace_verification.py`,
`test_discovery_enrichment.py`, `test_scheduled_dispatch.py`, `test_marketplace_finance.py`,
`test_booking_preferred.py` (38 passing). The beta posture (`APP_ENV=beta` is
non-production, dev provider allowed, explicit allowlist still gates) is covered in
`test_otp_providers.py`.

**Pre-launch mode — test the REAL app on the EXISTING backend (separate beta cancelled):**
An explicit, allowlist-gated opt-in lets DEV OTP run on the production backend before
MSG91 is live, without weakening the default posture:
- `PRELAUNCH_DEV_OTP=enabled` (+ `OTP_PROVIDER=dev`) permits dev OTP in production ONLY
  for `DEV_OTP_ALLOWED_NUMBERS` with a 6–8 char `DEV_OTP_CODE`; `*` and weak/missing code/
  empty allowlist are **refused at boot**; code never echoed in prod; all limits apply.
- No privileged/staff access (dev OTP mints only customer/pandit principals; the staff CMS
  needs an AdminUser login) and **no universal bypass**.
- Commercial mode (`OTP_PROVIDER=msg91`) is unaffected: it rejects dev and never falls back.
- **Exact production Vercel vars to enable it:** `OTP_PROVIDER=dev`, `PRELAUNCH_DEV_OTP=enabled`,
  `DEV_OTP_CODE=<6–8 chars>`, `DEV_OTP_ALLOWED_NUMBERS=<tester E.164 list>`. **Without these,
  production stays fail-closed/unchanged.** (Runbook + table: OTP-PROVIDER-ARCHITECTURE.md §6.)
- Tests: `test_otp_providers.py` now 40 (adds pre-launch: allowlist 403, no-staff-access,
  commercial-rejects-dev, no-fallback, mode-switch, and the boot refusals).
- Tooling: `backend/scripts/prelaunch_smoke.py` (env-driven full E2E against the chosen
  backend). The separate beta Vercel project / beta EAS profiles / `seed_beta.py` were
  **reverted** — both apps keep the existing backend URL.

> ⚠️ **Deploy coupling (by design).** `OTP_PROVIDER` defaults to `dev` and production fails
> closed, so **production will not boot after this merges until its Vercel env sets EITHER
> the four pre-launch vars above OR `OTP_PROVIDER=msg91` + all `MSG91_*`** — set one set in
> the same window as the merge. Intended no-silent-backdoor behaviour, not a regression.
> The user sets prod env + coordinates the merge; this session does not merge or deploy.

**Still blocked on credentials (code is ready, config-only):**
- **MSG91 activation (B-1)** — set `OTP_PROVIDER=msg91`, `SMS_PROVIDER=msg91`, `MSG91_AUTH_KEY`,
  `MSG91_SENDER_ID`, `MSG91_DLT_TEMPLATE_ID` in Vercel, redeploy, verify (see the activation
  runbook in the architecture doc). Credentials to be set in Vercel later.
- **Isolated beta/staging DB (B-5-ish)** — the internal beta runs the DEV provider against a
  SEPARATE `DATABASE_URL` (a beta Supabase instance), config-driven and documented. Creating/
  pointing at a real beta DB needs the user's Supabase access — NOT faked.
- **EAS internal-testing APK (B-6)** — building a testing APK against the beta backend URL
  needs Expo/EAS login; surfaced, not faked.

### Why the rest of Track 04 is held
Payments and push delivery remain **blocked on external credentials**, not code:
- **Payments** — Razorpay **live** keys + webhook secret (`PAYMENT_PROVIDER=razorpay`). The
  mock provider keeps the ledger/idempotency/webhook-verify flow identical in dev.
- **Push delivery** — FCM/APNs credentials. The token **registry** (`mp_push_token`) already ships;
  only delivery is gated.

The code **seams** for all three already exist (provider adapters in `backend/app/marketplace/`),
so the rest of Track 04 becomes a config/credential task once the business supplies keys. Do not
hardcode provider values.

---

## 3. Recommended merge order

```
05 (docs/ci)  →  01 (backend)  →  02 (frontend)  →  03 (mobile)  →  then 04 (integrations)
```

**Rationale**
1. **05 first** — docs + CI gates are additive and conflict with nothing. Landing the hardened CI
   pipeline first means tracks 01–03 are validated by the stricter gates as they merge.
2. **01 backend next** — the API contract is the dependency root. Frontend (02) and mobile (03)
   consume it; landing backend first means they rebase onto a stable contract instead of a moving one.
3. **02 frontend** — depends on the backend contract; admin-CRM screens call the marketplace admin API.
4. **03 mobile** — depends on the same backend contract (discovery, booking, auth, push-token register).
5. **04 integrations last** — flips providers from mock→live; wants everything else stable and is
   gated on credentials anyway.

**Conflict watch (from prior merges — see `docs/crm/` and the sibling session notes):**
- `backend/app/main.py` router registration, `backend/app/core/config.py`, and `frontend/src/config/admin-nav.ts`
  are historical union-merge hot-spots. Expect to re-resolve them whichever of 01/02 lands second.
- Mobile: the design system is **duplicated** byte-for-byte in `customer-app/src/design` and
  `pandit-app/src/design` (deliberate, to avoid EAS collision). Track 03 must keep them in sync.
- Alembic heads: keep a **single head**. Any new backend migration must chain off `de1035e6959b`.
  CI fails the build if `alembic heads` returns more than one line (see §5).

---

## 4. Architecture decisions (ADR index)

Lightweight ADRs capturing decisions that are **not** obvious from the code. Full architecture
narrative: [`ARCHITECTURE.md`](ARCHITECTURE.md). Pre-existing blueprint ADRs:
[`../architecture/master-blueprint/26_ARCHITECTURE_DECISIONS.md`](../architecture/master-blueprint/26_ARCHITECTURE_DECISIONS.md).

| ADR | Decision | Status | Rationale (short) |
|---|---|---|---|
| ADR-01 | **BFF proxy** keeps JWTs out of the browser | Accepted | Admin calls go through Next `/api/backend/*`; access token lives in an httpOnly cookie, refreshed transparently. |
| ADR-02 | **SQLite (dev) · Postgres (prod)** from one SQLAlchemy URL | Accepted | Zero-setup local; portable column types. `DATABASE_URL` normalised to `postgresql+psycopg` at runtime. |
| ADR-03 | **Additive, migrate-first** schema changes | Accepted | New tables / nullable columns / widened CHECKs only, so the currently-deployed code keeps working against the new schema; migrate **before** deploy. |
| ADR-04 | **Data-API lockdown + RLS** on the `public` schema | Accepted | Revoke PostgREST access from `anon`/`authenticated`; enable RLS on all app tables (owner `postgres` bypasses). Head `e7a1b2c3d4f5`, folded into `de1035e6959b`. See [`../security/DATABASE-SECURITY-AUDIT.md`](../security/DATABASE-SECURITY-AUDIT.md). |
| ADR-05 | **Provider adapters** for SMS/payments/push/geo/storage | Accepted | `mock`/`none`/`local`/`haversine` defaults in dev; real providers are env-swapped with the business logic unchanged. Enables Track 04 to be config-only. |
| ADR-06 | **On-demand ISR revalidation** webhook (backend → frontend) | Accepted | Published CMS edits appear without a redeploy; shared `REVALIDATE_SECRET`. Unset in prod = the "changes don't show up" failure mode. |
| ADR-07 | **Session pooler :5432 for migrations**, transaction pooler :6543 for the app | Accepted | Alembic/`pg_dump` need a session; the Vercel `DATABASE_URL` (:6543) cannot run them. See migration-history doc. |
| ADR-08 | **Mobile design system duplicated, not a shared package** | Accepted | Avoids EAS/monorepo resolution collisions; the two copies are kept byte-identical by hand. |

---

## 5. Test / CI status

CI (`.github/workflows/ci.yml`) gates every PR and every push to `main`. After Track 05 hardening
the pipeline is:

| Job | Gates |
|---|---|
| **Backend (PostgreSQL)** | ruff lint → `alembic upgrade head` on real Postgres+PostGIS → **single-head check** → `alembic downgrade`/re-upgrade round-trip → `pytest -q` |
| **Frontend** | `npm ci` → lint → `tsc --noEmit` typecheck → `next build` |
| **Mobile (customer + pandit)** | `npm ci` → `tsc --noEmit` on each Expo app |
| **Security (advisory)** | `pip-audit` (backend) + `npm audit --audit-level=high` (frontend) — non-blocking |

Baseline test counts (from sibling verification notes, on the consolidated release):
backend **pytest ~124 passed / 6 skipped** on Postgres; frontend `tsc` + `build` clean; both Expo
apps `tsc` clean. Each track must keep these green in its own PR.

**Known CI flake:** the frontend `next build` can transiently fail fetching Google Fonts
(`next/font` → `TypeError: Cannot read properties of null`). It is a network flake, not a code
regression — re-run the job.

---

## 6. Blockers

| # | Blocker | Owner / needs | Affects |
|---|---|---|---|
| B-1 | Live OTP delivery — MSG91 auth key + DLT template (code **ready**; set `OTP_PROVIDER=msg91` + `MSG91_*` in Vercel, redeploy, verify) | Business (external account) → Vercel env | Track 04 MSG91 go-live, real customer/partner login SMS |
| B-2 | Live payments — Razorpay live keys + webhook secret | Business (external account) | Track 04, real charges/payouts |
| B-3 | Push **delivery** — FCM/APNs credentials | Business (external account) | Track 04, notification delivery (registry already ships) |
| B-4 | Mobile store builds — Apple Developer + Google Play accounts | Business (external account) | Public app distribution (preview APKs exist — see onboarding doc) |
| B-5 | Supabase **PITR** not confirmed enabled (needs Pro plan + dashboard) | User (dashboard) | Disaster-recovery RPO — see backup doc, risk **R-1** |
| B-6 | Shared **dev** DB (`backend/panditji.db` on :8099) is in an inconsistent migration state | Any dev | Local booking create 500s; fix = fresh `alembic upgrade head` + reseed |
| B-7 | ~~Isolated beta Supabase DB~~ — **dropped**: requirement changed to test on the existing backend (pre-launch mode), no separate beta DB | — | n/a |
| B-8 | Expo/EAS login (account `sbsharma3434`) to run cloud APK builds on the `preview` profile (existing backend URL) | User (Expo account) | Internal-testing APK distribution — surfaced, not faked |
| B-9 | Local Android build toolchain — **no JDK, no configured Android SDK** on this workstation (only a stray Homebrew `sdkmanager`); apps use CNG | Any dev (install JDK 17 + Android SDK) | Local debug APK build — blocked; no APK produced/published |

None of B-1…B-9 block the dual-OTP PR itself — the auth code is complete and CI-green.
Pre-launch activation is the user setting the four prod Vercel vars + coordinating the
merge; B-1 is the later commercial MSG91 switch; B-8/B-9 are the APK build paths.

---

## 7. Next steps

1. **Review + merge this PR (05)** — docs/CI/env hardening. No code paths touched.
2. Land **Track 01 (backend)**, re-resolving `main.py` / `config.py` if needed; keep a single Alembic head.
3. Land **Track 02 (frontend)**, then **Track 03 (mobile)**, each rebased on the latest `main`.
4. When credentials arrive, start **Track 04 (integrations)**: flip providers to live, add the DLT
   template, wire the scheduler cron, confirm Supabase PITR (clears B-5).
5. Keep this file current: update §1 on any prod migration, §2 PR numbers as tracks land, §6 as
   blockers clear.

---

## 8. Resume checklist (for a future session)

- [ ] Read this file top-to-bottom; confirm §1 still matches `git log -1 origin/main` and
      `alembic current` on prod.
- [ ] Check which track branches still exist and whether their PRs merged (`gh pr list`).
- [ ] Read the sibling session hand-over notes (outside the repo, in the program's
      side-session-notes folder) for anything not yet folded in here.
- [ ] Before any prod DB work, read [`../production/PROD-MIGRATION-HISTORY.md`](../production/PROD-MIGRATION-HISTORY.md)
      and [`../production/BACKUP-RECOVERY-ROLLBACK.md`](../production/BACKUP-RECOVERY-ROLLBACK.md).
- [ ] Never self-merge, never deploy, never commit secrets.
