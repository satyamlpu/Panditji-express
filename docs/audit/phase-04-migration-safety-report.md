# Phase 04 — Production Migration Safety Report (OTA)

**Scope:** the additive schema changes introduced by the self-hosted OTA
infrastructure — migrations `d8e1a2b3c4f5` (create `ota_update`) and
`e1b2c3d4e5f6` (add owner-approval columns). This report is **prepare-only**: it
documents the verification performed and the production procedure to be run
**after explicit owner approval**. No production DDL has been executed.

> **Gate:** Production DDL requires separate owner approval (Phase 04 item 7).
> The Mumbai migration remains prepare-only and is out of scope here.

---

## 1. Change summary

| Migration | Revises | Effect | Reversible |
|-----------|---------|--------|------------|
| `d8e1a2b3c4f5` | `c7e1f2a3b4d5` | **CREATE TABLE** `ota_update` (+5 indexes, 1 unique constraint) | yes (`drop_table`) |
| `e1b2c3d4e5f6` | `d8e1a2b3c4f5` | **ADD COLUMN** `approved_by_email`, `approved_at` on `ota_update` | yes (`drop_column`) |

Both are **purely additive**: no existing table, column, index, constraint,
grant, or RLS policy is altered or dropped. The only table touched (`ota_update`)
is **new** — it holds zero production rows before these migrations, so there is
no data to preserve or back-fill within the changed objects.

Column types reuse the project's portable set already proven on PostgreSQL in
production (`GUID`, `String`, `Text`, `Boolean`, `Integer`, `DateTime(tz)`), so
there is no new dialect-specific behaviour.

### Drift-safety
Both migrations are guarded (create-if-absent / add-column-if-absent via
`inspect(bind)`), so a re-run against a partially-migrated or drifted database
is a no-op for objects already present — consistent with the existing
`b7c8d9e0f1a2` pattern.

---

## 2. Verification performed (pre-production)

| Check | Result | Evidence |
|-------|--------|----------|
| Single Alembic head after change | ✅ `e1b2c3d4e5f6` | `alembic heads` → one head |
| Full chain applies (SQLite) | ✅ | `alembic upgrade head` from base |
| Both OTA migrations reverse cleanly | ✅ | `alembic downgrade -2` drops columns then table |
| Full backend test suite | ✅ 291 passed / 6 skipped | `pytest -q` (SQLite) |
| OTA server + admin suites | ✅ 31 passed | `test_ota_server.py`, `test_ota_admin.py` |
| Signature verification against embedded certs | ✅ | admin tests (cross-app mismatch rejected) |
| Backend certs identical to app-embedded certs | ✅ | SHA-256 match: `customer.pem` `7c4da54e…`, `partner.pem` `7aa22144…` (the two apps' certs differ — cross-app isolation) |
| **Real PostgreSQL chain** | ⏳ in CI | `.github/workflows/ci.yml` runs `alembic upgrade head` + single-head + `pytest` on **PostgreSQL 14/PostGIS, Python 3.14** |

> **Note on local PG run:** a throwaway local PostgreSQL run of the chain was
> attempted but is blocked by this host's bleeding-edge **Python 3.15** — the
> SQLAlchemy 2.1 PostgreSQL dialect raises `TypeError` parsing the server
> version string (`re` pattern on bytes) *before any DDL runs*. This is a host
> interpreter issue, not a schema defect. The authoritative PostgreSQL
> verification therefore runs in CI (Python 3.14 + real PG service), which must
> be green before merge.

---

## 3. Production procedure (execute only after owner approval)

Run from a maintenance window with the production `DATABASE_URL` (session-pooler,
port `:5432`). Steps marked **OWNER** need production credentials this agent does
not hold.

1. **Verify DB identity** — `SELECT current_database(), inet_server_addr();` and
   confirm it is the production project (not staging). **OWNER**
2. **Verify current head** — `alembic current` must report `c7e1f2a3b4d5`
   (the pre-OTA head). If it differs, STOP and reconcile drift first.
3. **Fresh backup** — `pg_dump` (or Supabase point-in-time snapshot) of the
   production database; record the snapshot id/timestamp. **OWNER**
4. **Restore + validate on isolated PG** — restore the backup into a throwaway
   cluster, run `alembic upgrade head`, then `pytest -q` against it. Confirm the
   `ota_update` table and indexes are created and the existing suite passes.
5. **Verify complete chain** — `alembic history` shows
   `c7e1f2a3b4d5 → d8e1a2b3c4f5 → e1b2c3d4e5f6` with a single head.
6. **Apply** — `alembic upgrade head` against production.
7. **Verify RLS + grants unchanged** — compare `pg_policies` and table grants
   before/after; the OTA table is backend-internal (served via the API role
   only). No public/anon grant is added. (A follow-up migration will add an RLS
   policy restricting `ota_update` to the service role, matching the lockdown in
   `e7a1b2c3d4f5`; tracked as a PR-3 task.)
8. **Record preservation** — confirm all pre-existing tables' row counts are
   unchanged (additive migration touches none).
9. **Backward compatibility** — confirm the running production build (APK
   build 3) is unaffected: it never calls `/api/v1/updates/*` or
   `/api/v1/admin/ota-updates/*`, and the new table is not referenced by any
   existing query path.

## 4. Rollback

- **Schema:** `alembic downgrade c7e1f2a3b4d5` drops the approval columns then
  the `ota_update` table. Verified reversible on SQLite; will be re-verified on
  the isolated PG restore (step 4) before production apply.
- **Data:** none to restore — the table is new and backend-internal.
- **Blast radius:** zero on existing features; the OTA endpoints simply return
  `204` / `404` with no table present (the serve path degrades to "no update").

## 5. Outstanding owner actions / blockers

- **OWNER approval** to execute production DDL (steps 1, 3, 6).
- **OWNER credentials** for the production database identity check + backup.
- `OTA_OWNER_EMAILS` must be set in the production environment **before** any
  production OTA publish (publication is fail-closed without it).
- RLS policy for `ota_update` (service-role only) to land as an additive
  follow-up migration in the CI/distribution PR.
