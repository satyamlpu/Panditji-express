# Phase 04 — Production Migration Safety Report (OTA)

**Scope:** the additive schema changes introduced by the self-hosted OTA
infrastructure — migrations `d8e1a2b3c4f5` (create `ota_update`),
`e1b2c3d4e5f6` (owner-approval columns incl. `approved_digest`),
`f3c4d5e6a7b8` (RLS lockdown + Data-API revoke on `ota_update`),
`a7b8c9d0e1f2` (bilingual release-note column `message_hi`) and
`b9c0d1e2f3a4` (partial unique index enforcing the single-active-release
invariant). This report is **prepare-only**: it documents the verification
performed and the production procedure to be run **after explicit owner
approval**. No production DDL has been executed.

> **Gate:** Production DDL requires separate owner approval (Phase 04 item 7).
> The Mumbai migration remains prepare-only and is out of scope here.

---

## 1. Change summary

| Migration | Revises | Effect | Reversible |
|-----------|---------|--------|------------|
| `d8e1a2b3c4f5` | `c7e1f2a3b4d5` | **CREATE TABLE** `ota_update` (+5 indexes, 1 unique constraint) | yes (`drop_table`) |
| `e1b2c3d4e5f6` | `d8e1a2b3c4f5` | **ADD COLUMN** `approved_by_email`, `approved_at`, `approved_digest` on `ota_update` | yes (`drop_column`) |
| `f3c4d5e6a7b8` | `e1b2c3d4e5f6` | **ENABLE RLS** on `ota_update` + `REVOKE ALL` from `anon`/`authenticated` (Postgres only) | yes (`DISABLE RLS`) |
| `a7b8c9d0e1f2` | `f3c4d5e6a7b8` | **ADD COLUMN** `message_hi` (Hindi release note) on `ota_update` | yes (`drop_column`) |
| `b9c0d1e2f3a4` | `a7b8c9d0e1f2` | **CREATE PARTIAL UNIQUE INDEX** `uq_ota_update_active_target` on `(app_type, platform, channel, runtime_version, kind) WHERE is_active` (Postgres + SQLite) | yes (`drop_index`) |

All five are **purely additive**: no existing table, column, index, constraint,
grant, or RLS policy on any *other* table is altered or dropped. The only table
touched (`ota_update`) is **new** — it holds zero production rows before these
migrations, so there is no data to preserve or back-fill within the changed
objects. `f3c4d5e6a7b8` only tightens access on the new table (owner-bypass RLS
+ revoke the Supabase Data-API roles), matching the `e7a1b2c3d4f5` /
`e9f2a1b3c4d7` lockdown pattern.

Column types reuse the project's portable set already proven on PostgreSQL in
production (`GUID`, `String`, `Text`, `Boolean`, `Integer`, `DateTime(tz)`), so
there is no new dialect-specific behaviour.

### Drift-safety
All are guarded (create-if-absent / add-column-if-absent / create-index-if-absent
via `inspect(bind)`), so a re-run against a partially-migrated or drifted database
is a no-op for objects already present — consistent with the existing
`b7c8d9e0f1a2` pattern. `b9c0d1e2f3a4` additionally skips when the table is
absent and is a plain `CREATE UNIQUE INDEX` (not `CONCURRENTLY`), so it runs
inside the transactional DDL used by the rest of the chain. The `ota_update`
table holds zero rows before this chain, so the unique index cannot fail on
pre-existing duplicate-active data.

---

## 2. Verification performed (pre-production)

