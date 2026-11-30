# System Architecture — Pandit Ji Express

> Describes the **actually implemented** system as of `main` @ `f052be9` (prod head
> `de1035e6959b`). Where the original [`../../README.md`](../../README.md) and the
> [`../architecture/master-blueprint/`](../architecture/master-blueprint/) describe
> intent/aspiration, this doc describes what ships. When they disagree, the running
> code wins.

## 1. What the platform is

A service-commerce platform for booking pujas, with four surfaces over one backend:

1. **Public website** (Next.js) — SEO-first marketing/content site + booking entry.
2. **Admin / CRM** (Next.js, protected) — content CMS **and** a marketplace back-office
   (partners/KYC, bookings/dispatch, finance, support, ops, service areas, releases).
3. **Customer app** (Expo/React Native) — discover services, book, track, pay, support.
4. **Partner (pandit) app** (Expo/React Native) — onboarding/KYC, job offers, lifecycle,
   earnings.

It began as a content-driven site and grew a full **marketplace** domain (the `mp_*`
tables and `/api/v1/mp/*` routes). Both halves live in one FastAPI backend and one
Postgres database.

## 2. High-level diagram

```
          ┌─────────────┐     ┌──────────────┐     ┌──────────────┐
          │ Public web  │     │ Customer app │     │ Partner app  │
          │ (Next SSR)  │     │  (Expo RN)   │     │  (Expo RN)   │
          └──────┬──────┘     └──────┬───────┘     └──────┬───────┘
     server-to-server │   EXPO_PUBLIC_API_BASE │          │
      (tagged fetch)  │        (direct HTTPS)  │          │
          ┌───────────▼──────────┐             │          │
          │  Next.js BFF proxy   │  admin only │          │
          │  /api/backend/*      │  (httpOnly  │          │
          │  attaches JWT cookie │   cookie)   │          │
          └───────────┬──────────┘             │          │
                      │                         │          │
                      ▼                         ▼          ▼
          ┌───────────────────────────────────────────────────┐
          │              FastAPI backend  (/api/v1)            │
          │  auth · public · admin CMS · marketplace (mp_*)    │
          │  provider adapters: sms · payment · push · geo ·   │
          │                     storage                        │
          └───────────────┬───────────────────────────────────┘
                          │ SQLAlchemy 2 (async) · Alembic
                          ▼
          ┌───────────────────────────────────────────────────┐
          │   PostgreSQL (Supabase, prod) / SQLite (dev)       │
          │   RLS enabled · Data-API revoked · PostGIS (geo)   │
          └───────────────────────────────────────────────────┘
   Published content → backend POSTs frontend /api/revalidate (ISR, no redeploy)
```

## 3. Repository / folder structure

```
Panditji Express/
├── backend/              FastAPI service
│   ├── app/
│   │   ├── main.py           app factory, middleware, router registration, /health
│   │   ├── core/             config (Settings), security, errors, middleware
│   │   ├── db/               engine/session, base
│   │   ├── models/           SQLAlchemy models — CMS/content domain
│   │   ├── schemas/          Pydantic request/response schemas
│   │   ├── services/         cross-cutting services
│   │   ├── api/routers/      auth, public, admin_* (CMS/CRM admin endpoints)
│   │   └── marketplace/      the marketplace domain (see §5)
│   │       └── routers/      mp_auth, mp_customer, mp_pandit, mp_discovery,
│   │                         mp_payments, mp_admin*, ...
│   ├── alembic/versions/     migration chain (single head de1035e6959b)
│   ├── tests/                pytest suite (~35 files, incl. concurrency on PG)
│   ├── ops/                  backup_db.sh, restore_drill.sh, RESTORE_RUNBOOK.md
│   ├── seed.py / seed_marketplace.py   placeholder content + marketplace seed
│   ├── pyproject.toml        ruff + pytest config
│   └── vercel.json / requirements.txt
├── frontend/             Next.js 15 (App Router)
│   └── src/
│       ├── app/(site)/       public SSR/ISR pages
│       ├── app/admin/        protected admin + CRM (website + marketplace areas)
│       ├── app/api/          BFF proxy + /api/revalidate webhook
│       ├── components/       ui / site / admin components
│       ├── features/         content, services, media, releases, seo, staff,
│       │                     enquiries, marketplace (per-feature api.ts + UI)
│       └── lib/              serverApi, types, helpers
├── customer-app/         Expo app — com.panditjiexpress.customer
├── pandit-app/           Expo app — com.panditjiexpress.partner
│   └── (each) src/app/        expo-router screens
│       src/design/            design system (DUPLICATED byte-for-byte across apps)
├── docs/                 engineering / production / architecture / audit / ...
├── .github/workflows/    ci.yml, backup.yml
└── render.yaml           Render blueprint (backend); frontend is Vercel
```

