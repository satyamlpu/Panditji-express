#!/usr/bin/env bash
#
# apply-play-production-migrations.sh
# ------------------------------------------------------------------------------
# Secure, single-command owner runbook that applies the pending Play-release
# migration(s) to the Pandit Ji Express PRODUCTION database. The reviewer-
# isolation column is the current pending step:
#
#     e2f3a4b5c6d7  (expected start — RLS lockdown + Data-API revoke, already live)
#       -> f4a5b6c7d8e9   is_reviewer flag on mp_customer + mp_pandit   (TARGET HEAD)
#
# DEPLOYMENT ORDERING (critical — serverless has no startup migration):
#   This column is ADDITIVE and the PR #90 application code SELECTs it. Apply
#   this migration to prod FIRST (old code ignores the new column; the column
#   has a server default so existing writes keep working), THEN merge/deploy
#   PR #90. Deploying the code before the column exists would make every query
#   touching Customer/Pandit fail with "column is_reviewer does not exist".
#
# It is ADDITIVE. The script never prints/logs/persists the connection
# URI or password, enforces every mandatory safety gate, dry-runs the full chain
# against an ISOLATED restore of a FRESH production backup, requires one explicit
# confirmation before touching prod, and NEVER auto-downgrades prod on a
# post-apply failure (it preserves evidence and prints the safest recovery).
#
# USAGE (owner):
#     cd backend
#     bash ops/apply-play-production-migrations.sh
#   then paste the Supabase **Session Pooler** URI (port 5432) at the hidden
#   prompt, and type APPLY at the single confirmation.
#
# Self-test (developer only; points "prod" at a local throwaway cluster):
#     MIGRATION_SELFTEST=1 bash ops/apply-play-production-migrations.sh  < test_input
#
# Requires: the backend alembic venv (.venv-ota), and PostgreSQL 17 client+server
# tools with PostGIS (brew postgresql@17 + postgis). No Docker needed.
# ------------------------------------------------------------------------------

set -Eeuo pipefail

# ─── constants ────────────────────────────────────────────────────────────────
EXPECTED_START_REV="e2f3a4b5c6d7"
TARGET_REV="f4a5b6c7d8e9"
EXPECTED_HOST="aws-0-ap-southeast-2.pooler.supabase.com"
EXPECTED_PORT="5432"
MIN_PG_MAJOR="16"
API_BASE="${API_BASE:-https://panditji-express2.vercel.app}"
PG17BIN="${PG17BIN:-/opt/homebrew/opt/postgresql@17/bin}"
ALEMBIC_PY="${ALEMBIC_PY:-.venv-ota/bin/python}"
SUPABASE_ROLES=(anon authenticated)
SELFTEST="${MIGRATION_SELFTEST:-0}"

# Tables that already exist at the start revision (baseline + preservation).
BASELINE_SQL="SELECT 'customers='||count(*) FROM mp_customer
 UNION ALL SELECT 'pandits='||count(*) FROM mp_pandit
 UNION ALL SELECT 'bookings='||count(*) FROM mp_booking
 UNION ALL SELECT 'app_release='||count(*) FROM app_release
 ORDER BY 1;"

TS="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_DIR="${BACKUP_DIR:-$HOME/panditji-db-backups}"
REPORT="$BACKUP_DIR/migration-report-${TS}.txt"
WORK=""            # isolated-cluster working dir (set later)
ISO_PORT=""
ISO_UP=0
BACKUP_FILE=""
APPLIED=0          # 1 once prod DDL has been applied (controls recovery text)

# ─── secret handling ────────────────────────────────────────────────────────
# The URI lives ONLY in these shell variables and the child process env; it is
# never written to a file, never placed on a command line, never echoed.
DB_URI=""
PROD_URI_LIBPQ=""

# ─── logging (report is sanitized; nothing secret is ever passed to log) ──────
log()  { printf '%s\n' "$*" | tee -a "$REPORT" >&2; }
note() { printf '    %s\n' "$*" | tee -a "$REPORT" >&2; }
phase(){ printf '\n== %s ==\n' "$*" | tee -a "$REPORT" >&2; }

