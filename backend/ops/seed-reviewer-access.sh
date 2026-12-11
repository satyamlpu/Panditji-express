#!/usr/bin/env bash
#
# seed-reviewer-access.sh
# ------------------------------------------------------------------------------
# Prepares the two Google Play **reviewer** accounts + their demo profile data in
# production, so a reviewer can exercise both apps end-to-end WITHOUT contacting
# the team and WITHOUT touching real customers/pandits.
#
# It does NOT configure OTP. Reviewer sign-in is the hybrid OTP provider:
#   OTP_PROVIDER=hybrid, DEV_OTP_CODE=<fixed 6-8 char code>,
#   DEV_OTP_ALLOWED_NUMBERS=<reviewer customer>,<reviewer pandit>
# set in the backend env (owner; see 03-Reviewer-Access-Instructions). Those
# numbers get the fixed code; everyone else still gets real MSG91 SMS.
#
# What it seeds (idempotent):
#   * Reviewer CUSTOMER  (phone = $REVIEWER_CUSTOMER_PHONE): active, named,
#     with one saved address at an ISOLATED reviewer coordinate.
#   * Reviewer PANDIT    (phone = $REVIEWER_PANDIT_PHONE): status=approved,
#     onboarding profile filled, base location = the same isolated coordinate,
#     generous service radius, linked to up to 2 catalogue services.
# Both are tagged with the name prefix "ZZ-Reviewer" for easy identification and
# later cleanup, AND with is_reviewer = true. That flag — not the coordinate — is
# the real isolation boundary enforced in code (migration f4a5b6c7d8e9):
#   * dispatch: a reviewer customer only ever matches reviewer pandits, and a
#     real customer only ever matches real pandits (both directions);
#   * reviewer pandits never appear in the public discovery browse;
#   * a reviewer booking never creates a real Razorpay order (simulated id), and
#     never posts a partner payable or ledger entry, so it can never reach a
#     real payout.
#
# It NEVER sets a password/OTP, never sends SMS, never charges money. Because the
# is_reviewer flag isolates payments in code, NO global Razorpay mode change is
# needed (and must not be made) for the review window.
#
# USAGE (owner):
#   cd backend
#   REVIEWER_CUSTOMER_PHONE=+91XXXXXXXXXX REVIEWER_PANDIT_PHONE=+91YYYYYYYYYY \
#     bash ops/seed-reviewer-access.sh
#   (then paste the Session Pooler URI at the hidden prompt)
#
# Optional env: REVIEWER_LAT (default 28.6139) REVIEWER_LNG (77.2090)
#               REVIEWER_CITY (New Delhi) REVIEWER_RADIUS_KM (25)
#
# Self-test:  MIGRATION_SELFTEST=1 ... bash ops/seed-reviewer-access.sh < <(echo "$URI")
# ------------------------------------------------------------------------------
set -Eeuo pipefail

PG17BIN="${PG17BIN:-/opt/homebrew/opt/postgresql@17/bin}"
SELFTEST="${MIGRATION_SELFTEST:-0}"
EXPECTED_HOST="aws-0-ap-southeast-2.pooler.supabase.com"

CUST_PHONE="${REVIEWER_CUSTOMER_PHONE:-}"
PANDIT_PHONE="${REVIEWER_PANDIT_PHONE:-}"
LAT="${REVIEWER_LAT:-28.6139}"
LNG="${REVIEWER_LNG:-77.2090}"
CITY="${REVIEWER_CITY:-New Delhi}"
RADIUS="${REVIEWER_RADIUS_KM:-25}"

DB_URI=""; PROD_URI_LIBPQ=""
scrub(){ unset DB_URI PROD_URI_LIBPQ PGPASSWORD 2>/dev/null || true; }
trap scrub EXIT
log(){ printf '%s\n' "$*" >&2; }
die(){ log "FATAL: $*"; exit 1; }
pgq(){ "$PG17BIN/psql" "$PROD_URI_LIBPQ" -v ON_ERROR_STOP=1 "$@"; }

[[ -x "$PG17BIN/psql" ]] || die "psql not found at $PG17BIN"
[[ -n "$CUST_PHONE" ]] || die "REVIEWER_CUSTOMER_PHONE is required (E.164, e.g. +91...)."
[[ -n "$PANDIT_PHONE" ]] || die "REVIEWER_PANDIT_PHONE is required (E.164)."
[[ "$CUST_PHONE" == "$PANDIT_PHONE" ]] && die "customer and pandit reviewer numbers must differ."

if [[ "$SELFTEST" == "1" ]]; then IFS= read -r DB_URI || die "selftest: no URI on stdin"
else printf 'Paste the Supabase SESSION POOLER URI (hidden, never stored): ' >&2; IFS= read -rs DB_URI; printf '\n' >&2; fi
[[ -n "$DB_URI" ]] || die "empty URI"
PROD_URI_LIBPQ="${DB_URI//+psycopg/}"

if [[ "$SELFTEST" != "1" ]]; then
  host="$(DBURI="$DB_URI" python3 -c 'import os,urllib.parse as u;print(u.urlparse(os.environ["DBURI"]).hostname or "")')"
  [[ "$host" == "$EXPECTED_HOST" ]] || die "host '$host' is not the production pooler."
fi

log "== Preflight: reviewer-isolation migration applied? =="
HAS_COL="$(pgq -tAc "SELECT count(*) FROM information_schema.columns WHERE table_name='mp_customer' AND column_name='is_reviewer'")"
[[ "$HAS_COL" == "1" ]] || die "mp_customer.is_reviewer is missing — apply migration f4a5b6c7d8e9 first (alembic upgrade head)."