| Check | Result | Evidence |
|-------|--------|----------|
| Single Alembic head after change | ✅ `b9c0d1e2f3a4` | `alembic heads` → one head |
| Full chain applies (SQLite) | ✅ | `alembic upgrade head` from base |
| Full chain applies (real PostgreSQL) | ✅ | `alembic upgrade head` → `…a7b8c9d0e1f2 → b9c0d1e2f3a4` |
| OTA migrations reverse cleanly | ✅ | `alembic downgrade` drops index → `message_hi` → RLS → columns → table |
| Full backend test suite (SQLite) | ✅ 296 passed / 6 skipped | `pytest -q` |
| **Full backend suite on real PostgreSQL** | ✅ | isolated PG17 + PostGIS 3.6, UTF8/`template0` DB |
| **Real PostgreSQL chain up→down→up** | ✅ | `alembic upgrade head` → `downgrade -1` → `upgrade head` on isolated PG; index dropped and recreated |
| RLS enabled on `ota_update` (PG) | ✅ `relrowsecurity = t` | `pg_class` after `alembic upgrade head` (confirmed still `t` after `b9c0d1e2f3a4`) |
| `approved_digest` column present (PG) | ✅ | `information_schema.columns` |
| **Single-active-release invariant (PG)** | ✅ | partial unique index `uq_ota_update_active_target` present with predicate `WHERE is_active`; two **concurrent** activations of different drafts to one target → exactly 1 active row, loser raises `IntegrityError` (unique_violation) |
| OTA server + admin suites | ✅ 36 passed (incl. 2 single-active invariant tests) | `test_ota_server.py`, `test_ota_admin.py` (SQLite + PG) |
| Signature verification against embedded certs | ✅ | admin tests (cross-app mismatch rejected) |
| Backend certs identical to app-embedded certs | ✅ | SHA-256 match: `customer.pem` `7c4da54e…`, `partner.pem` `7aa22144…` (the two apps' certs differ — cross-app isolation) |
| CI parity | ✅ | `.github/workflows/ci.yml` runs the same `alembic upgrade head` + single-head + `pytest` on PostgreSQL + PostGIS, Python 3.14 |

> **Resolved — local PG now verified.** The earlier `TypeError` (SQLAlchemy
> PostgreSQL dialect doing a `re` match on bytes before any DDL) was **not** a
> Python-3.15 defect — its root cause was a `SQL_ASCII`-encoded database.
> Creating the verification database as **UTF8 from `template0`**
> (`createdb -E UTF8 --template=template0`) resolves it, matching the fix used
> for the earlier refresh-token migration. The full chain and the entire test
> suite now pass on a real isolated PostgreSQL locally (not only in CI, and not
> only on SQLite).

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
   `c7e1f2a3b4d5 → d8e1a2b3c4f5 → e1b2c3d4e5f6 → f3c4d5e6a7b8 → a7b8c9d0e1f2 → b9c0d1e2f3a4`
   with a single head (`b9c0d1e2f3a4`).
6. **Apply** — `alembic upgrade head` against production.
7. **Verify RLS + grants** — `f3c4d5e6a7b8` enables RLS on `ota_update` and
   revokes `anon`/`authenticated`. Confirm `relrowsecurity = t` for
   `ota_update`, that `anon`/`authenticated` hold no grant on it, and that every
   *other* table's `pg_policies` + grants are **unchanged** before/after.
8. **Verify single-active index** — confirm `uq_ota_update_active_target` exists
   on `ota_update` with predicate `WHERE is_active` (`\d+ ota_update` or
   `pg_indexes`). This is the DB-level guard that at most one update is live per
   `(app_type, platform, channel, runtime_version, kind)`.
8. **Record preservation** — confirm all pre-existing tables' row counts are
   unchanged (additive migration touches none).
9. **Backward compatibility** — confirm the running production build (APK
   build 3) is unaffected: it never calls `/api/v1/updates/*` or
   `/api/v1/admin/ota-updates/*`, and the new table is not referenced by any
   existing query path.

## 4. Rollback

- **Schema:** `alembic downgrade c7e1f2a3b4d5` disables RLS, drops the approval
  columns, then the `ota_update` table. Verified reversible on both SQLite and
  isolated PostgreSQL (up→down→up round-trip).
- **Data:** none to restore — the table is new and backend-internal.
- **Blast radius:** zero on existing features; the OTA endpoints simply return
  `204` / `404` with no table present (the serve path degrades to "no update").

## 5. Outstanding owner actions / blockers

- **OWNER approval** to execute production DDL (steps 1, 3, 6).
- **OWNER credentials** for the production database identity check + backup.
- `OTA_OWNER_EMAILS` must be set in the production environment **before** any
  production OTA publish (publication is fail-closed without it). Set it to the
  owner's admin login email(s), comma-separated — the same account(s) used to
  sign into the CRM; it is matched case-insensitively against the authenticated
  admin's email server-side. Do **not** put non-admin addresses here.
