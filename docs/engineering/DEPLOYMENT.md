# Deployment Workflow — Pandit Ji Express

> How code gets to production and how the mobile apps are built. For the DB
> migration procedure see [`../production/PROD-MIGRATION-RUNBOOK.md`](../production/PROD-MIGRATION-RUNBOOK.md);
> this doc is the app/build side. **Agents do not deploy** — these are human steps.

## 1. Topology

| Surface | Host | Trigger |
|---|---|---|
| Frontend (public + admin) | Vercel (`panditjiexpress.com`) | push to `main` → auto-deploy |
| Backend (FastAPI) | Vercel project `panditji-express2` (also Render-ready via `render.yaml`) | push to `main` → auto-deploy |
| Database | Supabase Postgres 17 | migrations run manually (session pooler) |
| Mobile | EAS Build (Expo) → APK/AAB / store | manual `eas build` |

Backend serverless config: [`backend/vercel.json`](../../backend/vercel.json). Native
(non-serverless) alternative: [`render.yaml`](../../render.yaml) — Render → New →
Blueprint → connect repo; set `DATABASE_URL` + `REVALIDATE_SECRET` in the dashboard.

## 2. Standard release (web)

**Golden rule — migrate-first.** Every migration is additive, so the currently
deployed code keeps working against the new schema; the reverse order would 500.

1. **Green CI** on the PR (backend / frontend / mobile; security + restore-drill are
   advisory). Required approvals in place.
2. **Backup** prod (`backend/ops/backup_db.sh` via the session pooler, or Supabase
   dashboard) — see [`../production/BACKUP-RECOVERY-ROLLBACK.md`](../production/BACKUP-RECOVERY-ROLLBACK.md).
3. **Apply DB migrations** to prod **before** merging:
   `cd backend && DATABASE_URL=<session-pooler :5432> alembic upgrade head`; confirm a
   single head. Full procedure + drift handling: [`../production/PROD-MIGRATION-RUNBOOK.md`](../production/PROD-MIGRATION-RUNBOOK.md).
4. **Merge** the PR into `main` (squash). Vercel auto-deploys **both** projects.
5. **Verify** (post-deploy):
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" https://panditji-express2.vercel.app/health      # 200
   curl -s -o /dev/null -w "%{http_code}\n" https://panditji-express2.vercel.app/health/db   # 200
   curl -s -o /dev/null -w "%{http_code}\n" https://panditji-express2.vercel.app/api/v1/mp/discovery/services  # 200
   ```
   Then smoke-test admin login + a public page render.
6. **Rollback** if needed: Vercel → promote the previous deployment (instant). DB is
   additive, so a code revert is usually enough — see [`../production/ROLLBACK-PLAN.md`](../production/ROLLBACK-PLAN.md).

## 3. Environment / secrets

Set in the **host dashboard**, never committed (see [`ENVIRONMENT.md`](ENVIRONMENT.md)):
backend needs real `JWT_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `REVALIDATE_SECRET`
(matching the frontend), a Postgres `DATABASE_URL` (transaction pooler :6543 for the
app), `CORS_ORIGINS`, `SITE_URL`. Feature-gated extras (`SUPABASE_*`, `SCHEDULER_SECRET`,
`SENTRY_DSN`, `MSG91_*`, `RAZORPAY_*`, `REDIS_URL`) stay dormant until set.

Storage buckets to create when enabling those features: **private** `kyc-private`
(KYC docs) and **public** `media-public` (Media Library) — kept separate on purpose.

## 4. Mobile APK / app builds (EAS)

Both apps build with EAS (`customer-app/eas.json`, `pandit-app/eas.json`). Bundle IDs:
`com.panditjiexpress.customer` and `com.panditjiexpress.partner`.

```bash
cd customer-app   # or pandit-app
npx eas-cli@latest build --profile preview --platform android   # APK for testers
```
- The **preview** profile points the app at the **prod** backend
  (`EXPO_PUBLIC_API_BASE=https://panditji-express2.vercel.app`) → prod DB must already
  be migrated before testers use a preview build.
- **Bump `android.versionCode`** so testers don't get served the previous build.
- The design system is duplicated byte-for-byte across both apps; to change it, edit
  `customer-app/src/design`, then
  `rm -rf pandit-app/src/design && cp -R customer-app/src/design pandit-app/src/design`.
- **OTA JS updates:** `eas update` pushes a JS-only change to a channel without a new
  native build; native changes require a fresh `eas build`.
- Store distribution (Play/App Store) needs Apple Developer + Google Play accounts —
  **external blocker B-4**; until then, distribute signed APKs / TestFlight. The public
  `/download` page shows **Coming soon** until a real build is marked active in
  **Admin → App Releases** (it never renders fake links).

Reference: [`../development/MOBILE-BUILD-STATUS.md`](../development/MOBILE-BUILD-STATUS.md),
[`../mobile/`](../mobile/).

## 5. Scheduled jobs

- **DB backup:** [`.github/workflows/backup.yml`](../../.github/workflows/backup.yml) —
  daily, needs the `DATABASE_URL` repo secret (session pooler).
- **Scheduled-booking dispatch:** set `SCHEDULER_SECRET` and add an external cron
  (Vercel Cron / GitHub Action) POSTing `/api/v1/mp/admin/scheduler/dispatch-due` with
  header `X-Scheduler-Token`. Unset secret = endpoint disabled (503, safe).

## 6. Related
- [`ARCHITECTURE.md`](ARCHITECTURE.md) · [`ONBOARDING.md`](ONBOARDING.md) · [`TROUBLESHOOTING.md`](TROUBLESHOOTING.md)
- [`../production/`](../production/) — migration, rollback, backup, go-live
