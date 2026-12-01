# Production Migration Safety Report — revision `e9f2a1b3c4d7`

_Status: **AWAITING APPROVAL.** This migration is merged to `main` (PR #37) and the application code that uses it is already live on production with every integration flag OFF — verified safe (see §6). The schema change below has **not** been applied to the production database and will not be until you approve this report._

## 1. The four new tables (exact names)
All use the marketplace `mp_` prefix (every marketplace table is `mp_`-prefixed).
1. **`mp_payment_webhook_event`**
2. **`mp_booking_location_event`**
3. **`mp_notification_delivery_attempt`**
4. **`mp_integration_audit_log`**

## 2. Purpose of each table
| Table | Purpose |
|---|---|
| `mp_payment_webhook_event` | Durable idempotency/inbox for payment-provider (Razorpay) webhooks — a UNIQUE `event_id` makes duplicate deliveries a no-op before the ledger is touched. |
| `mp_booking_location_event` | Purpose-limited GPS track points for an active booking (partner → customer live tracking). Model+table only right now; not yet wired to an endpoint. |
| `mp_notification_delivery_attempt` | Per-channel push-delivery log (sent/failed/skipped, attempts, last error) for observability + invalid-token cleanup. |
| `mp_integration_audit_log` | Integration/provider audit trail (provider, action, ref, meta) distinct from the admin `audit_log`. |

## 3. Current production Alembic revision
**`de1035e6959b`** (the consolidated CRM + service-areas + RLS-lockdown merge). This migration's `down_revision = de1035e6959b`, single head — a clean linear step. **Verify before applying:** `SELECT version_num FROM alembic_version;` must return `de1035e6959b`.

## 4. Schema changes
- **Additive only.** Creates 4 brand-new tables. **No** `ALTER`, **no** column add/drop/rename, **no** type change on any existing table.
- Columns: `mp_payment_webhook_event`(id, provider, event_id **UNIQUE**, payload JSON, received_at, processed_at nullable, created_at/updated_at); `mp_booking_location_event`(id, booking_id **FK→mp_booking ON DELETE CASCADE**, lat, lng, accuracy_m, recorded_at, …); `mp_notification_delivery_attempt`(id, notification_id **FK→mp_notification ON DELETE CASCADE**, channel, status, attempts, last_error nullable, …); `mp_integration_audit_log`(id, provider, action, ref, meta JSON, …). UUID PKs via the existing `GUID` type + `UUIDPk`/`Timestamps` mixins.
- DDL is drift-safe: inspector-guarded create (IF-NOT-EXISTS semantics), so re-running is a no-op.

## 5. Existing-data impact
**None.** Four new, empty tables. Zero rows read, modified, or deleted in any existing table. No backfill, no data migration. All current data (customers, pandits, bookings, payments, ledger, CMS) is untouched.

## 6. RLS & permission verification
- The migration includes a **PG-only guarded `DO` block** that, for each new table, runs `ALTER TABLE public.<t> ENABLE ROW LEVEL SECURITY` and `REVOKE ALL ON public.<t> FROM anon, authenticated` — matching the style of the production RLS lockdown `e7a1b2c3d4f5`. (No-op on SQLite/CI without Supabase roles.)
- **Why this matters:** production revokes the Supabase Data-API; a new table *without* RLS would be anon-reachable via PostgREST. With RLS on + anon/authenticated revoked, only the owner role connects — and the backend connects as `postgres` (owns tables, `rolbypassrls=t`), so application queries work and outside access is denied.
- **Post-apply verification queries:**
  - `SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('mp_payment_webhook_event','mp_booking_location_event','mp_notification_delivery_attempt','mp_integration_audit_log');` → all `relrowsecurity = t`.
  - `SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants WHERE table_name LIKE 'mp_%' AND grantee IN ('anon','authenticated');` → **no rows** for the 4 new tables.
- **Disabled-integration safety (verified live on prod today):** with flags at defaults (`payment_provider=mock`, `push_provider=none`, maps unset) the code never queries these tables — `POST /mp/webhooks/razorpay` returns `503 provider_disabled` and `create_order`/`push_send` short-circuit **before** any table access. So the schema can be applied before or after enabling any integration, in any order, with no window of breakage.

## 7. Foreign keys & indexes
- FKs: `mp_booking_location_event.booking_id → mp_booking(id) CASCADE`; `mp_notification_delivery_attempt.notification_id → mp_notification(id) CASCADE`.
- Indexes: UNIQUE on `mp_payment_webhook_event.event_id` (dedup); FK/lookup indexes on `booking_id`, `notification_id`; others per the model. All created with the tables.

## 8. Concurrency
- The migration only `CREATE`s new relations — it takes **no lock on existing hot tables** (`mp_booking`, `mp_payment`, `mp_ledger_entry`, …) and performs no data migration, so it cannot block live traffic. The FK constraints reference parents but adding a child table does not lock the parent's rows meaningfully for reads/writes.
- Safety nets applied at execution: `SET lock_timeout='5s'` and `SET statement_timeout='120s'` in-transaction (a blocked statement aborts rather than hanging).
- Existing concurrency guarantees are untouched (the accept-race protections `uq_dispatch_one_accepted` + row locks remain; `test_marketplace_concurrency.py` passes in CI on real Postgres).

## 9. Upgrade / downgrade results
- Verified on a throwaway SQLite DB: `upgrade → head` ✅, `downgrade -1` ✅, `re-upgrade` ✅ — all four tables create and drop cleanly, idempotent.
- CI (`alembic upgrade head` on **real PostgreSQL + PostGIS 16-3.4**) is green on PR #37; 217 tests pass / 6 PostGIS-only skipped-on-SQLite.

## 10. Production backup procedure (run immediately before applying)
Use the session pooler (**:5432**, not the 6543 transaction pooler) with the secure wrapper, and store the dump **outside** the repo:
```bash
mkdir -p ~/panditji-db-backups
python3 -I <scratchpad>/dbx.py /opt/homebrew/opt/postgresql@17/bin/pg_dump \
  --schema=public -Fc -f ~/panditji-db-backups/prod-public-pre-e9f2a1b3c4d7-$(date +%Y%m%d-%H%M%S).dump
chmod 600 ~/panditji-db-backups/*.dump
```
(PG 17 server → use pg_dump 17. The `public`-schema dump is fast and holds all app data.) Confirm the dump restores into a throwaway DB before proceeding, as done for the prior release.

## 11. Rollback procedure
- **Schema:** `alembic downgrade de1035e6959b` drops the 4 empty tables (safe — additive, no data). Alternatively leave the tables in place (harmless, unused) and keep integration flags OFF.
- **Code:** independent — Vercel one-click rollback to the prior deployment; the live code already tolerates the tables being absent (flags off → never queried), so a schema rollback needs no code change.
- **Data:** none to restore (no data was changed); the §10 backup is belt-and-braces.

## 12. Deployment compatibility
- **Code is already deployed** (PR #37 merged → Vercel) and healthy, running with the new tables **absent** and flags OFF — proven safe live (§6). This is the safe "code-before-schema" ordering.
- Applying the migration is therefore **non-breaking and order-independent**; no redeploy is required to apply it, and no integration turns on until its env flag is set.

## 13. Exact migration execution procedure
1. Verify current revision: `SELECT version_num FROM alembic_version;` → expect `de1035e6959b`.
2. Take the backup (§10) and confirm a test restore.
3. Connect via the **session pooler** `aws-0-ap-southeast-2.pooler.supabase.com:5432`, `sslmode=require` (the `dbx.py` wrapper does this; password via `PGPASSWORD`, never argv).
4. Apply, with timeouts set in-transaction: `alembic upgrade head` (or run the reviewed SQL for `e9f2a1b3c4d7` inside a `BEGIN; SET lock_timeout='5s'; SET statement_timeout='120s'; … COMMIT;`).
5. Verify: `alembic_version = e9f2a1b3c4d7`; the 4 tables exist; RLS on + anon/authenticated revoked (§6 queries); backend health 200 on `/public/settings` and `/mp/discovery/services`.
6. Integrations remain OFF until their env flags/keys are set per `PROVIDER-SETUP.md` — enabling them is a separate, independently reversible step.

---

**Requested approval:** apply migration `e9f2a1b3c4d7` to the production Supabase database per §13. I will not apply it until you approve.
