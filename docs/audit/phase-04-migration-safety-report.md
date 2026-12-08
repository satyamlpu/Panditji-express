# Phase 04 — Consolidated Production Migration Safety Report (OTA)

**Status: PREPARE-ONLY.** This documents the verification performed and the
production procedure to run **after explicit owner approval**. No production DDL
has been executed by this work.

> **Gate:** Production DDL requires separate owner approval (Phase 04 item 7).
> The Mumbai region migration remains prepare-only and is out of scope here.

---

## 0. Live production state (verified 2026-12-08, public endpoints, no credentials)

| Probe | Result | Means |
|-------|--------|-------|
| `GET /health` | `200 {"status":"ok","env":"production"}` | app up |
| `GET /api/v1/public/app-update-policy?...` | `200` with `status`/`is_mandatory`/`runtime_version`/`size_bytes`/`release_date` populated | **`b7c8d9e0f1a2` IS applied** (the `app_release` policy/distribution columns exist); an active customer **v1.0.0 build 3** APK is registered (GitHub Release) |
| `GET /api/v1/updates/customer/manifest` | **`500 internal_error`** (before the fix in this PR) | **the OTA chain (`d8e1a2b3c4f5` → `b9c0d1e2f3a4`) is NOT applied** — `ota_update` does not exist |

So production currently sits at **`b7c8d9e0f1a2`** (or possibly `c7e1f2a3b4d5`), and
the OTA tables are absent. Merging to `main` deploys **code** to Vercel but never
runs migrations (`vercel.json` builds only `api/index.py`; `main.py` runs no
startup migration), so the deployed OTA code is live against an un-migrated DB.

> **Confirm before applying:** run `alembic current` on production — it is the
> source of truth for the starting revision. Apply only what is pending.

---

## 1. Pending migrations (from the live baseline to head `b9c0d1e2f3a4`)

Resolved from `alembic history` (merge revisions included). Characterised for
safety; all are additive, idempotent (drift-safe) and reversible.

| # | Migration | Effect | Touches existing data? | Reversible |
|---|-----------|--------|------------------------|------------|
| 1 | `c7e1f2a3b4d5` | **CREATE TABLE** `mp_refresh_token` + RLS enable + `REVOKE` anon/authenticated (PG) | No (new table) | yes (`drop_table`) |
| 2 | `d8e1a2b3c4f5` | **CREATE TABLE** `ota_update` (+ indexes) | No (new table) | yes (`drop_table`) |
| 3 | `e1b2c3d4e5f6` | **ADD COLUMN** `approved_by_email`, `approved_at`, `approved_digest` on `ota_update` | No (new table, empty) | yes (`drop_column`) |
| 4 | `f3c4d5e6a7b8` | **ENABLE RLS** on `ota_update` + `REVOKE` anon/authenticated (PG) | No | yes (`DISABLE RLS`) |
| 5 | `a7b8c9d0e1f2` | **ADD COLUMN** `message_hi` on `ota_update` | No | yes (`drop_column`) |
| 6 | `b9c0d1e2f3a4` | **CREATE PARTIAL UNIQUE INDEX** `uq_ota_update_active_target` on `(app_type, platform, channel, runtime_version, kind) WHERE is_active` (PG + SQLite) | No | yes (`drop_index`) |

> If `alembic current` reports `b7c8d9e0f1a2`, the pending set is all six rows
> above. If it reports `c7e1f2a3b4d5`, `mp_refresh_token` is already applied and
> the pending set is rows 2–6. `alembic upgrade head` applies exactly what is
> pending either way.

**Why this is low-risk.** Every object created or modified is **new** or an
**empty new table** — no existing row in any production table is read, rewritten
or back-filled. The only RLS/grant changes tighten access on the two *new*
tables (owner-bypass RLS + revoke the Supabase Data-API roles), matching the
established `e7a1b2c3d4f5` / `e9f2a1b3c4d7` lockdown pattern. `b9c0d1e2f3a4` is a
plain (non-`CONCURRENTLY`) `CREATE UNIQUE INDEX`, so it runs inside the
transactional DDL of the chain; `ota_update` holds zero rows beforehand, so the
unique index cannot fail on pre-existing duplicate-active data. Column types
reuse the portable set already in production (`GUID`, `String`, `Text`,
`Boolean`, `Integer`, `BigInteger`, `DateTime(tz)`).

**Drift-safety.** Each step guards with `inspect(bind)` (create-if-absent /
add-column-if-absent / create-index-if-absent), so a re-run against a partially
migrated or drifted database is a no-op for objects already present.

---

## 2. Deployed-backend behaviour under an unapplied migration (verified)

Phase 04 item 3 asks whether the already-deployed backend handles the unapplied
OTA migration gracefully. **Finding:** the public manifest endpoint did **not** —
it returned **500** when `ota_update` was absent (reproduced locally and observed
on live prod). This PR fixes it: `select_update` now catches the
"undefined table" case (PG SQLSTATE `42P01` / SQLite "no such table"), rolls the
aborted transaction back, logs a warning, and returns **204 "no update"** so a
client keeps its embedded/current bundle instead of erroring.

