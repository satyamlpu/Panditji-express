# Backup, Recovery & Rollback — Pandit Ji Express

> Pandit Ji Express stores bookings, payments, ledger entries and payouts — a money
> system. Loss or corruption must be recoverable. This is the top-level index for
> the three concerns; the scripted mechanics live in `backend/ops/`.

| Concern | Primary mechanism | Script / doc |
|---|---|---|
| **Backup** | Supabase PITR (primary) + logical `pg_dump` (off-provider) | [`backend/ops/backup_db.sh`](../../backend/ops/backup_db.sh), [`backend/ops/RESTORE_RUNBOOK.md`](../../backend/ops/RESTORE_RUNBOOK.md) |
| **Recovery** | Supabase PITR restore, or `pg_restore` into a scratch DB | [`backend/ops/RESTORE_RUNBOOK.md`](../../backend/ops/RESTORE_RUNBOOK.md), [`backend/ops/restore_drill.sh`](../../backend/ops/restore_drill.sh) |
| **Rollback** | Vercel promote-previous (code) + forward-fix (DB) | [`ROLLBACK-PLAN.md`](ROLLBACK-PLAN.md) |

> **Targets (proposed — confirm with the business):** RPO ≤ 5 min (PITR),
> RTO ≤ 1 hour. Logical dumps give a coarser RPO (their schedule) but a portable,
> off-provider copy. Tracked as risk **R-1** in
> [`../audit/current-platform/19_RISK_REGISTER.md`](../audit/current-platform/19_RISK_REGISTER.md).

---

## 1. Backups

### Layer 1 — Supabase PITR (primary, manual)
Point-in-time recovery is the primary mechanism, enabled in the **Supabase
dashboard** (Database → Backups → enable PITR; needs the Pro plan). **An agent
cannot enable this** — it is a dashboard action on a paid plan. Record the
enablement date + retention window in [`backend/ops/RESTORE_RUNBOOK.md`](../../backend/ops/RESTORE_RUNBOOK.md).
This is blocker **B-5** in the master status doc.

### Layer 2 — Logical dumps (off-provider, scripted)
[`backend/ops/backup_db.sh`](../../backend/ops/backup_db.sh) produces a timestamped
`pg_dump -Fc` (custom-format, compressed, selectively restorable) archive, verifies
it with `pg_restore --list`, and prunes to `RETENTION` archives.

**Durable local backups go OUTSIDE version control**, in `~/panditji-db-backups/`:
```bash
# From the repo root, dump prod's public schema via the SESSION pooler (:5432).
# Prod is PG 17 → use a v17 pg_dump.
DATABASE_URL="postgresql://postgres:<pwd>@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres" \
RETENTION=14 \
  backend/ops/backup_db.sh ~/panditji-db-backups
```
- `~/panditji-db-backups/` is a **durable, non-repo** location — it is covered by
  the root `.gitignore` patterns (`*.dump` never matches a tracked path there, and
  it is outside the working tree anyway). **Never commit a dump.**
- The script already uses `pg_dump … -Fc --no-owner --no-privileges`. For a
  **schema-only, public-schema** dump (fast, for drift diffs before a migration):
  ```bash
  pg_dump --dbname="postgresql://postgres:<pwd>@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres" \
    --schema=public -Fc --no-owner --no-privileges \
    --file=~/panditji-db-backups/panditji_public_$(date -u +%Y%m%dT%H%M%SZ).dump
  ```
- Use the **session pooler / direct** connection (port **5432**), never the
  **:6543** transaction pooler (it does not support all dump operations).
- Match the client major version to the server (**v17**).

### Layer 3 — Scheduled backups (GitHub Actions)
[`.github/workflows/backup.yml`](../../.github/workflows/backup.yml) runs
`backup_db.sh` daily (02:17 UTC) against the `DATABASE_URL` repo secret and uploads
the archive as a workflow artifact (14-day retention). **GitHub artifacts are
convenient but retention-limited and not a true off-site vault** — for production,
point the upload step at object storage (S3/GCS) with lifecycle + encryption, and
keep the periodic local dump into `~/panditji-db-backups/` as the portable copy.

