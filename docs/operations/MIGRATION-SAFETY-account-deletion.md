# Production Migration Safety Report — Play-Store distribution + account deletion

_Status: **VALIDATED, AWAITING PRODUCTION APPLY.** The application code is merged
to `main` (#79, #80) and deployed. The schema changes below are **not yet applied
to the production database**. Production DB credentials are owner-held; the exact
owner-run apply command is in §8._

> **Confirmed live (2026-12-09):** the prod Alembic head is behind `main` —
> `/api/v1/public/app-releases` and `/api/v1/public/app-update-policy` were
> returning **500** because #79's code filtered on the not-yet-added
> `distribution` column (`/services` 200, both distribution feeds 500). A code
> hotfix (`fix/distribution-column-tolerance`) makes that filter conditional on
> the column existing, so the feeds serve correctly **with or without** the
> migration and self-heal the moment it lands. The migration below is therefore
> **no longer an availability emergency**, but is still required to (a) actually
> enable Play/website channel separation on prod and (b) create + lock down the
> account-deletion records table. Apply at the owner's convenience.

## 1. Pending migrations (in order)
The production Alembic head is behind `main`. Three additive revisions are
pending (verify the actual prod head first — §3):

| Revision | Change | Type |
|---|---|---|
| `c1d2e3f4a5b6` | `app_release.distribution` column (`website_apk` \| `play_store` \| `ota`), default `website_apk`, indexed | **ALTER (add column, defaulted)** |
| `d2e3f4a5b6c7` | new table `mp_account_deletion_request` (+ 2 indexes, 3 check constraints) | **CREATE TABLE (additive)** |
| `e2f3a4b5c6d7` | RLS lockdown on `mp_account_deletion_request` (ENABLE RLS + REVOKE Data-API from anon/authenticated) | **GRANT/RLS (PG-only, guarded)** |

`e2f3a4b5c6d7` is the single head.

## 2. Schema impact
- **Additive only.** `c1d2e3f4a5b6` adds one **nullable-with-default** column to
  `app_release` (no table rewrite — Postgres adds a defaulted column as a
  metadata-only change for a constant default; existing rows read `website_apk`).
  `d2e3f4a5b6c7` creates one brand-new empty table. `e2f3a4b5c6d7` only toggles
  RLS/grants on that new table.
- **No** column drop/rename/type-change on any existing table; **no** data
  migration, backfill, or row mutation.
- All three are **drift-safe/idempotent** (inspector-guarded; `IF EXISTS` role
  checks; `to_regclass` guards), safe to re-run.

## 3. Verify current production head (owner, read-only)
```sql
SELECT version_num FROM alembic_version;
```
Expected: `b9c0d1e2f3a4` (the last head before the Play-Store work) — then all
three above are pending. If it already shows `c1d2e3f4a5b6`, only the two
account-deletion revisions are pending. If `e2f3a4b5c6d7`, nothing to do.

## 4. Isolated validation performed (real PostgreSQL 17.11, this release)
Run on a throwaway PG 17 cluster (not production):
- `upgrade b9c0d1e2f3a4 → e2f3a4b5c6d7` (full chain) ✅
- **Existing-record preservation:** seeded an `app_release` row, ran
  `downgrade → c1d2e3f4a5b6` then `upgrade → head`; row count `1 → 1 → 1` ✅
- `downgrade e2f3a4b5c6d7 → d2e3f4a5b6c7 → c1d2e3f4a5b6` clean; table + RLS
  dropped; **re-upgrade** recreates them ✅
- **RLS:** `relrowsecurity = t` on `mp_account_deletion_request` ✅
- **Data-API REVOKE:** created `anon`/`authenticated` roles, granted all on the
  table (8 grants), re-applied the migration → grants `8 → 0` ✅
- Single Alembic head (`e2f3a4b5c6d7`) ✅
- Backend suite: 322 passed / 6 skipped; CI `alembic upgrade head` on real
  Postgres green on #80.

## 5. RLS / permission rationale
`mp_account_deletion_request` holds sensitive records (contact string +
`principal_id` of the account being erased). Matching `c7e1f2a3b4d5` /
`e9f2a1b3c4d7` / `e7a1b2c3d4f5`, RLS is enabled and the Supabase Data-API roles
(`anon`, `authenticated`) are revoked, so the table is **not** reachable via
PostgREST. The backend connects as the `postgres` owner (`rolbypassrls = t`), so
application reads/writes continue to work; outside access is denied.

Post-apply verification:
```sql
SELECT relname, relrowsecurity FROM pg_class WHERE relname = 'mp_account_deletion_request';  -- t
SELECT grantee, privilege_type FROM information_schema.role_table_grants
  WHERE table_name = 'mp_account_deletion_request' AND grantee IN ('anon','authenticated');  -- 0 rows
```

## 6. Existing-data / integration impact
**None.** `distribution` defaults existing `app_release` rows to `website_apk`
(so website build-4 records keep their public-feed eligibility; the public feed
filters `distribution = 'website_apk'`). The deletion table starts empty. No
customer/pandit/booking/payment/ledger/CMS row is read or changed.

## 7. Backup + rollback
- **Backup (owner, immediately before apply)** — session pooler `:5432`,
  `sslmode=require`, password via `PGPASSWORD` (never argv), dump stored outside
  the repo:
  ```bash
  mkdir -p ~/panditji-db-backups
  PGPASSWORD='<prod-db-password>' /opt/homebrew/opt/postgresql@17/bin/pg_dump \
    "host=aws-0-ap-southeast-2.pooler.supabase.com port=5432 dbname=postgres user=<prod-db-user> sslmode=require" \
    --schema=public -Fc \
    -f ~/panditji-db-backups/prod-public-pre-account-deletion-$(date +%Y%m%d-%H%M%S).dump
  chmod 600 ~/panditji-db-backups/*.dump
  # confirm it restores into a throwaway DB before applying (as in prior releases)
  ```
- **Rollback:** `alembic downgrade b9c0d1e2f3a4` (drops the new table + RLS and
  the `distribution` column — all additive, no data loss). Or leave in place
  (harmless). Vercel one-click rollback for code is independent; live code
  tolerates the schema being present or absent.

## 8. Exact production apply (owner-run)
Production DB credentials are **owner-held and must not be entered by the agent**
(production, not a test environment). Run from `backend/` with the production
`DATABASE_URL` exported in the shell (session pooler `:5432`, `sslmode=require`):
```bash
cd backend
export DATABASE_URL='postgresql+psycopg://<user>:<password>@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres?sslmode=require'
# 1. verify current head
./.venv-ota/bin/python -m alembic current
# 2. take + test the backup (§7)
# 3. apply (single transaction per revision; timeouts are set by each migration where needed)
./.venv-ota/bin/python -m alembic upgrade head
# 4. verify
./.venv-ota/bin/python -m alembic current           # -> e2f3a4b5c6d7 (head)
# 5. run the §5 RLS verification queries + health check:
curl -s https://panditji-express2.vercel.app/health/db   # {"status":"ok","db":"connected"}
```
After apply, confirm `/public/app-releases` and `/public/app-update-policy` still
return only `website_apk` rows, and the CRM shows the account-deletion data.