## 4. Request flow & the BFF

- **Public pages** are Server Components that fetch the backend **server-to-server**
  with tagged, cached `fetch`es → crawlable HTML + ISR. No JWT in the browser.
- **Admin** is a protected area; every data call goes through the Next **BFF proxy**
  (`/api/backend/*`), which attaches the access token from an **httpOnly cookie** and
  transparently refreshes it (rotating refresh token). Tokens never reach browser JS.
- **Mobile apps** call the backend directly over HTTPS (`EXPO_PUBLIC_API_BASE`), using
  their own token storage; marketplace auth is OTP-based (see §6).
- **Publish → reflect:** when an admin publishes content, the backend POSTs the
  frontend's `/api/revalidate` webhook (shared `REVALIDATE_SECRET`) → affected pages
  re-render on the next request. Routine content edits **never** need a redeploy
  (ADR-06). If the webhook env is unset in prod, edits only surface on the slow ISR
  fallback — the classic "my changes don't show up" bug.

## 5. Backend modules & responsibilities

All routes are under `/api/v1`. Registration is in `backend/app/main.py`.

**CMS / content + admin** (`app/api/routers/`):
`auth` (`/api/v1/auth`) · `public` (`/api/v1/public`) · and the admin CRUD routers
`admin_services`, `admin_categories`, `admin_locations`, `admin_testimonials`,
`admin_faqs`, `admin_pages`, `admin_banners`, `admin_settings`, `admin_media`,
`admin_system`, `admin_enquiries`, `admin_releases`, `admin_staff`.

**Marketplace** (`app/marketplace/` + `app/marketplace/routers/`):
- `mp_auth` (`/api/v1/mp/auth`) — OTP login for customers/partners.
- `mp_customer` (`/api/v1/mp/customer`) — profile, addresses, bookings, tickets.
- `mp_pandit` / `mp_partner` (`/api/v1/mp/pandit`, `/api/v1/mp/partner`) — onboarding,
  KYC, job offers, lifecycle, earnings.
- `mp_discovery` (`/api/v1/mp/discovery`) — services/pandits discovery (ETA,
  experience, specialisation enrichment).
- `mp_payments` (`/api/v1/mp/payments`) — order creation + provider webhook.
- `mp_admin*` (`/api/v1/mp/admin/...`) — back-office: audit, customers, partners, ops,
  system-health, service-areas, finance, finance-reports, support.
- Domain seams: `dispatch`, `eta`, `geo`, `finance`, `notify`, `otp`, `sms`,
  `payment_providers`, `push`, `storage`, `support`, `principals`, `serialize`.

**Provider adapters (ADR-05)** keep business logic identical while the backing service
is env-swapped:

| Seam | Dev default | Prod option | Env |
|---|---|---|---|
| SMS/OTP | `none` / `console` | `msg91` (DLT) | `SMS_PROVIDER`, `MSG91_*` |
| Payments | `mock` | `razorpay` | `PAYMENT_PROVIDER`, `RAZORPAY_*`, `PAYMENT_WEBHOOK_SECRET` |
| Push | registry only | FCM/APNs | (delivery creds external) |
| Geo | `haversine` | `postgis` | `GEO_BACKEND` |
| KYC storage | `local` | `supabase` (private) | `STORAGE_BACKEND`, `SUPABASE_*` |
| Media storage | `local` | `supabase` (public) | `MEDIA_STORAGE_BACKEND`, `SUPABASE_MEDIA_BUCKET` |

## 6. Auth & authorization

- **Admin/staff:** email+password → Argon2id hash → JWT access (15 min) + rotating
  refresh (7 d) in an httpOnly cookie via the BFF. RBAC via a `require_staff`/role
  dependency; roles & permissions matrix shipped (Module 04). Audit via `audit()` →
  `audit_log`.
- **Marketplace (customers/partners):** phone + **OTP**. OTP codes are stored as
  `HMAC-SHA256(pepper‖JWT_SECRET, "phone:code")` with a 5-minute TTL — a leaked OTP
  table can't be brute-forced without the server secret.
- **Secrets validation:** the app refuses to boot in production with default
  `JWT_SECRET` / `PAYMENT_WEBHOOK_SECRET` / `REVALIDATE_SECRET` (see
  [`ENVIRONMENT.md`](ENVIRONMENT.md)).

## 7. Database, schema & migrations

- **Engine:** SQLAlchemy 2 async; one `DATABASE_URL` for app + Alembic, normalised to
  `postgresql+psycopg` (ADR-02). SQLite in dev, Postgres (Supabase) in prod.
