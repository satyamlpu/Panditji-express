# Production Migration History — Pandit Ji Express

> The actual, as-it-happened record of what production's database state was, the
> drift that was discovered, how it was reconciled, and the connection facts a
> future session needs to migrate prod again safely. This is the **history**;
> [`PROD-MIGRATION-RUNBOOK.md`](PROD-MIGRATION-RUNBOOK.md) is the forward-looking
> procedure and [`PROD-MIGRATE-driftsafe-EXECUTED.sql`](PROD-MIGRATE-driftsafe-EXECUTED.sql)
> is the exact SQL that ran.

---

## 1. What prod's state was

| | |
|---|---|
| Supabase project ref | `easvvosvjaiaqcjuggki` |
| PostgreSQL version | **17.11** |
| Alembic revision **before** | `c3e6a9f1d4b7` (phase-2 PostGIS geo) |
| Alembic revision **after** | **`de1035e6959b`** (single merged head) |
| Migrated on | **2026-11-29**, in one atomic transaction |
| Deployed code at migration time | `main` @ `630e8c0` (old backend), then `f052be9` (PR #30) after |
| Backend DB role | **`postgres`** — owns every table, `rolbypassrls = t` |

The migration carried the whole consolidated release forward in one chain:
KYC verification doc files (`e1a2b3c4d5f6`), app releases (`f2b3c4d5e6a7`), pandit
interview states (`a7c8d9e0f1b2`), booking preferred-pandit (`b8d0e1f2a3c4`),
pandit experience/specialisation (`d5e2f3a4b6c7`), CMS media + thumbnails
(`d4f7b1a9c2e8`), service areas (`f1a2b3c4d5e6`), push-token registry
(`d4f7a2b8c1e9`), the Data-API/RLS security lockdown (`e7a1b2c3d4f5`), and the
merge revisions that unify them into the single head `de1035e6959b`.

## 2. The drift that was discovered

Prod's `alembic_version` said `c3e6a9f1d4b7`, but a block of the CMS-media schema
from revision **`d4f7b1a9c2e8`** had already been applied to prod **out-of-band**
(created directly, not through Alembic, during earlier CMS-sync work). Concretely,
these objects already existed on prod while Alembic still thought they didn't:

- tables `media_asset`, `content_revision` (+ indexes `ix_content_revision_entity_type`,
  `ix_content_revision_entity_id`);
- `service.title_hi`, `service.thumbnail_media_id` / `thumbnail_url` / `thumbnail_alt`
  (+ index `ix_service_thumbnail_media_id`);
- `category.thumbnail_media_id` / `thumbnail_url` / `thumbnail_alt`
  (+ index `ix_category_thumbnail_media_id`);
- FKs `fk_service_thumbnail_media`, `fk_category_thumbnail_media`.

Running the **strict** generated SQL as-is would have thrown `relation/column
already exists` on the first of these statements and rolled the whole transaction
back — the migration could not complete.

## 3. How it was reconciled (the drift-safe variant)

Rather than hand-patch `alembic_version` (fragile, loses the audit trail), the
migration SQL was adjusted in **four** precise ways and run as a single
transaction. The exact file is
[`PROD-MIGRATE-driftsafe-EXECUTED.sql`](PROD-MIGRATE-driftsafe-EXECUTED.sql); the
deviations from the strict file are:

1. **Pooler-safe timeouts.** After `BEGIN`: `SET lock_timeout = '5s';
   SET statement_timeout = '180s';` — so the migration fails fast and rolls back
   cleanly instead of hanging and being killed by the Supabase pooler.
2. **Idempotent `d4f7b1a9c2e8` block only.** That one block uses
   `CREATE TABLE/INDEX IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, and
   `pg_constraint`-guarded FK adds, so re-applying the already-present objects is a
   no-op. **Every other block stayed strict** — if anything *else* had unexpectedly
   pre-existed, the migration was meant to fail and roll back so we could investigate.
3. **RLS as 36 individual statements.** The strict file enables RLS in one
   `DO $$ … LOOP $$` block; under the Supabase pooler that single long statement is
   killed. It was unrolled into 36 explicit `ALTER TABLE … ENABLE ROW LEVEL SECURITY`
   statements — one per application table — each short enough to survive. (The set
   of 36 is the complete application schema, excluding `spatial_ref_sys` and
   `alembic_version`, exactly as the loop's `WHERE` clause selected.)
4. **Hardened self-abort guard.** Proceed only if `alembic_version` holds **exactly
   one** row equal to `c3e6a9f1d4b7`; otherwise `RAISE` and roll back. A
   wrong/duplicate/corrupt state changes nothing.

The transaction committed, leaving prod at head **`de1035e6959b`** with RLS enabled
on all 36 tables and the Data-API access revoked from `anon`/`authenticated`.

### Why RLS is safe for the backend
The backend connects as role **`postgres`**, which **owns** the tables and has
`rolbypassrls = t`. A table owner always bypasses RLS, so enabling RLS is pure
defense-in-depth against the Supabase Data API — it does not add row filtering to
the application's own queries. This was verified on a staging clone before go-live
(owner full CRUD works; a non-owner no-grant role is blocked). See
[`../security/DATABASE-SECURITY-AUDIT.md`](../security/DATABASE-SECURITY-AUDIT.md)
and the preflight notes summarised in [`FINAL-TEST-REPORT.md`](FINAL-TEST-REPORT.md).

> **Prerequisite that must stay true:** prod's `DATABASE_URL` must connect as the
> table-owner `postgres` role. If it were ever changed to a restricted, non-owner,
> non-`BYPASSRLS` role, every query would start failing after RLS is enabled. The
> `DATABASE_URL` lives in the Vercel/Render dashboard, not the repo.

## 4. Strict vs as-executed — which file is which

| File | What it is | Use it when |
|---|---|---|
| [`PROD-MIGRATE-c3e6a9f1d4b7-to-de1035e6959b.sql`](PROD-MIGRATE-c3e6a9f1d4b7-to-de1035e6959b.sql) | **Strict**, generated form (`alembic upgrade … --sql`). Errors if any object pre-exists. | A clean prod with no drift; or to diff against Alembic output. |
| [`PROD-MIGRATE-driftsafe-EXECUTED.sql`](PROD-MIGRATE-driftsafe-EXECUTED.sql) | **As-executed** drift-safe variant that actually ran on 2026-11-29. | The historical record of what happened; a template for migrating a DB with the same known CMS-media drift. |
| [`prod-migrate-from-c3e6a9f1d4b7.sql`](prod-migrate-from-c3e6a9f1d4b7.sql), [`prod-migrate-cms-d4f7b1a9c2e8.sql`](prod-migrate-cms-d4f7b1a9c2e8.sql) | Earlier per-chunk SQL from intermediate release planning. | Historical reference only. |

> **Preferred going forward:** future migrations should run through Alembic
> (`alembic upgrade head`) from a clean, drift-free head. Hand-written SQL is for
> situations where drift or the pooler forces it, as happened here.

## 5. How to connect for future migrations

- **Use the Supabase SESSION pooler**, host `aws-0-ap-southeast-2.pooler.supabase.com`,
  **port 5432**. Alembic and `pg_dump` need a real session; the transaction pooler
  (port **6543**) does not support them.
- The app's `DATABASE_URL` in Vercel is the **:6543 transaction pooler** — unusable
  for migrations. Build a **separate** session-pooler URL for migration work:
  ```
  postgresql+psycopg://postgres:<password>@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres
  ```
  (For raw `psql`/`pg_dump`, drop the `+psycopg`.) The password is in the Supabase
  dashboard → Project Settings → Database. **Never commit it.**
- Prod is **PostgreSQL 17.11** → use a **v17** client (`pg_dump`/`psql` 17). A
  mismatched client major version can refuse the dump.
- Always `SET lock_timeout` + `statement_timeout` after `BEGIN` on the pooler, and
  keep each statement short (the pooler kills long single statements).
- Run migrations **before** deploying new code (additive, migrate-first — ADR-03).

### Standard procedure
```bash
cd backend
export DATABASE_URL="postgresql+psycopg://postgres:<pwd>@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres"
alembic current      # confirm the starting head
alembic heads        # MUST be a single line (one head)
alembic upgrade head # applies pending revisions
alembic current      # confirm you reached the expected head
```
If drift is suspected, dump the schema first and diff it against a fresh
`alembic upgrade head` on a throwaway DB (that is exactly how the drift here was
caught and the drift-safe SQL validated). See
[`BACKUP-RECOVERY-ROLLBACK.md`](BACKUP-RECOVERY-ROLLBACK.md) for backup-first steps.

## 6. Timeline

| Date | Event | Head |
|---|---|---|
| (pre) | Prod on phase-2 PostGIS geo | `c3e6a9f1d4b7` |
| (pre) | CMS-media objects applied out-of-band (the drift) | still `c3e6a9f1d4b7` (Alembic unaware) |
| 2026-11-24 | Staging preflight: dry-run, schema diff, dual-backend compat, RLS-role verdict | — |
| 2026-11-29 | **Drift-safe migration executed on prod, one transaction** | **`de1035e6959b`** |
| 2026-11-29 | PR #30 merged to `main` (`f052be9`), Vercel redeploys both projects | — |

## 7. Related
- Forward procedure: [`PROD-MIGRATION-RUNBOOK.md`](PROD-MIGRATION-RUNBOOK.md)
- Rollback: [`ROLLBACK-PLAN.md`](ROLLBACK-PLAN.md) · Backups: [`BACKUP-RECOVERY-ROLLBACK.md`](BACKUP-RECOVERY-ROLLBACK.md)
- Security: [`../security/DATABASE-SECURITY-AUDIT.md`](../security/DATABASE-SECURITY-AUDIT.md)
- Program status: [`../engineering/MASTER-EXECUTION-STATUS.md`](../engineering/MASTER-EXECUTION-STATUS.md)