log "== Seeding reviewer accounts (idempotent, atomic) =="
pgq <<SQL
BEGIN;
-- Reviewer CUSTOMER -----------------------------------------------------------
INSERT INTO mp_customer (id, phone, name, language, status, is_reviewer, created_at, updated_at)
VALUES (gen_random_uuid(), '${CUST_PHONE}', 'ZZ-Reviewer (Customer)', 'en', 'active', true, now(), now())
ON CONFLICT (phone) DO UPDATE
  SET name = 'ZZ-Reviewer (Customer)', status = 'active', is_reviewer = true, updated_at = now();

-- One saved address at the isolated reviewer coordinate
INSERT INTO mp_customer_address (id, customer_id, label, line, lat, lng, created_at, updated_at)
SELECT gen_random_uuid(), c.id, 'Reviewer',
       'Google Play review demo address, ${CITY}', ${LAT}, ${LNG}, now(), now()
FROM mp_customer c
WHERE c.phone = '${CUST_PHONE}'
  AND NOT EXISTS (
    SELECT 1 FROM mp_customer_address a WHERE a.customer_id = c.id AND a.label = 'Reviewer'
  );

-- Reviewer PANDIT (approved + onboarded) --------------------------------------
INSERT INTO mp_pandit
  (id, phone, name, languages, city, experience_years, specialisation,
   status, availability, base_lat, base_lng, service_radius_km,
   offers_received, offers_accepted, rating_sum, rating_count,
   is_reviewer, reviewed_by, reviewed_at, created_at, updated_at)
VALUES
  (gen_random_uuid(), '${PANDIT_PHONE}', 'ZZ-Reviewer (Pandit)',
   '["en","hi"]'::json, '${CITY}', 8, 'Griha Pravesh, Satyanarayan Katha',
   'approved', 'offline', ${LAT}, ${LNG}, ${RADIUS},
   0, 0, 0, 0,
   true, 'play-review-seed', now(), now(), now())
ON CONFLICT (phone) DO UPDATE SET
   name = 'ZZ-Reviewer (Pandit)', status = 'approved',
   languages = '["en","hi"]'::json, city = '${CITY}',
   experience_years = 8, specialisation = 'Griha Pravesh, Satyanarayan Katha',
   base_lat = ${LAT}, base_lng = ${LNG}, service_radius_km = ${RADIUS},
   is_reviewer = true, reviewed_by = 'play-review-seed', reviewed_at = now(), updated_at = now();

-- Link the reviewer pandit to up to 2 catalogue services (best effort) --------
INSERT INTO mp_pandit_capability (id, pandit_id, service_id, created_at, updated_at)
SELECT gen_random_uuid(), p.id, s.id, now(), now()
FROM mp_pandit p
CROSS JOIN LATERAL (SELECT id FROM service ORDER BY created_at LIMIT 2) s
WHERE p.phone = '${PANDIT_PHONE}'
  AND NOT EXISTS (
    SELECT 1 FROM mp_pandit_capability pc WHERE pc.pandit_id = p.id AND pc.service_id = s.id
  );
COMMIT;
SQL

log "== Verification =="
pgq -c "SELECT 'customer' AS kind, phone, name, status FROM mp_customer WHERE phone='${CUST_PHONE}'
        UNION ALL
        SELECT 'pandit', phone, name, status FROM mp_pandit WHERE phone='${PANDIT_PHONE}';"
CUST_OK="$(pgq -tAc "SELECT count(*) FROM mp_customer WHERE phone='${CUST_PHONE}' AND status='active'")"
PANDIT_OK="$(pgq -tAc "SELECT count(*) FROM mp_pandit WHERE phone='${PANDIT_PHONE}' AND status='approved'")"
ADDR_OK="$(pgq -tAc "SELECT count(*) FROM mp_customer_address a JOIN mp_customer c ON c.id=a.customer_id WHERE c.phone='${CUST_PHONE}' AND a.label='Reviewer'")"
CAP_N="$(pgq -tAc "SELECT count(*) FROM mp_pandit_capability pc JOIN mp_pandit p ON p.id=pc.pandit_id WHERE p.phone='${PANDIT_PHONE}'")"
FLAG_OK="$(pgq -tAc "SELECT (SELECT count(*) FROM mp_customer WHERE phone='${CUST_PHONE}' AND is_reviewer) + (SELECT count(*) FROM mp_pandit WHERE phone='${PANDIT_PHONE}' AND is_reviewer)")"
log "    customer active=$CUST_OK  pandit approved=$PANDIT_OK  reviewer address=$ADDR_OK  capabilities=$CAP_N  is_reviewer flags=$FLAG_OK/2"
[[ "$CUST_OK" == "1" ]]   || die "reviewer customer not active."
[[ "$PANDIT_OK" == "1" ]] || die "reviewer pandit not approved."
[[ "$ADDR_OK" == "1" ]]   || die "reviewer address missing."
[[ "$FLAG_OK" == "2" ]]   || die "is_reviewer flag not set on both reviewer accounts."
log "OK — reviewer accounts seeded. Set OTP_PROVIDER=hybrid + DEV_OTP_CODE + the"
log "   two numbers in DEV_OTP_ALLOWED_NUMBERS to let the reviewer sign in."
[[ "$CAP_N" -ge 1 ]] || log "   NOTE: 0 capabilities linked (no rows in 'service' yet) — assign services in the CRM."