- **Schema:** 36 application tables — content/CMS (`service`, `category`, `location`,
  `page`, `faq`, `testimonial`, `homepage_section`, `media_asset`, `content_revision`,
  `setting`, `redirect`, `booking_enquiry`, `admin_user`, `audit_log`, `refresh_token`,
  `service_location`, `app_release`) and marketplace (`mp_*`: customers, pandits,
  bookings + events, dispatch, payments/ledger/refund/payout, reviews, support
  tickets/messages, notifications, otp codes, push tokens, service areas, capabilities,
  verification documents). Full ERD: [`../architecture/master-blueprint/09_DATABASE_ERD.md`](../architecture/master-blueprint/09_DATABASE_ERD.md).
- **Migrations:** Alembic, **single head** (CI enforces it). Rules: additive-only,
  migrate-first (ADR-03). Current prod head `de1035e6959b`. New migrations chain off it.
- **Security:** RLS enabled on all 36 tables; Supabase Data API revoked from
  `anon`/`authenticated`. Backend connects as owner `postgres` (bypasses RLS). See
  [`../security/DATABASE-SECURITY-AUDIT.md`](../security/DATABASE-SECURITY-AUDIT.md) and
  the full history in [`../production/PROD-MIGRATION-HISTORY.md`](../production/PROD-MIGRATION-HISTORY.md).
- **Geo:** PostGIS extension in prod; dispatch eligibility via indexed `ST_DWithin`
  (`GEO_BACKEND=postgis`), Python haversine fallback in dev.

## 8. Security configuration (summary)

Argon2id password hashing · JWT out of the browser (BFF) · httpOnly refresh cookie
(auto-secure in prod) · security-headers middleware · rate limiting (in-proc, or
Redis/Upstash when scaled) · OTP peppered-HMAC storage · HTTPS payment webhook
signature verification + idempotency · private KYC storage separate from public media ·
Data-API lockdown + RLS · boot-time secret validation · verbose errors off in prod.
Deep dives: [`../security/DATABASE-SECURITY-AUDIT.md`](../security/DATABASE-SECURITY-AUDIT.md),
[`../architecture/master-blueprint/11_SECURITY_ARCHITECTURE.md`](../architecture/master-blueprint/11_SECURITY_ARCHITECTURE.md).

## 9. Testing

- **Backend:** pytest (`asyncio_mode=auto`), ~35 test files. Baseline ~124 passed /
  6 skipped. Includes `test_marketplace_concurrency.py` (booking/payment `SELECT … FOR
  UPDATE` row-lock guards — only meaningful on Postgres, so CI runs the suite on real
  PostgreSQL+PostGIS), `test_security.py`, `test_ratelimit.py`, geo PostGIS, finance,
  dispatch, verification, etc.
- **Frontend:** `next lint` + `tsc --noEmit` + `next build`.
- **Mobile:** `tsc --noEmit` on both Expo apps.
- **CI** gates all of the above on every PR; see [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)
  and §5 of [`MASTER-EXECUTION-STATUS.md`](MASTER-EXECUTION-STATUS.md). Strategy doc:
  [`../architecture/master-blueprint/19_TESTING_AND_QA_STRATEGY.md`](../architecture/master-blueprint/19_TESTING_AND_QA_STRATEGY.md).

## 10. Configs (per-project, by design)

No monorepo-root lint/type config — each surface owns its own, which keeps CI jobs
independent and avoids a root config fighting framework defaults (KISS/YAGNI):

| Surface | Lint | Types | Format |
|---|---|---|---|
| backend | ruff (`backend/pyproject.toml`, line 100, `E,F,I,B,UP,SIM,RUF`) | — | ruff |
| frontend | ESLint (`frontend/.eslintrc.json`, `next/core-web-vitals`) | `frontend/tsconfig.json` (strict) | — |
| customer-app / pandit-app | `expo lint` (`eslint.config.js`) | `*/tsconfig.json` | — |

The only repo-root config is [`../../.editorconfig`](../../.editorconfig) — editor-agnostic
indentation/charset that defers to the above. Deployment lives in `render.yaml` (backend)
and `backend/vercel.json`; mobile builds in `customer-app/eas.json` + `pandit-app/eas.json`.

## 11. Related docs
- [`DEPLOYMENT.md`](DEPLOYMENT.md) — deploy workflow + mobile APK builds
- [`ONBOARDING.md`](ONBOARDING.md) — run it locally in 10 minutes
- [`TROUBLESHOOTING.md`](TROUBLESHOOTING.md) — common failures
- [`ENVIRONMENT.md`](ENVIRONMENT.md) · [`MASTER-EXECUTION-STATUS.md`](MASTER-EXECUTION-STATUS.md)
- API contracts: [`../architecture/master-blueprint/08_API_CONTRACTS.md`](../architecture/master-blueprint/08_API_CONTRACTS.md)
