#!/usr/bin/env bash
#
# register-play-drafts.sh
# ------------------------------------------------------------------------------
# Registers the two verified v1.0.1 / versionCode 6 AABs in the PRODUCTION CRM
# as Google Play **draft** releases:
#     distribution = 'play_store', status = 'draft', is_active = false
#
# It is IDEMPOTENT (safe to re-run), never prints/logs/persists the connection
# URI, requires prod to be at head e2f3a4b5c6d7 (so the `distribution` column
# exists), and verifies afterwards that:
#   * exactly two play_store rows exist, both draft + inactive,
#   * the existing website_apk rows are untouched (count unchanged),
#   * no play_store row is active (public website feed stays website_apk only).
#
# It writes NO public download_url and NO play_store_url (left NULL until the
# listing goes live), so these drafts never surface on the public feed.
#
# USAGE (owner):
#     cd backend
#     bash ops/register-play-drafts.sh
#   then paste the same Supabase Session Pooler URI (port 5432) at the hidden
#   prompt. No confirmation is needed — it only inserts inactive draft rows.
#
# Self-test:  MIGRATION_SELFTEST=1 bash ops/register-play-drafts.sh < <(printf '%s\n' "$URI")
# ------------------------------------------------------------------------------
set -Eeuo pipefail

PG17BIN="${PG17BIN:-/opt/homebrew/opt/postgresql@17/bin}"
SELFTEST="${MIGRATION_SELFTEST:-0}"
EXPECTED_HOST="aws-0-ap-southeast-2.pooler.supabase.com"

# Verified artifact facts (from AAB verification + GitHub draft-release checksums)
CUST_SHA="3eab10e8922487073fc2c2c5a714b617a8eb97a9c262909946b205a426fa44ba"
CUST_SIZE="81410488"
PART_SHA="c94d04c071c16fd59732865bd74517265c890aa6c50d8d8a97c229b2521d17bd"
PART_SIZE="82142550"
VERSION="1.0.1"; BUILD="6"; MIN_ANDROID="7.0"; MIN_SUPP="1.0.0"; RUNTIME="1.0.1"

DB_URI=""; PROD_URI_LIBPQ=""
scrub(){ unset DB_URI PROD_URI_LIBPQ PGPASSWORD 2>/dev/null || true; }
trap scrub EXIT
log(){ printf '%s\n' "$*" >&2; }
die(){ log "FATAL: $*"; exit 1; }
pgq(){ "$PG17BIN/psql" "$PROD_URI_LIBPQ" -v ON_ERROR_STOP=1 "$@"; }

[[ -x "$PG17BIN/psql" ]] || die "psql not found at $PG17BIN"

if [[ "$SELFTEST" == "1" ]]; then IFS= read -r DB_URI || die "selftest: no URI on stdin"
else printf 'Paste the Supabase SESSION POOLER URI (hidden, never stored): ' >&2; IFS= read -rs DB_URI; printf '\n' >&2; fi
[[ -n "$DB_URI" ]] || die "empty URI"
PROD_URI_LIBPQ="${DB_URI//+psycopg/}"

host="$(DBURI="$DB_URI" python3 -c 'import os,urllib.parse as u;print(u.urlparse(os.environ["DBURI"]).hostname or "")')"
if [[ "$SELFTEST" != "1" ]]; then
  [[ "$host" == "$EXPECTED_HOST" ]] || die "host '$host' is not the production pooler."
fi

log "== Preconditions =="
HASCOL="$(pgq -tAc "SELECT count(*) FROM information_schema.columns WHERE table_name='app_release' AND column_name='distribution'")"
[[ "$HASCOL" == "1" ]] || die "distribution column missing — run the migration first (prod must be at e2f3a4b5c6d7)."
WEB_BEFORE="$(pgq -tAc "SELECT count(*) FROM app_release WHERE distribution='website_apk'")"
log "    website_apk rows before: $WEB_BEFORE"