**Always take a fresh backup before any risky migration** (step 0 of every runbook).

---

## 2. Recovery

Full procedure (verify-then-cut-over, never restore in place over a live DB):
[`backend/ops/RESTORE_RUNBOOK.md`](../../backend/ops/RESTORE_RUNBOOK.md).

**Restore test (run quarterly and before any risky migration):**
1. Provision a **scratch** DB (a new Supabase project, or local Postgres).
2. Restore the latest dump into it:
   ```bash
   createdb panditji_restore_test
   pg_restore --no-owner --no-privileges \
     --dbname="postgresql://.../panditji_restore_test" \
     ~/panditji-db-backups/panditji_<STAMP>.dump
   ```
3. Verify integrity — row counts + newest rows for the money tables
   (`mp_payment`, `mp_ledger_entry`, `mp_booking`, `mp_payout`), and that CHECK /
   unique constraints are present.
4. App smoke test — point a staging app at the restored DB; hit `/health/db`.
5. Record the drill date, dump timestamp and **observed RTO** in the drill log in
   `RESTORE_RUNBOOK.md`; tear the scratch DB down.

**Automated drill** (CI/local, throwaway cluster, proves a dump actually restores):
```bash
bash backend/ops/restore_drill.sh
```
This is wired into CI as an advisory job (see the engineering CI docs). It seeds a
tiny table, backs it up with `backup_db.sh`, restores into a fresh DB, and asserts
the row count survived — catching a backup that dumps but does not restore.

**Real PITR recovery:** Supabase → Database → Backups → Restore → pick the
timestamp just before the incident; Supabase provisions a recovered instance;
update `DATABASE_URL` in both Vercel projects to the recovered connection string,
redeploy, verify `/health/db`.

---

## 3. Rollback

Full matrix per layer (code / DB / mobile / integrations):
[`ROLLBACK-PLAN.md`](ROLLBACK-PLAN.md). Summary:

- **Code / web (fastest):** in Vercel, **promote the previous successful
  deployment** (both projects) — instant, no rebuild. Do this first if the bad
  change is code/config.
- **Database — prefer forward fixes.** Migrations here are **additive** (nullable
  columns, widened CHECKs), so reverting the code is usually enough; the new schema
  doesn't break old code. Only if a migration must be undone and it is safe:
  `alembic downgrade -1` via the **session pooler** — review the migration's
  `downgrade()` first (dropping a column loses its data). For corruption, use PITR
  or restore a logical dump into a new DB and cut over.
- **Mobile:** OTA-eligible JS → `eas update` to roll back the channel; native
  regression → halt the staged store rollout, mark the bad release **inactive** in
  CRM App Releases so `/download` stops offering it.
- **Integrations:** set `PAYMENT_PROVIDER=mock` / `SMS_PROVIDER=none` to stop live
  charges/sends while investigating; the ledger stays intact.

**Rollback triggers:** after a deploy, `/health/db` fails, Sentry error-rate spike,
payments/bookings failing at elevated rates, or a data-integrity issue. Decide fast
— a clean revert beats debugging in production. After any rollback, record what
happened, confirm `/health/db` + a smoke flow, and open a forward-fix follow-up.

---

## 4. Related
- [`PROD-MIGRATION-HISTORY.md`](PROD-MIGRATION-HISTORY.md) · [`PROD-MIGRATION-RUNBOOK.md`](PROD-MIGRATION-RUNBOOK.md)
- Blueprint DR narrative: [`../architecture/master-blueprint/20_BACKUP_AND_DISASTER_RECOVERY.md`](../architecture/master-blueprint/20_BACKUP_AND_DISASTER_RECOVERY.md)
- Program status + blockers: [`../engineering/MASTER-EXECUTION-STATUS.md`](../engineering/MASTER-EXECUTION-STATUS.md)
