# Troubleshooting — Pandit Ji Express

Common failures and their real causes, drawn from actual incidents and the sibling
session notes. Symptom → cause → fix.

## Content / CMS

**"My admin changes don't show up on the public site."**
→ On-demand ISR revalidation is not firing. In prod this means `FRONTEND_REVALIDATE_URL`
/ `REVALIDATE_SECRET` are unset or mismatched, so the backend's publish webhook silently
no-ops and edits only surface on the slow time-based ISR fallback.
**Fix:** set `FRONTEND_REVALIDATE_URL` to the deployed frontend's `/api/revalidate` and
make `REVALIDATE_SECRET` identical on backend and frontend. (The footer showing
`+91 00000 00000` / `hello@panditjiexpress.in` is different — those are **seed
placeholders**; edit them in Admin → Settings.)

## Database / migrations

**`alembic heads` shows two lines / "multiple heads".**
→ Two branches of the chain weren't merged. CI fails the "single head" gate on this.
**Fix:** add a merge revision so there is one head; new migrations chain off
`de1035e6959b`. See [`../production/PROD-MIGRATION-HISTORY.md`](../production/PROD-MIGRATION-HISTORY.md).

**Migration errors `relation/column already exists` on prod.**
→ Schema **drift**: an object was created out-of-band and Alembic doesn't know. This is
exactly what the CMS-media block hit in Nov 2026.
**Fix:** use the drift-safe pattern (`IF NOT EXISTS` / `pg_constraint`-guarded) for the
drifted block only, keep everything else strict. Template:
[`../production/PROD-MIGRATE-driftsafe-EXECUTED.sql`](../production/PROD-MIGRATE-driftsafe-EXECUTED.sql).

**Migration hangs or gets killed on Supabase.**
→ The transaction pooler (:6543) can't run migrations, and the session pooler kills long
single statements.
**Fix:** connect on the **session pooler, port 5432**; `SET lock_timeout='5s';
SET statement_timeout='180s';` after `BEGIN`; keep each statement short (e.g. unroll a
big `DO` loop). Use a v17 client for PG 17 prod.

**Local booking create returns 500 (`mp_booking` missing a column).**
→ The shared dev SQLite DB is in an inconsistent migration state (blocker B-6).
**Fix:** delete `backend/panditji.db`, then `alembic upgrade head && python seed.py &&
python seed_marketplace.py`.

**Every API call 500s right after enabling RLS in prod.**
→ The backend is connecting as a non-owner role, so RLS now filters it.
**Fix:** ensure prod `DATABASE_URL` is the table-owner `postgres` role (owner bypasses
RLS). See [`../security/DATABASE-SECURITY-AUDIT.md`](../security/DATABASE-SECURITY-AUDIT.md).

## Backend boot / config

**App refuses to start in production.**
→ `validate_runtime()` blocks boot while `JWT_SECRET` / `PAYMENT_WEBHOOK_SECRET` /
`REVALIDATE_SECRET` are still their public defaults.
**Fix:** set each to a real, unique value in the host dashboard. See [`ENVIRONMENT.md`](ENVIRONMENT.md).

**KYC uploads / thumbnails vanish after a while in prod.**
→ `STORAGE_BACKEND=local` / `MEDIA_STORAGE_BACKEND=local` on a serverless/ephemeral FS.
**Fix:** set `=supabase` with the right bucket (`kyc-private` private, `media-public`
public) and the `SUPABASE_*` keys.

**Prod backend 500s on image handling / `/download`.**
→ Pillow missing from the serverless deps (the Nov 2026 hotfix, PR #29).
**Fix:** ensure `Pillow>=11` is in `backend/requirements.txt` (it is on `main`).

## CORS / mobile

**Mobile/web app can't reach the backend (CORS error).**
→ The app's origin isn't in `CORS_ORIGINS`.
**Fix:** add it to `backend/.env` (`CORS_ORIGINS`) and restart the backend. Android
emulator reaches the host at `http://10.0.2.2:8099`.

**Testers see the old UI in a new APK.**
→ `android.versionCode` wasn't bumped.
**Fix:** bump it and rebuild (`eas build`). JS-only fixes can go via `eas update`.

## CI

**Frontend `next build` fails fetching Google Fonts (`Cannot read properties of null`).**
→ A transient `next/font` network flake, not a code regression.
**Fix:** re-run the job.

**`npm ci` fails in CI.**
→ `package-lock.json` out of sync with `package.json`.
**Fix:** run `npm install` locally, commit the updated lockfile.

**Mobile typecheck fails in CI only.**
→ Usually a type that resolves against locally-cached `node_modules` but not a clean
`npm ci`. Reproduce with `rm -rf node_modules && npm ci && npx tsc --noEmit`.

## Where else to look
- Status + blockers: [`MASTER-EXECUTION-STATUS.md`](MASTER-EXECUTION-STATUS.md)
- Architecture: [`ARCHITECTURE.md`](ARCHITECTURE.md) · Deploy: [`DEPLOYMENT.md`](DEPLOYMENT.md)
- Health checks: `GET /health`, `GET /health/db` on the backend.