log "== Registering Play Store draft rows (idempotent) =="
# NOTE: release_notes here is concise internal metadata; the full EN/HI
# "What's new" for Play Console lives in docs/playstore/release-notes-and-reviewer.md.
pgq <<SQL
INSERT INTO app_release
  (id, app_type, platform, channel, version, build_number, distribution, status,
   is_active, is_mandatory, checksum_sha256, size_bytes, runtime_version,
   min_android, min_supported_version, release_notes, release_notes_hi,
   created_at, updated_at)
SELECT gen_random_uuid(), 'customer','android','production','${VERSION}',${BUILD},
       'play_store','draft', false, false, '${CUST_SHA}', ${CUST_SIZE}, '${RUNTIME}',
       '${MIN_ANDROID}', '${MIN_SUPP}',
       'Initial Google Play release (v${VERSION}). Book verified pandits, live ETA, secure payments.',
       'पहली गूगल प्ले रिलीज़ (v${VERSION})। सत्यापित पंडित बुक करें, लाइव ETA, सुरक्षित भुगतान।',
       now(), now()
WHERE NOT EXISTS (SELECT 1 FROM app_release
  WHERE app_type='customer' AND platform='android' AND distribution='play_store' AND build_number=${BUILD});

INSERT INTO app_release
  (id, app_type, platform, channel, version, build_number, distribution, status,
   is_active, is_mandatory, checksum_sha256, size_bytes, runtime_version,
   min_android, min_supported_version, release_notes, release_notes_hi,
   created_at, updated_at)
SELECT gen_random_uuid(), 'partner','android','production','${VERSION}',${BUILD},
       'play_store','draft', false, false, '${PART_SHA}', ${PART_SIZE}, '${RUNTIME}',
       '${MIN_ANDROID}', '${MIN_SUPP}',
       'Initial Google Play release (v${VERSION}). Receive nearby bookings, live location, earnings.',
       'पहली गूगल प्ले रिलीज़ (v${VERSION})। पास की बुकिंग पाएँ, लाइव लोकेशन, कमाई।',
       now(), now()
WHERE NOT EXISTS (SELECT 1 FROM app_release
  WHERE app_type='partner' AND platform='android' AND distribution='play_store' AND build_number=${BUILD});
SQL

log "== Verification =="
log "  -- play_store rows (expect customer+partner, draft, is_active=f) --"
pgq -c "SELECT app_type, platform, version, build_number, distribution, status, is_active FROM app_release WHERE distribution='play_store' ORDER BY app_type;"
PS_COUNT="$(pgq -tAc "SELECT count(*) FROM app_release WHERE distribution='play_store'")"
PS_ACTIVE="$(pgq -tAc "SELECT count(*) FROM app_release WHERE distribution='play_store' AND is_active")"
PS_NONDRAFT="$(pgq -tAc "SELECT count(*) FROM app_release WHERE distribution='play_store' AND status<>'draft'")"
WEB_AFTER="$(pgq -tAc "SELECT count(*) FROM app_release WHERE distribution='website_apk'")"
log "    play_store rows=$PS_COUNT  active=$PS_ACTIVE  non-draft=$PS_NONDRAFT  website_apk now=$WEB_AFTER (was $WEB_BEFORE)"
[[ "$PS_COUNT" == "2" ]]        || die "expected 2 play_store rows, found $PS_COUNT."
[[ "$PS_ACTIVE" == "0" ]]       || die "a play_store row is ACTIVE — must stay inactive draft."
[[ "$PS_NONDRAFT" == "0" ]]     || die "a play_store row is not status=draft."
[[ "$WEB_AFTER" == "$WEB_BEFORE" ]] || die "website_apk row count changed ($WEB_BEFORE -> $WEB_AFTER)."
log "OK — both AABs registered as inactive Play Store drafts; website_apk rows untouched."