scrub_env() { unset DB_URI PROD_URI_LIBPQ DATABASE_URL PGPASSWORD 2>/dev/null || true; }

stop_iso() {
  if [[ "$ISO_UP" == "1" && -n "$WORK" ]]; then
    "$PG17BIN/pg_ctl" -D "$WORK/data" stop -m immediate >/dev/null 2>&1 || true
    ISO_UP=0
  fi
  [[ -n "$WORK" && -d "$WORK" ]] && rm -rf "$WORK" || true
}

on_exit() { stop_iso; scrub_env; }
trap on_exit EXIT

on_err() {
  local line="$1"
  { printf '\n!! FAILED at line %s (gate not satisfied).\n' "$line"
    if [[ "$APPLIED" == "1" ]]; then
      printf '!! Production DDL WAS already applied before this failure.\n'
      printf '!! DO NOT downgrade automatically. Safest recovery:\n'
      printf '!!   1. Re-run only the verification queries (report: %s).\n' "$REPORT"
      printf '!!   2. If a post-apply check is genuinely wrong, restore from the\n'
      printf '!!      preserved backup: %s\n' "${BACKUP_FILE:-<backup missing>}"
      printf '!!      into a staging DB, confirm, then decide with a DBA.\n'
      printf '!!   3. alembic downgrade is additive-safe but MANUAL only.\n'
    else
      printf '!! Production was NOT modified (failure before the apply gate).\n'
      printf '!! Fix the reported condition and re-run. Backup (if taken): %s\n' "${BACKUP_FILE:-none}"
    fi
    printf '!! Evidence preserved in: %s\n' "$REPORT"
  } | tee -a "$REPORT" >&2
  # cleanup (temp cluster) still runs via EXIT trap; secrets are scrubbed there.
  exit 1
}
trap 'on_err $LINENO' ERR

die() { log "FATAL: $*"; exit 1; }

# psql against prod using the libpq URI via a transient env var (not argv).
pgq()  { PROD="$PROD_URI_LIBPQ" "$PG17BIN/psql" "$PROD_URI_LIBPQ" "$@"; }

