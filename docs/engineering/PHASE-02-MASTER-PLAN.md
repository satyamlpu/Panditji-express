# Panditji Express — Phase 02 Master Plan
### Complete Product Modernization, Integrations & Production Readiness

_Authoritative baseline: **`origin/main` @ `1c83a02`** (PR #35), Alembic head **`de1035e6959b`**, deployed to `panditji-express2.vercel.app` (backend) + `panditjiexpress.com` (web) on Supabase Postgres 17. Grounded in four code audits (backend, mobile ×2, CRM/website, DB/env) run 2026-12-01. Companion living doc: [`PHASE-02-EXECUTION-STATUS.md`](./PHASE-02-EXECUTION-STATUS.md)._

> **Guiding principle: build on the existing architecture; do not rebuild working features and do not create separate beta infrastructure.** The marketplace core (auth, booking, dispatch, finance ledger, geo, KYC, support) is already implemented, test-backed and deployed. Phase 02 is a **UI/UX transformation + external-provider adapters + a realtime layer**, not a rewrite.

---

## 0. Critical governance finding (resolved)

The repo currently has **branch drift**. The working checkout `feat/discovery-enrichment` is a stale linear chain (head `d5e2f3a4b6c7`, no push tokens / service areas / OTP gate). Production is `origin/main @ de1035e6959b`. **All Phase-02 work branches off `origin/main`.** Local `main` is also 8 commits behind `origin/main` — treat `origin/main` as truth. Stale worktrees (`feat/discovery-enrichment`, `premium-mobile-ui-ux`, etc.) are **not** touched by this program.

---

## 1. Current-state summary (what already exists — reuse, don't rebuild)

| Capability | State on `origin/main` | Evidence |
|---|---|---|
| Per-kind JWT + Argon2id + **DB-side RBAC** (role/status re-read every request) | ✅ built, hardened | `core/security.py`, `marketplace/principals.py`, `api/deps.py` |
| Dual-provider OTP (none/console/msg91) + **prelaunch DEV-OTP allowlist gate** (fail-closed) | ✅ built (#35) | `marketplace/sms.py`, `marketplace/otp.py`, `core/config.py` |
| Booking state machine (14 states) + **concurrency-safe accept** (row lock + partial unique index) | ✅ built, tested | `marketplace/dispatch.py`, `models.py` `uq_dispatch_one_accepted` |
| Dispatch / nearest-eligible matching (ranked, radius, preferred-pandit) | ✅ built, tested | `dispatch.py:_rank_candidates` |
| Finance ledger (commission/fee/payable/refund/payout), idempotent, over-refund/double-payout guards | ✅ built, tested | `marketplace/finance.py`, `models.py` `mp_ledger_entry` |
| Payment trust boundary (paid only on **signed webhook**, never client) + Razorpay signature verifiers | ✅ plumbing; ⛔ live PSP unwired | `routers/payments.py`, `payment_providers.py` |
| PostGIS geo: `base_geog geography(Point,4326)` + GiST + `ST_DWithin`, dual backend | ✅ built, tested | `marketplace/geo.py`, `GEO_BACKEND` |
| Push-token **registry** (`mp_push_token`, `/push-token`) | ✅ registry; ⛔ no send path | `marketplace/push.py` |
| Service areas (`mp_service_area`) | ✅ table exists | `models.py:486` |
| KYC private storage (path-traversal guard, MIME allowlist, audited download) | ✅ built | `marketplace/storage.py` |
| In-app notifications | ✅ built | `marketplace/notify.py` |
| Supabase **RLS lockdown** (all tables, owner-bypass) + Data-API revoke | ✅ live in prod | migration `e7a1b2c3d4f5` |
| Admin CRM: Partners/KYC, Bookings+dispatch, Finance (payments/refunds/payouts/ledger), Support, Reviews, Analytics, Operations; BFF auth w/ silent refresh | ✅ built | `frontend/src/app/admin/**`, `api/backend/[...path]` |
| Public website (SSR + revalidate, SEO/JSON-LD, sitemap/robots, CMS-driven) | ✅ built | `frontend/src/app/(site)/**` |
| Mobile apps (both): auth, discovery, booking, tracking(text), earnings, KYC upload, i18n, offline, Sentry | ✅ core built | `customer-app/`, `pandit-app/` |
| CI on real Postgres+PostGIS; branch protection on `main` | ✅ | `.github/workflows/ci.yml` |

## 2. Gaps Phase 02 must close (grounded)

**Design / UX (largest net-new, no external credentials):**
- No dark mode anywhere (mobile `userInterfaceStyle:"light"` locked; CRM has no `darkMode`). No theme provider; no typography tokens; styling is token-colored but **heavily inline**.
- Two **diverging** component libraries (customer vs pandit `ui.tsx`); emoji used as the entire icon system; demo/fake copy surfaced ("Pandit in 15 min", Kanpur-only coords, cosmetic coupon); copy not localized despite i18n scaffold.
- CRM: Customers module is a stub; no role-based **UI** gating; tracking = coordinates not a map; no notification-log / global-audit views; marketplace tables lack pagination/sorting; website has no partner-registration page.

**Integrations (adapters into existing seams; gated on external credentials):**
- **Payments**: wire Razorpay order-create + checkout into the existing signed-webhook + ledger path (do **not** change ledger math). Needs keys. Keep **test mode** until live activation is explicitly approved.
- **Maps/Location**: no geocoding/routing/map-tiles provider; ETA is straight-line (`eta.py`); customer/booking coords are plain floats. Needs Google Maps/Places/Routes keys (billing).
- **Push delivery**: registry exists; no FCM/Expo send. Needs FCM project.
- **Realtime**: HTTP poll/ping only; Vercel can't hold sockets. Decision: **Supabase Realtime** (authenticated) with **polling fallback**; DB stays source of truth.
- **Dispatch durability**: offer-expiry is lazy `tick()`; add a scheduler (cron already seam'd via `/scheduler/dispatch-due`).

**New tables required** (all must `ENABLE ROW LEVEL SECURITY` in-migration — prod RLS makes un-RLS'd tables anon-reachable via PostgREST): `payment_webhook_event`, `booking_location_event`, `notification_delivery_attempt`, `integration_audit_log` (+ optional `payment_order`/`payment_transaction` split, `partner_location_state` if GPS history needed).

## 3. Architecture (target)

```
                         ┌──────────────────────────────────────────┐
  Customer App (Expo) ───┤                                          │
  Partner App  (Expo) ───┤   FastAPI modular monolith (Vercel)      │──► Supabase Postgres 17
  Admin CRM   (Next)  ───┤   /api/v1 (public, mp, mp/admin)         │     (RLS, PostGIS, pooler)
  Website     (Next)  ───┤   JWT per-kind · DB-side RBAC            │
                         │   dispatch · finance · geo · otp · push  │──► Supabase Storage (KYC/media)
                         └───────┬───────────────┬──────────────────┘
                                 │               │
                   signed webhooks│               │ send/verify
                                 ▼               ▼
                            Razorpay        FCM / Expo Push      Google Maps/Places/Routes
                            (test→live)     (Android/iOS)        (restricted keys)
                                 ▲
                   Supabase Realtime (authenticated channels) + polling fallback
                   — delivery only; persistent DB state is authoritative
```

**Module dependencies (tracks):** A (design system) ⟶ B/C (app redesigns) and G (CRM/website). D (payments), E (maps), F (dispatch+push+realtime) are backend-led, depend on A only for their UI surfaces, and are gated on credentials. H (security/perf) and I (migrations/CI/builds/release) cut across all. **A must land before B/C/G screen work.**

## 4. Proposed folder structure

Adapt to existing conventions — **not** a filesystem rewrite. Backend already uses `app/{api,marketplace,core,db,models,services}`; new integrations go under `marketplace/` (e.g. `payment_providers.py` extended, a `realtime.py`, a `pushsend.py`) + new models in `marketplace/models.py`. Mobile: introduce **one shared design-system module** consumed by both apps (`src/theme/` tokens + `ThemeProvider`, `src/components/ui/` primitives), replacing the two diverging `ui.tsx`. CRM: layer a `theme/` (token + dark mode) and finish `features/*`. Full target tree: [`docs/architecture/INTEGRATION-ARCHITECTURE.md`](../architecture/INTEGRATION-ARCHITECTURE.md).

## 5. Database requirements

- New tables (§2) created via **drift-safe** Alembic migrations authored on `origin/main` (parent = `de1035e6959b`), additive/nullable, `IF NOT EXISTS`, PG-only CHECK + partial unique indexes mirrored in models, **RLS enabled in-migration**.
- Apply via **session pooler :5432** (not the 6543 txn pooler), `SET lock_timeout/statement_timeout` in-transaction, split long statements. Backup + restore-test before prod apply.
- No destructive ops. Preserve all production records. ERD + per-table spec in the architecture doc.

## 6. API contracts

Preserve existing envelopes (`core/errors.py`) and the `/api/v1/{public,mp,mp/admin}` prefixes. New contracts (documented before dependent FE work): `POST /mp/payments/razorpay/order` (+ `/webhooks/razorpay` signed), `GET /mp/geo/geocode|route`, `POST /mp/partner/location` (extended for live events), realtime channel auth, `POST /mp/push-token` (exists) + delivery logging. Backward-compatible only.

## 7. Implementation phases & acceptance criteria

| Track | Scope | Depends on | Acceptance |
|---|---|---|---|
| **A** Design system | tokens (color light/dark, type, spacing, radius, shadow, motion), `ThemeProvider` (light/dark/system, persisted, instant), shared UI primitives (both apps) + CRM dark-mode infra | — | Theme switch works w/o restart; AA contrast validated; no hardcoded screen colors in new components; one shared lib |
| **B** Customer app redesign | all screens re-skinned on A; booking flow simplified; real data only | A | Every screen in light/dark; no fake copy; flows pass |
| **C** Partner app redesign | dashboard, Rapido-style offer UI (server-authoritative countdown), earnings, availability | A | State machine preserved; offer UX; light/dark |
| **D** Payments (Razorpay) | order-create + checkout + signed webhook into existing ledger; refunds; receipts | A (UI) | Test-mode E2E; webhook sig verified; idempotent; ledger math unchanged |
| **E** Maps/Location | Google Maps/Places/Routes; GPS; address picker; road ETA; map tracking | A (UI) | Restricted keys; no straight-line-as-road; graceful perms |
| **F** Dispatch+Push+Realtime | durable scheduler; FCM/Expo send at Notification points; Supabase Realtime + polling fallback; original alert sound+haptics | A | No dup alerts; stops on accept/expire; DB authoritative |
| **G** CRM + website | dark mode; Customer module; RBAC UI gating; map tracking; notif/audit views; table pagination; partner-registration page; website polish | A | Real data; RBAC hides nav; AA |
| **H** Security/Perf/Reliability | Redis/Upstash rate-limit store; monitoring; N+1/geo query tuning; mobile perf | cross | Measured before/after; no weakened controls |
| **I** Migrations/CI/Builds/Release | new tables+RLS; CI extensions; EAS APKs; deploy in dependency order; rollback | all | CI green; APKs install; prod health verified |

## 8. Security requirements

Preserve every existing control. DEV-OTP stays allowlist-only, server-side, rate-limited, single-use, time-limited, no staff, fail-closed, disabled in commercial mode. Never trust client payment amounts/success. Webhook replay protection (raw-body signature + idempotency table). Booking race protection (keep locks+unique index). Location privacy (purpose-limited, cleared post-booking, no exposure to unrelated users). Restricted platform-specific Maps keys — never ship an unrestricted server key in an app. Secret scanning; no secrets in source/logs/docs/chat. New tables RLS-enabled. **Do not auto-overwrite admin password on deploy** (keep seed separate from account management). Full checklist: [`docs/testing/PRODUCTION-TEST-PLAN.md`](../testing/PRODUCTION-TEST-PLAN.md).

## 9. Provider requirements (external — gate D/E/F)

| Provider | Needed | Gates | Notes |
|---|---|---|---|
| Razorpay | test Key ID+Secret+Webhook Secret (live later, on approval) | D | keep **test mode** until explicit live approval; no real payouts |
| Google Maps Platform | API key + billing; restricted Android/iOS/Server keys; Maps SDK, Places, Geocoding, Routes | E | **paid** — user enables; I will not activate |
| Firebase / FCM | project + `google-services.json` (+ APNs key for iOS later) | F push | |
| MSG91 | auth key + sender + DLT template (prod OTP) | launch | replaces DEV-OTP at commercial launch |
| Supabase | confirm KYC private bucket + `STORAGE_BACKEND=supabase`; Realtime within plan limits | KYC, F | reuse existing project |
| Redis/Upstash | URL/token | H (rate-limit at scale) | optional for pre-launch |
| Sentry | DSNs (backend + 2 apps) | H monitoring | optional |

## 10. Estimated external operating cost (order-of-magnitude, pre-scale)

| Service | Pre-launch / low volume | Notes |
|---|---|---|
| Vercel + Supabase | existing plans (Free/low) | no new infra |
| Razorpay | 0 fixed; ~2% per live txn | test mode free |
| Google Maps Platform | free monthly credit covers low volume; then per-call (Maps SDK/Places/Routes each metered) | **restrict keys + set quotas**; largest variable cost |
| FCM / Expo Push | free tier covers launch | |
| MSG91 SMS | per-SMS + DLT setup | India regulatory lead time |
| Sentry / Upstash | free tiers for launch | |

Exact figures depend on volume + provider plans; **nothing paid is activated without approval**.

## 11. Deployment strategy

Per-track **focused branch → PR → CI green → merge → Vercel auto-deploy**, in dependency order (A → B/C/G → D/E/F → I). Migrations applied manually to prod (session pooler) with backup first, **only on explicit approval** (per standing instruction). **Feature-flag** every incomplete integration (`payment_provider`, `geo_backend`, provider env gates) so unfinished work can't go public. EAS Cloud builds for APKs (check status/quota before re-triggering; native changes = fresh build). Verify backend+frontend health after each critical deploy.

## 12. Rollback strategy

- **Code**: Vercel instant rollback to prior deployment; PRs revertable; feature flags off = integration disabled without redeploy.
- **DB**: backup + restore-tested before each migration; migrations additive/reversible; drift-safe guards. Rollback = flip flag + (if needed) `downgrade` the specific additive migration. Detailed runbook: [`docs/operations`] (to be added in Track I) + existing `docs/production/ROLLBACK-PLAN.md`.

## 13. Testing strategy

Unit (backend pytest on real PG/PostGIS) · integration (webhook/dispatch/finance) · API E2E · **physical-device E2E** (not emulator/API-only) · theme/visual (every screen light/dark/system, hi/en, contrast) · failure scenarios (invalid/expired OTP, payment fail/pending, dup webhook, refund, simultaneous accept, timeout, GPS/notif denied, offline). Track all test records for cleanup; payments test-mode only. Full matrix: [`docs/testing/PRODUCTION-TEST-PLAN.md`](../testing/PRODUCTION-TEST-PLAN.md).

---

_This plan is the contract for Phase 02. Progress is tracked in [`PHASE-02-EXECUTION-STATUS.md`](./PHASE-02-EXECUTION-STATUS.md); it is updated as each track lands._
