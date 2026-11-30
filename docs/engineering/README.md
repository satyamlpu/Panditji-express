# Engineering docs — Pandit Ji Express

The operational, build-and-ship documentation for engineers and future agent
sessions. Start here.

| Doc | What it's for |
|---|---|
| [`MASTER-EXECUTION-STATUS.md`](MASTER-EXECUTION-STATUS.md) | **Start here.** Program status: prod baseline, per-track status, merge order, ADR index, blockers, next steps, resume checklist. The one persistent status file. |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | The actually-implemented system: surfaces, BFF, modules, DB/migrations, auth, security, testing, configs. |
| [`ENVIRONMENT.md`](ENVIRONMENT.md) | Every env var, where secrets live, and the production boot-time validation rules. |
| [`DEPLOYMENT.md`](DEPLOYMENT.md) | Release workflow (migrate-first), hosts, scheduled jobs, and mobile APK/EAS builds. |
| [`ONBOARDING.md`](ONBOARDING.md) | Run the whole stack locally in ~10 minutes (SQLite + mock providers, no accounts). |
| [`TROUBLESHOOTING.md`](TROUBLESHOOTING.md) | Symptom → cause → fix for the common real-world failures. |

## Related doc areas
- [`../production/`](../production/) — prod migration history + as-executed SQL, runbook, rollback, backup/recovery, go-live.
- [`../security/DATABASE-SECURITY-AUDIT.md`](../security/DATABASE-SECURITY-AUDIT.md) — Data-API lockdown + RLS.
- [`../architecture/master-blueprint/`](../architecture/master-blueprint/) — the design-intent blueprint (ERD, API contracts, SLOs, DR). Where it diverges from the running system, `ARCHITECTURE.md` is authoritative.
- [`../audit/`](../audit/) + [`../crm/`](../crm/) — point-in-time platform audits and the CRM gap analysis / implementation tracker.
- Root [`../../README.md`](../../README.md) — project overview + quickstart.

## House rules (all tracks)
Clean Architecture · SOLID · DRY · KISS · YAGNI · additive migrate-first DB changes ·
single Alembic head · no new paid infra (Supabase Free + Vercel) · placeholders only in
`.env.example` · never force-push `main` · never self-merge or deploy your own PR.
