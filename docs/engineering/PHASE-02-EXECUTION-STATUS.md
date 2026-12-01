# Phase 02 — Execution Status (living)

_Baseline `origin/main @ 1c83a02`, head `de1035e6959b`. Updated as tracks land. See [`PHASE-02-MASTER-PLAN.md`](./PHASE-02-MASTER-PLAN.md)._

## Legend
⬜ not started · 🟦 in progress · ✅ merged & verified · ⛔ blocked (external credential) · ⏸ paused

## Track status

| Track | Scope | Branch / PR | State | Blocker |
|---|---|---|---|---|
| **Phase 01** | Repo audit + master plan + 8 docs | `feat/phase02-foundation` | 🟦 docs being written | — |
| **A** | Design system: tokens + ThemeProvider (light/dark/system) + shared UI primitives (both apps) + CRM dark-mode infra | `feat/phase02-foundation` → split as needed | ⬜ next | — |
| **B** | Customer app redesign | — | ⬜ | waits on A |
| **C** | Partner app redesign | — | ⬜ | waits on A |
| **D** | Razorpay payments (wire into existing ledger) | — | ⛔ | Razorpay test keys |
| **E** | Google Maps / Location / routing | — | ⛔ | Google Maps key + billing |
| **F** | Dispatch durability + Push (FCM/Expo) + Realtime + sound | — | ⛔(push) | FCM project |
| **G** | CRM + website modernization | — | ⬜ | waits on A (themes) |
| **H** | Security / performance / reliability | — | ⬜ | Redis/Sentry optional |
| **I** | Migrations (+RLS) / CI / EAS builds / release | — | ⬜ | — |

## Done before Phase 02 (prior sessions)
- PR #30 consolidated CRM + prod migration to `de1035e6959b` (RLS, service areas, CMS media); zero data loss.
- PR #31–#34 refactors; PR #35 dual-OTP prelaunch gate — all merged & deployed.
- Both APKs built (DEV-OTP prelaunch), install verified on Android 7+. "Parsing package" root-caused to device-side download (APKs valid: universal, v2-signed, minSdk 24, resources.arsc stored+aligned).

## Open items / blockers
1. **External credentials** gate D/E/F (Razorpay / Google Maps / FCM). Requested from user.
2. **Admin password** ≠ Vercel `SEED_ADMIN_PASSWORD` — admin-session revoke deferred until user resets or says skip.
3. **Branch drift**: `feat/discovery-enrichment` (checkout) + local `main` are behind `origin/main`. All work branches off `origin/main`. Stale worktrees untouched.
4. **DB migrations to prod** require explicit user approval (standing instruction) — not run autonomously.

## Decision log
- **Realtime transport** → Supabase Realtime (authenticated) + polling fallback; DB authoritative. Rationale: Vercel serverless can't hold sockets; no new paid infra; reuses existing Supabase.
- **Payments** → wire Razorpay into existing signed-webhook/idempotency/ledger path; do not touch ledger math; test-mode until live approval.
- **Design system** → single shared mobile module replacing the two diverging `ui.tsx`; semantic token layer over the existing brand palette; light default.