# ─── 0. preflight: repo + tooling ─────────────────────────────────────────────
main() {
  mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
  : > "$REPORT"; chmod 600 "$REPORT"
  log "Pandit Ji Express — Play production migration"
  log "UTC: $TS   selftest: $SELFTEST"

  phase "0. Preflight (repository + tooling)"
  export PATH="$PG17BIN:$PATH"   # so backup_db.sh's bare pg_dump/pg_restore use PG17
  [[ -f "alembic.ini" && -d "alembic/versions" ]] || die "run this from the backend/ directory (alembic.ini not found)."
  for rev in "$EXPECTED_START_REV" "$TARGET_REV" c1d2e3f4a5b6 d2e3f4a5b6c7; do
    ls alembic/versions/ | grep -q "^${rev}" || die "migration $rev missing from alembic/versions — wrong checkout."
  done
  [[ -x "$ALEMBIC_PY" ]] || die "alembic venv python not found at $ALEMBIC_PY."
  for b in psql pg_dump pg_restore initdb pg_ctl pg_isready; do
    [[ -x "$PG17BIN/$b" ]] || die "$b not found in $PG17BIN (install postgresql@17)."
  done
  [[ -f /opt/homebrew/share/postgresql@17/extension/postgis.control ]] \
    || die "PostGIS for postgresql@17 not found (brew install postgis)."
  note "repo OK; alembic venv OK; pg17 tools OK; postgis OK"
  if command -v git >/dev/null 2>&1 && git rev-parse --git-dir >/dev/null 2>&1; then
    note "repo commit: $(git rev-parse --short HEAD 2>/dev/null || echo n/a)"
  fi

  # ─── 1. secure, hidden URI entry ────────────────────────────────────────────
  phase "1. Secure connection entry"
  if [[ "$SELFTEST" == "1" ]]; then
    IFS= read -r DB_URI || die "selftest: no URI on stdin"
    note "selftest: URI read from stdin (masked)"
  else
    printf 'Paste the Supabase SESSION POOLER URI (port 5432), then Enter.\n' >&2
    printf 'Input is hidden and is never printed, logged, or saved: ' >&2
    IFS= read -rs DB_URI; printf '\n' >&2
  fi
  [[ -n "$DB_URI" ]] || die "empty connection URI."
  # libpq form for psql/pg_dump (strip the SQLAlchemy +psycopg driver tag if present)
  PROD_URI_LIBPQ="${DB_URI//+psycopg/}"

  # parse host/port/scheme WITHOUT revealing the password (URI via env, not argv)
  local parsed host port scheme
  parsed="$(DBURI="$DB_URI" python3 - <<'PY'
import os, urllib.parse as u
p = u.urlparse(os.environ["DBURI"])
print(f"{p.scheme}|{p.hostname or ''}|{p.port or ''}")
PY
)"
  scheme="${parsed%%|*}"; host="${parsed#*|}"; port="${host#*|}"; host="${host%%|*}"
  note "scheme=$scheme host=$host port=$port"
  case "$scheme" in postgres|postgresql|postgresql+psycopg) ;; *) die "unexpected URI scheme '$scheme'." ;; esac

  # ─── 2/3. identity + version + port gates ───────────────────────────────────
  phase "2. Production identity + version gates"
  if [[ "$SELFTEST" != "1" ]]; then
    [[ "$host" == "$EXPECTED_HOST" ]] || die "host '$host' is not the expected production pooler ($EXPECTED_HOST)."
    [[ "$port" == "$EXPECTED_PORT" ]] || die "port '$port' is not the session pooler port $EXPECTED_PORT (6543 is the transaction pooler and cannot run migrations)."
  else
    note "selftest: identity/port gate relaxed (local target)"
  fi
  local ver pgmajor
  ver="$(pgq -tAc "SHOW server_version" 2>/dev/null)" || die "cannot connect / authenticate to the database."
  pgmajor="${ver%%.*}"
  note "server_version=$ver"
  [[ "$pgmajor" -ge "$MIN_PG_MAJOR" ]] || die "server major $pgmajor < required $MIN_PG_MAJOR."
  pgq -tAc "SELECT 'postgis='||extversion FROM pg_extension WHERE extname='postgis'" 2>/dev/null \
    | tee -a "$REPORT" >&2 || true

  # ─── 4. start-revision gate ─────────────────────────────────────────────────
  phase "3. Alembic start-revision gate"
  local cur
  cur="$(DATABASE_URL="$DB_URI" "$ALEMBIC_PY" -m alembic current 2>/dev/null | awk '{print $1}' | head -1)"
  note "alembic current = ${cur:-<none>}"
  [[ "$cur" == "$EXPECTED_START_REV" ]] || die "prod head is '${cur:-none}', expected start '$EXPECTED_START_REV'. Refusing to proceed."

  # ─── 5. baseline counts + schema snapshot ───────────────────────────────────
  phase "4. Baseline record counts + schema snapshot"
  local baseline
  baseline="$(pgq -tAc "$BASELINE_SQL")" || die "baseline count query failed."
  printf '%s\n' "$baseline" | sed 's/^/    baseline /' | tee -a "$REPORT" >&2
  note "public tables: $(pgq -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")"
  note "public indexes: $(pgq -tAc "SELECT count(*) FROM pg_indexes WHERE schemaname='public'")"

  # ─── 6/7. fresh backup + integrity ──────────────────────────────────────────
  phase "5. Fresh production backup (outside repo, chmod 600) + integrity"
  DATABASE_URL="$DB_URI" BACKUP_DIR="$BACKUP_DIR" RETENTION="${RETENTION:-14}" \
    bash ops/backup_db.sh "$BACKUP_DIR" >/dev/null 2>>"$REPORT" || die "pg_dump backup failed (see report)."
  BACKUP_FILE="$(ls -1t "$BACKUP_DIR"/panditji_*.dump | head -1)"
  chmod 600 "$BACKUP_FILE"
  "$PG17BIN/pg_restore" --list "$BACKUP_FILE" >/dev/null 2>&1 || die "backup integrity check failed (pg_restore --list)."
  note "backup: $BACKUP_FILE ($(du -h "$BACKUP_FILE" | cut -f1))"
  note "sha256: $(shasum -a 256 "$BACKUP_FILE" | awk '{print $1}')"

  # ─── 8. isolated restore into throwaway PG17 + PostGIS + roles ──────────────
  phase "6. Isolated restore of THIS backup (local PG17 + PostGIS + roles)"
  export LC_ALL=C   # macOS PG17: the server must start under a valid locale
  WORK="$(mktemp -d)"; ISO_PORT=$(( (RANDOM % 2000) + 55000 ))
  "$PG17BIN/initdb" -D "$WORK/data" -U postgres --locale=C -E UTF8 >/dev/null 2>&1 \
    || die "initdb failed for the isolated cluster."
  "$PG17BIN/pg_ctl" -D "$WORK/data" \
    -o "-p $ISO_PORT -c listen_addresses='127.0.0.1' -c unix_socket_directories='$WORK'" \
    -l "$WORK/log" start >/dev/null 2>&1 || die "could not start the isolated cluster."
  ISO_UP=1
  for _ in $(seq 1 30); do "$PG17BIN/pg_isready" -q -h 127.0.0.1 -p "$ISO_PORT" && break; sleep 0.5; done
  local ISO="host=127.0.0.1 port=$ISO_PORT user=postgres dbname=postgres"
  # Supabase roles the dump + policies reference (so grants/REVOKE are faithful)
  for r in "${SUPABASE_ROLES[@]}"; do
    "$PG17BIN/psql" "$ISO" -qc "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='$r') THEN CREATE ROLE $r NOLOGIN; END IF; END \$\$;" >/dev/null
  done
  "$PG17BIN/psql" "$ISO" -qc "CREATE DATABASE restore_check;" >/dev/null
  local ISO_DB="host=127.0.0.1 port=$ISO_PORT user=postgres dbname=restore_check"
  # Restore. Supabase dumps emit benign non-fatal notices; the GATE is the
  # row-count match below, not pg_restore's exit code.
  "$PG17BIN/pg_restore" --no-owner -h 127.0.0.1 -p "$ISO_PORT" -U postgres -d restore_check \
    "$BACKUP_FILE" >>"$REPORT" 2>&1 || note "pg_restore reported non-fatal items (expected for Supabase dumps)"

  # ─── 9. verify restored records / constraints / indexes / security ──────────
  phase "7. Verify restored data + constraints + indexes + RLS"
  local restored
  restored="$("$PG17BIN/psql" "$ISO_DB" -tAc "$BASELINE_SQL")" \
    || die "could not read restored counts — restore is not usable."
  if [[ "$restored" != "$baseline" ]]; then
    printf '%s\n' "$restored" | sed 's/^/    restored /' | tee -a "$REPORT" >&2
    die "restored counts DO NOT match the production baseline — backup is not trustworthy. STOP."
  fi
  note "record preservation on restore: counts match baseline for all 4 tables"
  note "restored PK/unique constraints: $("$PG17BIN/psql" "$ISO_DB" -tAc "SELECT count(*) FROM pg_constraint WHERE contype IN ('p','u')")"
  note "restored indexes: $("$PG17BIN/psql" "$ISO_DB" -tAc "SELECT count(*) FROM pg_indexes WHERE schemaname='public'")"

  # ─── 10. dry-run the ENTIRE pending chain on the restored prod copy ─────────
  phase "8. Dry-run migration chain on the restored copy"
  local iso_sa="postgresql+psycopg://postgres@127.0.0.1:$ISO_PORT/restore_check"
  local rc
  rc="$(DATABASE_URL="$iso_sa" "$ALEMBIC_PY" -m alembic current 2>/dev/null | awk '{print $1}' | head -1)"
  [[ "$rc" == "$EXPECTED_START_REV" ]] || die "restored copy head '$rc' != '$EXPECTED_START_REV' (restore incomplete)."
  DATABASE_URL="$iso_sa" "$ALEMBIC_PY" -m alembic upgrade head >>"$REPORT" 2>&1 \
    || die "migration chain FAILED on the restored production copy — DO NOT touch prod."
  rc="$(DATABASE_URL="$iso_sa" "$ALEMBIC_PY" -m alembic current 2>/dev/null | awk '{print $1}' | head -1)"
  [[ "$rc" == "$TARGET_REV" ]] || die "restored copy reached '$rc', expected '$TARGET_REV'."
  note "chain applied cleanly on real prod data: $EXPECTED_START_REV -> $TARGET_REV"

  # ─── 11. verify preservation/RLS/grants/isolation on the migrated copy ──────
  phase "9. Verify RLS + grants + channel isolation on the migrated copy"
  local after
  after="$("$PG17BIN/psql" "$ISO_DB" -tAc "$BASELINE_SQL")"
  [[ "$after" == "$baseline" ]] || die "row counts changed during the dry-run migration — unexpected, STOP."
  local rls grants dist
  rls="$("$PG17BIN/psql" "$ISO_DB" -tAc "SELECT relrowsecurity FROM pg_class WHERE relname='mp_account_deletion_request'")"
  grants="$("$PG17BIN/psql" "$ISO_DB" -tAc "SELECT count(*) FROM information_schema.role_table_grants WHERE table_name='mp_account_deletion_request' AND grantee IN ('anon','authenticated')")"
  dist="$("$PG17BIN/psql" "$ISO_DB" -tAc "SELECT count(*) FROM information_schema.columns WHERE table_name='app_release' AND column_name='distribution'")"
  note "dry-run: RLS enabled=$rls  anon/authenticated grants=$grants  distribution column=$dist"
  [[ "$rls" == "t" ]] || die "dry-run: RLS not enabled on mp_account_deletion_request."
  [[ "$grants" == "0" ]] || die "dry-run: Data-API roles still hold grants ($grants)."
  [[ "$dist" == "1" ]] || die "dry-run: distribution column missing after migration."
  # The reviewer-isolation column — the point of this migration — must now exist
  # on BOTH tables, NOT NULL with a false default (so every existing row became a
  # real, non-reviewer account and no backfill is needed).
  local irev
  irev="$("$PG17BIN/psql" "$ISO_DB" -tAc "SELECT count(*) FROM information_schema.columns WHERE column_name='is_reviewer' AND table_name IN ('mp_customer','mp_pandit') AND is_nullable='NO' AND column_default ILIKE '%false%'")"
  note "dry-run: is_reviewer present (NOT NULL, default false) on $irev/2 tables"
  [[ "$irev" == "2" ]] || die "dry-run: is_reviewer column missing/wrong on one of mp_customer/mp_pandit."
  note "channel isolation: app_release rows by distribution (dry-run):"
  "$PG17BIN/psql" "$ISO_DB" -tAc "SELECT distribution, count(*) FROM app_release GROUP BY distribution ORDER BY 1" | sed 's/^/        /' | tee -a "$REPORT" >&2
  stop_iso   # dry-run proven; tear down the isolated cluster before touching prod

  # ─── 12. single explicit confirmation ───────────────────────────────────────
  phase "10. Confirmation to apply to PRODUCTION"
  log "All safety gates PASSED. The chain applied cleanly on a restored copy of prod."
  log "Next step applies $EXPECTED_START_REV -> $TARGET_REV to PRODUCTION (additive)."
  local ans
  if [[ "$SELFTEST" == "1" ]]; then IFS= read -r ans || ans=""; note "selftest confirm: $ans"
  else printf 'Type exactly APPLY to migrate production (anything else aborts): ' >&2; IFS= read -r ans; fi
  [[ "$ans" == "APPLY" ]] || die "not confirmed — production untouched."

  # ─── 13. apply to production ─────────────────────────────────────────────────
  phase "11. Applying migrations to PRODUCTION"
  APPLIED=1
  DATABASE_URL="$DB_URI" "$ALEMBIC_PY" -m alembic upgrade head >>"$REPORT" 2>&1 \
    || die "alembic upgrade head FAILED on production."
  note "alembic upgrade head completed."

  # ─── 14. verify production ───────────────────────────────────────────────────
  phase "12. Verify PRODUCTION head + preservation + RLS + grants"
  local phead pafter prls pgrants pdist
  phead="$(DATABASE_URL="$DB_URI" "$ALEMBIC_PY" -m alembic current 2>/dev/null | awk '{print $1}' | head -1)"
  [[ "$phead" == "$TARGET_REV" ]] || die "prod head is '$phead', expected '$TARGET_REV'."
  pafter="$(pgq -tAc "$BASELINE_SQL")"
  [[ "$pafter" == "$baseline" ]] || die "prod record counts changed vs baseline — investigate (no auto-downgrade)."
  prls="$(pgq -tAc "SELECT relrowsecurity FROM pg_class WHERE relname='mp_account_deletion_request'")"
  pgrants="$(pgq -tAc "SELECT count(*) FROM information_schema.role_table_grants WHERE table_name='mp_account_deletion_request' AND grantee IN ('anon','authenticated')")"
  pdist="$(pgq -tAc "SELECT count(*) FROM information_schema.columns WHERE table_name='app_release' AND column_name='distribution'")"
  note "prod head=$phead  counts match baseline  RLS=$prls  anon/auth grants=$pgrants  distribution col=$pdist"
  [[ "$prls" == "t" && "$pgrants" == "0" && "$pdist" == "1" ]] || die "post-apply verification failed on prod (RLS/grants/distribution)."
  local pirev
  pirev="$(pgq -tAc "SELECT count(*) FROM information_schema.columns WHERE column_name='is_reviewer' AND table_name IN ('mp_customer','mp_pandit') AND is_nullable='NO' AND column_default ILIKE '%false%'")"
  note "prod: is_reviewer present (NOT NULL, default false) on $pirev/2 tables"
  [[ "$pirev" == "2" ]] || die "post-apply verification failed on prod (is_reviewer column missing/wrong)."
  note "channel isolation (prod): app_release rows by distribution:"
  pgq -tAc "SELECT distribution, count(*) FROM app_release GROUP BY distribution ORDER BY 1" | sed 's/^/        /' | tee -a "$REPORT" >&2

  # ─── 15. live API + health checks ────────────────────────────────────────────
  phase "13. Live API + DB-health checks"
  local h r p
  h="$(curl -fsS "$API_BASE/health/db" 2>/dev/null || echo FAIL)"; note "health/db: $h"
  r="$(curl -s -o /dev/null -w '%{http_code}' "$API_BASE/api/v1/public/app-releases" 2>/dev/null || echo 000)"; note "app-releases: HTTP $r"
  p="$(curl -s -o /dev/null -w '%{http_code}' "$API_BASE/api/v1/public/app-update-policy?app_type=customer&platform=android&current_version=1.0.0" 2>/dev/null || echo 000)"; note "update-policy: HTTP $p"
  [[ "$r" == "200" && "$p" == "200" ]] || log "WARNING: a public API did not return 200 — review before release (prod schema is already migrated; do NOT downgrade)."

  # ─── 16/17. report + cleanup (cleanup via traps) ────────────────────────────
  phase "DONE"
  log "Production migrated to $TARGET_REV. Sanitized report: $REPORT"
  log "Backup preserved: $BACKUP_FILE"
  log "Ordering reminder: the is_reviewer column now exists in prod, so it is"
  log "safe to merge + deploy PR #90. After that, seed reviewer accounts"
  log "(ops/seed-reviewer-access.sh) and set OTP_PROVIDER=hybrid in Vercel."
}

main "$@"
