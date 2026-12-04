# Migration Safety Report — `b7c8d9e0f1a2` (app_release update-policy columns)

Presented per the execution rule *"do not apply new production database
migrations without presenting a safety report."* **Not to be applied to
production until explicitly approved.**

## 1. What it does

Adds **10 additive, nullable (or server-defaulted) columns** to the existing
`app_release` table, plus one index. No table is created or dropped; no existing
column is altered or removed; no data is migrated.

| Column | Type | Null/Default |
|---|---|---|
| `status` | varchar | NOT NULL, server_default `'draft'` |
| `is_mandatory` | boolean | NOT NULL, server_default `false` |
| `release_notes_hi` | text | NULL |
| `runtime_version` | varchar | NULL |
| `min_android` | varchar | NULL |
| `size_bytes` | bigint | NULL |
| `play_store_url` | varchar | NULL |
| `app_store_url` | varchar | NULL |
| `artifact_storage_path` | varchar | NULL |
| `release_date` | timestamptz | NULL |

Plus index `ix_app_release_status`.

## 2. Chain (single head)

- `revision = b7c8d9e0f1a2`, `down_revision = e9f2a1b3c4d7` (the current **prod**
  head). After this migration `alembic heads` reports exactly one head
  (`b7c8d9e0f1a2`), so CI's single-head validation passes and the standard apply
  works:
  ```bash
  alembic upgrade head        # or: alembic upgrade b7c8d9e0f1a2
  ```
  (Earlier service-areas / security / CRM branches were already unified by the
  existing merge migration `de1035e6959b`; this adds one linear revision on top.)

## 3. Drift-safety

`upgrade()` inspects existing columns and adds **only those absent**; the index
is created only if missing. Re-running against a partially-migrated or drifted
DB is a no-op. `downgrade()` drops the index + columns if present.

## 4. Preflight (read-only, run on prod before apply)

```sql
SELECT version_num FROM alembic_version;                 -- expect e9f2a1b3c4d7
SELECT column_name FROM information_schema.columns
 WHERE table_name='app_release' ORDER BY column_name;    -- confirm the 10 are absent
SELECT count(*) FROM app_release;                        -- note row count (unchanged after)
```

## 5. Backup / apply / verify / rollback

- **Backup**: `pg_dump` the `public` schema to secure off-repo storage
  (same procedure used for `e9f2a1b3c4d7`).
- **Apply**: via the :5432 **session pooler** (DDL), `lock_timeout=4s`,
  `statement_timeout=180s`; transactional (`add_column` is fast, no table rewrite
  for nullable/defaulted adds on PG).
- **Verify**: the 10 columns exist; `alembic_version = b7c8d9e0f1a2`; existing
  rows unchanged (`status` backfilled to `'draft'`, `is_mandatory` to `false`);
  `GET /api/v1/public/app-releases` still 200.
- **Rollback**: `alembic downgrade e9f2a1b3c4d7` (drops the additive columns +
  index). Backward-compatible: old backend code ignores the new columns.

## 6. Deploy ordering — DB FIRST (critical)

The new backend's ORM model maps the 10 columns, so `select(AppRelease)` emits
`SELECT … app_release.status, …`. If the **code** is deployed before the
**migration** is applied, those columns don't exist yet and the queries fail.

**Verified empirically** against a legacy-schema DB (app_release with only its
pre-migration columns, `alembic_version = e9f2a1b3c4d7`):

```
GET /api/v1/public/app-releases            -> HTTP 500
GET /api/v1/public/app-update-policy        -> HTTP 500
  internal_error: (OperationalError) no such column: app_release.status
```

Blast radius is **confined to the new app-update surface**:
- Affected (500 until applied): `/public/app-releases`, `/public/app-update-policy`,
  all `/admin/app-releases*` endpoints.
- **Unaffected**: `/public/app-config` + `/public/feature-flags` (read the
  `setting` table, not `app_release`), and the entire core marketplace
  (auth, bookings, finance, dispatch) — none of it touches `app_release`.
- The public website `/download*` degrades gracefully: `serverApi.getJson`
  returns `null` on a non-2xx, so the page renders the honest "coming soon"
  state rather than crashing.

There is **no auto-migrate on startup or deploy** (no startup hook in `main.py`,
nothing in the deploy config runs `alembic upgrade`; Vercel deploys on merge).
So the safe, backend-never-fails sequence is:

1. **(Approval required)** apply `b7c8d9e0f1a2` to Supabase prod (manual,
   session-pooler :5432) — §5.
2. **Then** merge PR #50, so Vercel deploys a backend whose columns already
   exist.

**Do not enable auto-merge** until step 1 is done: auto-merge would merge →
auto-deploy the new code before the migration, 500-ing the release endpoints.

## 7. Verification results — PostgreSQL 17 + PostGIS

Run on a throwaway **PG 17.11 + PostGIS 3.6.4** cluster, built from the codebase
to the current prod revision `e9f2a1b3c4d7`, seeded with 3 representative
`app_release` rows (2 active production, 1 inactive beta):

| Check | Result |
|---|---|
| Chain builds to prod head | ✅ reaches `e9f2a1b3c4d7` (single head) |
| **Upgrade** `→ b7c8d9e0f1a2` | ✅ 10 columns + `ix_app_release_status` added |
| Existing data preserved | ✅ 3 rows, ids + core fields identical |
| Backfill | ✅ `status='draft'`, `is_mandatory=false` on existing rows |
| **Downgrade** `→ e9f2a1b3c4d7` | ✅ 10 columns + index dropped, 3 rows intact |
| Re-upgrade | ✅ columns restored |
| **Drift idempotency** (stamp down, cols present, re-upgrade) | ✅ no error, ends at head |
| RLS / policies / grants | ✅ unchanged (`rowsecurity=true`, no policies, grants = owner only; anon/authenticated stay revoked) |
| **Old backend (origin/main, pre-#50) vs migrated DB** | ✅ `GET /public/app-releases` → **HTTP 200** (ignores new columns) |
| **Backup → restore** (`pg_dump -Fc` → `pg_restore` into fresh DB) | ✅ exit 0, head `b7c8d9e0f1a2`, 3 rows, 10 cols, PostGIS + RLS intact |

Together with §6's result (new backend → 500 on an *un*migrated DB), this proves
expand-and-contract safety: the migration can be applied while the **current**
prod backend runs (it stays up), and the **new** backend works only after the
columns exist — hence **DB-first**.

> The real prod backup is operational and credential-gated (session-pooler
> creds): `pg_dump -Fc "<prod_url>" -f backup_$(date +%F).dump` before apply;
> restore-test it into a scratch DB with `pg_restore` before relying on it.

## 8. Risk

**Low (migration itself).** Additive only, no rewrite, no RLS change (RLS
inheritance unaffected — no new table). Tested on SQLite (metadata) and intended
for PG apply; the full backend suite passes with the new columns
(235 passed / 6 skipped). The only real hazard is **deploy ordering** (§6),
handled by applying the migration before the code deploy.
