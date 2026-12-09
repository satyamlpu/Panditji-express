# Production migration — Play Store release (consolidated owner runbook)

**Status:** awaiting owner execution. **Date prepared:** 2026-12-09.

## Why this is owner-run
Production Supabase credentials are **owner-held and must never be entered or
handled by the agent** (this is production, not a test environment). The agent
verified everything it can without those credentials (see "What the agent
verified" below) and has reduced the remaining work to the single copy-paste
block in §Run. Run it from a trusted shell on a trusted machine.

## What the agent verified (no prod credentials needed)
- **Prod head is pre-Play.** The live 500 that the hotfix fixed was caused by the
  `app_release.distribution` column being **absent** on prod — proven against a
  real Postgres with the column dropped. That column is added by the *first* Play
  migration (`c1d2e3f4a5b6`), so prod is still at **`b9c0d1e2f3a4`** and all three
  Play migrations are pending:
  | order | revision | adds | down_revision |
  |---|---|---|---|
  | 1 | `c1d2e3f4a5b6` | `app_release.distribution` column (default `website_apk`) | `b9c0d1e2f3a4` |
  | 2 | `d2e3f4a5b6c7` | `mp_account_deletion_request` table | `c1d2e3f4a5b6` |
  | 3 | `e2f3a4b5c6d7` | RLS lockdown + `anon`/`authenticated` revoke on that table | `d2e3f4a5b6c7` |
  `alembic upgrade head` applies all three; **head after apply = `e2f3a4b5c6d7`**.
- **The code already tolerates both schema states** (pre- and post-migration):
  the public feeds latch onto the `distribution` filter only once the column
  exists (`backend/app/api/routers/public.py`), and the new CI
  **migration-compat gate** (`backend/ops/check_migration_compat.py`, PR #85)
  proves every public endpoint stays 200 both before and after these exact
  migrations. So applying them cannot break the currently-deployed backend, and
  the backend did not need a code freeze.
- **Additive-only / no data loss.** `distribution` back-fills existing rows to
  `website_apk`; the deletion table starts empty; no customer/pandit/booking/
  payment/ledger/CMS row is read or changed. Rollback is a clean
  `alembic downgrade b9c0d1e2f3a4`.

## Run (single consolidated block)
Fill the two placeholders (`<user>`, `<password>`) from the Supabase dashboard.
Use the **session pooler on `:5432`** (migrations need a session, not the
transaction pooler on `:6543`). The password is passed via the URL/`PGPASSWORD`
env only — **never** on `argv`.

```bash
cd "backend"
export PGBIN=/opt/homebrew/opt/postgresql@17/bin
export PROD_HOST=aws-0-ap-southeast-2.pooler.supabase.com
export DATABASE_URL='postgresql+psycopg://<user>:<password>@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres?sslmode=require'

# ── 0. confirm prod head is the pre-Play revision ───────────────────────────
./.venv-ota/bin/python -m alembic current            # expect: b9c0d1e2f3a4

# ── 1. record pre-apply row counts (preservation baseline) ──────────────────
PGPASSWORD='<password>' "$PGBIN/psql" \
  "host=$PROD_HOST port=5432 dbname=postgres user=<user> sslmode=require" -Atc \
  "SELECT 'customers='||count(*) FROM mp_customer
   UNION ALL SELECT 'pandits='||count(*) FROM mp_pandit
   UNION ALL SELECT 'bookings='||count(*) FROM mp_booking
   UNION ALL SELECT 'app_release='||count(*) FROM app_release;" | tee /tmp/prod-counts-before.txt

# ── 2. fresh prod backup (custom-format, stored outside the repo, chmod 600) ─
mkdir -p ~/panditji-db-backups && chmod 700 ~/panditji-db-backups
DATABASE_URL="postgresql://<user>:<password>@$PROD_HOST:5432/postgres?sslmode=require" \
  BACKUP_DIR=~/panditji-db-backups RETENTION=14 bash ops/backup_db.sh ~/panditji-db-backups
DUMP="$(ls -1t ~/panditji-db-backups/panditji_*.dump | head -1)"; chmod 600 "$DUMP"; echo "backup: $DUMP"

# ── 3. ISOLATED restore validation of THIS dump into a throwaway local cluster ─
#     (proves the real backup restores before we touch prod; never hits prod)
WORK="$(mktemp -d)"; export LC_ALL=C
"$PGBIN/initdb" -D "$WORK/data" -U postgres --locale=C -E UTF8 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/data" -o "-p 55999 -c listen_addresses='127.0.0.1' -c unix_socket_directories=''" -l "$WORK/log" start >/dev/null
for _ in $(seq 1 20); do "$PGBIN/pg_isready" -q -h 127.0.0.1 -p 55999 && break; sleep 0.5; done
"$PGBIN/psql" -h 127.0.0.1 -p 55999 -U postgres -d postgres -qc "CREATE DATABASE restore_check;"
"$PGBIN/pg_restore" --no-owner --no-privileges -h 127.0.0.1 -p 55999 -U postgres -d restore_check "$DUMP"
echo "restored row counts (must match /tmp/prod-counts-before.txt):"
"$PGBIN/psql" -h 127.0.0.1 -p 55999 -U postgres -d restore_check -Atc \
  "SELECT 'customers='||count(*) FROM mp_customer
   UNION ALL SELECT 'pandits='||count(*) FROM mp_pandit
   UNION ALL SELECT 'bookings='||count(*) FROM mp_booking
   UNION ALL SELECT 'app_release='||count(*) FROM app_release;"
"$PGBIN/pg_ctl" -D "$WORK/data" stop >/dev/null; rm -rf "$WORK"
#   >>> STOP if the restored counts do not match the baseline. Do not proceed. <<<

# ── 4. apply all three Play migrations (each runs in its own transaction) ────
./.venv-ota/bin/python -m alembic upgrade head

# ── 5. verify head + record preservation + RLS + grants + channel isolation ─
./.venv-ota/bin/python -m alembic current             # expect: e2f3a4b5c6d7
PGPASSWORD='<password>' "$PGBIN/psql" \
  "host=$PROD_HOST port=5432 dbname=postgres user=<user> sslmode=require" -Atc \
  "SELECT 'customers='||count(*) FROM mp_customer
   UNION ALL SELECT 'pandits='||count(*) FROM mp_pandit
   UNION ALL SELECT 'bookings='||count(*) FROM mp_booking
   UNION ALL SELECT 'app_release='||count(*) FROM app_release;"   # must equal baseline
#   distribution column present + existing rows defaulted to website_apk:
PGPASSWORD='<password>' "$PGBIN/psql" \
  "host=$PROD_HOST port=5432 dbname=postgres user=<user> sslmode=require" -Atc \
  "SELECT distribution, count(*) FROM app_release GROUP BY distribution;"  # website_apk = all existing
#   RLS enabled on the deletion table (expect t):
PGPASSWORD='<password>' "$PGBIN/psql" \
  "host=$PROD_HOST port=5432 dbname=postgres user=<user> sslmode=require" -Atc \
  "SELECT relrowsecurity FROM pg_class WHERE relname='mp_account_deletion_request';"
#   Data-API roles revoked (expect 0 rows):
PGPASSWORD='<password>' "$PGBIN/psql" \
  "host=$PROD_HOST port=5432 dbname=postgres user=<user> sslmode=require" -Atc \
  "SELECT grantee, privilege_type FROM information_schema.role_table_grants
   WHERE table_name='mp_account_deletion_request' AND grantee IN ('anon','authenticated');"

# ── 6. live smoke: feeds still 200 + only website_apk; account-deletion works ─
curl -s https://panditji-express2.vercel.app/health/db
curl -s -o /dev/null -w 'app-releases %{http_code}\n'  https://panditji-express2.vercel.app/api/v1/public/app-releases
curl -s -o /dev/null -w 'update-policy %{http_code}\n' "https://panditji-express2.vercel.app/api/v1/public/app-update-policy?app_type=customer&platform=android&current_version=1.0.0"
```

## Account-deletion functional check (use an isolated TEST account only)
Do **not** delete a real customer/pandit. With a throwaway seeded account, call
`POST /api/v1/mp/customer/account/delete` and confirm: it returns 200, a row
appears in `mp_account_deletion_request`, a second delete is blocked (401/403),
and another account is untouched. These exact assertions are already covered by
`backend/tests/test_account_deletion.py` (7 tests green on CI against real
Postgres), so the migration only needs to prove the table exists in prod — the
RLS + grant queries in step 5 do that.

## Rollback
```bash
cd "backend" && ./.venv-ota/bin/python -m alembic downgrade b9c0d1e2f3a4
```
All three migrations are additive, so downgrade drops the table + RLS + the
`distribution` column with no data loss. Vercel code rollback is independent; the
live code tolerates the column present or absent.

## After a verified apply — tell the agent
Once `alembic current` reports `e2f3a4b5c6d7` and step 5 passes, the agent can
register the two signed AABs as **Play Store drafts** in the CRM (sets
`distribution='play_store'`, which requires the now-present column) and complete
the distribution-channel isolation check end-to-end. That step is gated on this
migration and nothing else.