Impact today is latent — the installed **build 3** apps still point `updates.url`
at `u.expo.dev`, so no real client hits this path yet — but once the **v1.0.1**
self-hosted build ships (PR #76), real clients would hit it on every check. With
this fix, an un-migrated or mid-deploy backend degrades cleanly instead of
500-ing update checks.

| Scenario (real PostgreSQL 17) | Before | After (this PR) |
|-------------------------------|--------|-----------------|
| `ota_update` absent → `GET …/manifest` | `500 internal_error` | **`204`** (+ one `WARNING` log) |
| `ota_update` absent → `GET …/app-update-policy` | `200` (unaffected) | `200` |
| after `alembic upgrade head` → `GET …/manifest` | `204`/manifest | `204`/manifest |

This does **not** weaken security: it only converts a missing-table error into
"no update", and only for the narrowly-matched `42P01`/"no such table" case;
genuine query errors still propagate.

---

## 3. Verification performed (pre-production)

| Check | Result | Evidence |
|-------|--------|----------|
| Single Alembic head | ✅ `b9c0d1e2f3a4` | `alembic heads` → one head |
| Full chain applies (SQLite + real PostgreSQL 17) | ✅ | `alembic upgrade head` from base; CI runs the same on PG + PostGIS |
| **Prod-exact drill** (`upgrade b7c8d9e0f1a2`, OTA absent) | ✅ | `ota_update` absent, `app_release.status` present — matches live prod |
| Chain reverses cleanly (real PG) | ✅ | `downgrade e9f2a1b3c4d7` drops `ota_update` + `mp_refresh_token`; `upgrade head` restores — round-trip clean |
| RLS enabled after apply (PG) | ✅ | `pg_class.relrowsecurity = t` for `ota_update` **and** `mp_refresh_token` |
| Data-API roles revoked (PG) | ✅ | `information_schema.role_table_grants` → `anon` has **no** grant on `ota_update` |
| `approved_digest` / `message_hi` columns present (PG) | ✅ | `information_schema.columns` |
| Single-active-release index (PG) | ✅ | `uq_ota_update_active_target` present, predicate `WHERE is_active`; two **concurrent** activations → exactly 1 active row, loser raises `IntegrityError` |
| Asset-availability gate (PG) | ✅ | publish refuses activation (`409 assets_unreachable`) unless the launch asset is publicly downloadable |
| Unmigrated serve path degrades to 204 (SQLite + PG) | ✅ | `test_ota_server.py::test_unmigrated_backend_degrades_to_204` + prod-exact PG probe |
| Full backend suite | ✅ 307 passed / 6 skipped | `pytest -q` (SQLite; CI also on PostgreSQL) |
| Backend certs == app-embedded certs | ✅ | SHA-256 match; the two apps' certs differ (cross-app isolation) |

---

## 4. Production procedure (execute only after owner approval)

Run in a maintenance window with the production `DATABASE_URL` (session-pooler,
port `:5432`). Steps marked **OWNER** need production credentials this agent does
not hold.

1. **Verify DB identity** — `SELECT current_database(), inet_server_addr();`;
   confirm production (not staging). **OWNER**
2. **Verify current revision** — `alembic current`. Expect `b7c8d9e0f1a2` (or
   `c7e1f2a3b4d5`). If it is something else, STOP and reconcile drift first.
3. **Fresh backup** — `pg_dump` / Supabase point-in-time snapshot; record the
   snapshot id + timestamp. **OWNER**
4. **Isolated restore drill** — restore the backup into a throwaway cluster,
   `alembic upgrade head`, then `pytest -q` against it; confirm `ota_update` +
   `mp_refresh_token` are created and the suite passes.
5. **Confirm the plan** — `alembic history` shows a single head `b9c0d1e2f3a4`;
   the pending list matches §1.
6. **Apply** — `alembic upgrade head` against production.
7. **Verify RLS + grants** — `relrowsecurity = t` for `ota_update` and
   `mp_refresh_token`; `anon`/`authenticated` hold no grant on either; every
   *other* table's `pg_policies` + grants are **unchanged** before/after.
8. **Verify single-active index** — `uq_ota_update_active_target` exists on
   `ota_update` with predicate `WHERE is_active`.
9. **Record preservation** — all pre-existing tables' row counts unchanged
   (additive migration touches none); spot-check `app_release` row count.
10. **Post-apply smoke** — `GET /api/v1/updates/customer/manifest` returns
    **204** (no active update yet) instead of 500; `GET …/app-update-policy`
    still 200.

## 5. Rollback

- **Schema:** `alembic downgrade b7c8d9e0f1a2` (or `c7e1f2a3b4d5`) disables RLS,
  drops the approval columns, then the `ota_update` table (and `mp_refresh_token`
  if included). Verified reversible on SQLite and isolated PostgreSQL
  (up→down→up round-trip).
- **Data:** none to restore — the tables are new and backend-internal.
- **Blast radius:** zero on existing features. With the §2 fix, the OTA serve
  path returns `204` whether the table is present-but-empty or absent, so a
  rollback cannot 500 a client.

## 6. Outstanding owner actions / blockers

- **OWNER approval** to execute production DDL (steps 1, 3, 6).
- **OWNER credentials** for the production DB identity check + backup.
- `OTA_OWNER_EMAILS` must be set in the production environment **before** any
  production OTA publish (publication is fail-closed without it). Set it to the
  owner's CRM admin login email(s), comma-separated — matched case-insensitively
  against the authenticated admin server-side. Do **not** list non-admin
  addresses.
- Apply this chain **before** rolling out the v1.0.1 self-hosted build (PR #76),
  so clients that start checking the self-hosted endpoint find the table present.
