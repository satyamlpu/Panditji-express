# Phase 03 — Production Stabilization Audit & Fix Report

**Status:** P0 fixes shipped (PRs #57, #58); P1/P2 tracked below.
**Scope of investigation:** read-only production inspection first (DB, live API, code), then targeted fixes in small reviewable PRs. No DB writes/resets, no APK rebuilds, no payment/release changes.

> **Verification honesty.** All verification below was performed by inspecting the production database (read-only), calling the live public API, and running the backend test suite. **Physical-device testing was _not_ performed** — the installed APKs run on the owner's phones, which this environment cannot drive. Device-side timing and the "before/after on real hardware" numbers must be captured by the owner; the client-behaviour analysis here is from the shipped JS, not from a device trace.

---

## 1. Headline root cause — "available Pandits not displayed"

**The single confirmed cause of the empty Pandit list is a 120-second heartbeat-freshness cutoff that silently excluded every online partner.**

Read-only gate funnel over the two production `mp_pandit` rows:

| gate | count |
|---|---|
| total partners | 2 |
| `status = approved` | 2 |
| approved **and** `availability = online` | 2 |
| + base coordinates present | 2 |
| **+ `last_heartbeat` within 120s** | **0** |
| `last_heartbeat` within 10 min | 1 |
| `last_heartbeat` within 30 min | 2 |

Both partners are approved, online, located (Kanpur, 26.4499/80.3319), and capable of 5–6 services — yet their heartbeats were **5–9 minutes old**, so the 120s window dropped them.

**Live reproduction** (at the partners' own coordinates):
- `GET /api/v1/mp/discovery/pandits?service_slug=ganesh-puja&lat=26.4499&lng=80.3319` → `[]` (HTTP 200)
- `GET /api/v1/mp/discovery/serviceability?...` → `{"serviceable":false,"reason":"No available partner near this location right now."}`

**Mechanism.** The mobile client only heartbeats from the **foreground** (dashboard poll + availability/booking-request calls). A backgrounded app, Android Doze suspending JS timers, a cold start, or a brief network gap all pause heartbeats past two minutes. The test pattern itself triggers it: the pandit marks online, then switches to the customer device to look — the pandit app is now backgrounded and goes stale in 120s.

**Fix (PR #57).** `HEARTBEAT_FRESH_SECONDS` 120 → **300** (shared by discovery + dispatch). A liveness *tolerance* for normal mobile-lifecycle gaps — the `approved`/`online` eligibility rules are unchanged and still apply in full; partners truly gone (>5 min) are still excluded. **No eligibility, verification, or booking-conflict rule was bypassed.**

---

## 2. API / network audit

- **API base URL** is correct in both apps: `eas.json` preview/production/production-apk all set `EXPO_PUBLIC_API_BASE=https://panditji-express2.vercel.app`; the localhost fallback only applies when unset. The problem is **not** a misconfigured endpoint.
- **Region.** Backend Vercel function runs in **syd1 (Sydney)** (`x-vercel-id: bom1::syd1::…`); Supabase Postgres is in **ap-southeast-2 (Sydney)**. Function↔DB are co-located (good), but the whole stack is far from Indian users, so **every API request pays an India↔Sydney round trip**, and cold starts add seconds. Measured: warm simple reads 180–480 ms; serviceability (cold) 3.4 s.
- **Discovery has no Google Maps dependency** — it is pure haversine over lat/lng. Maps is only used by the separate, flag-gated `/mp/geo/*` endpoints (503 when the key is unset). So an unset Maps key does **not** break discovery itself (though the client needs coordinates from somewhere).
- **Serverless pooler config is correct:** NullPool on Vercel, `prepare_threshold=None` for pgbouncer transaction mode, bounded QueuePool only off-serverless. No pooler bug found.

## 3. Mobile networking / state audit (client behaviour)

The "Something went wrong" string is **not** a caught JS crash (there is no React error boundary) — it is a data-state the list screens render on purpose when a fetch fails with no data.

- **RC1 (P0):** `useFocusResource` refetches on every tab/stack focus; on failure it set `error=true` **and** overwrote loaded data with `[]`, so screens escalated to a full-screen `ErrorState` on `error && data.length === 0`. A populated screen flashed "Something went wrong" on tab switch. **Fixed (PR #58):** keep last good data; only seed the fallback when the first load failed.
- **RC2 (P0/P1):** `usePolling` used `setInterval`, firing regardless of whether the prior async cycle finished — cycles overlapped on the slow/cold backend and piled requests into a storm (worst: pandit dashboard 3s poll doing 3 serial calls). **Fixed (PR #58):** self-scheduling recursive `setTimeout` (no overlap); dashboard poll 3s → 8s.
- **RC3–RC5 (P1, follow-up):** no `AbortSignal` on unmount/blur (abandoned requests + retries keep running); 15s per-attempt timeout × 2 GET retries ≈ 46s worst-case hang; customer home never fetches nearby pandits when there is no saved address and silently swallows failures to `[]`.
- **RC6 (P2):** a single 401 on the short-lived access token logs the user straight out, with no single-flight guard — concurrent polls can each fire the logout. Proper fix needs a backend refresh token.

---

## 4. P0 / P1 / P2 matrix

| ID | Sev | Area | Issue | Status |
|---|---|---|---|---|
| D1 | **P0** | backend | 120s heartbeat cutoff excludes online partners → empty discovery | **Fixed PR #57** |
| D2 | **P0** | backend | `base_lng` null → `haversine` TypeError → 500s whole endpoint | **Fixed PR #57** (latent) |
| D3 | **P0** | backend/ops | no diagnostic for "why isn't this partner shown?" | **Fixed PR #57** (`/discovery-diagnostics`) |
| M1 | **P0** | mobile | transient refetch wipes good data → "Something went wrong" on tab switch | **Fixed PR #58** |
| M2 | **P0** | mobile | fixed-timer polling overlaps → request storm / slowness | **Fixed PR #58** |
| R1 | **P1** | infra | Sydney stack far from Indian users → per-request RTT + cold starts | Open (needs owner decision — see §8) |
| P1 | **P1** | backend | booking-list serialization N+1 (`booking_out` → `_pandit_brief` per row) | Open (follow-up) |
| M3 | P1 | mobile | no request cancellation on unmount/blur | Open (follow-up) |
| M4 | P1 | mobile | 15s timeout × retries ≈ 46s hang; lower timeout, cap wall-clock | Open (follow-up) |
| M5 | P1 | mobile | nearby-pandit fetch needs saved address; silent `[]` on failure | Open (follow-up) |
| H1 | P1 | backend | heartbeat is 100% client/foreground-driven; no server keepalive | Mitigated by D1; revisit |
| P2 | P2 | backend | discovery scan has no LIMIT / no geo pre-filter at scale | Open |
| P3 | P2 | backend | no index on `last_heartbeat` | Open (low at current scale) |
| M6 | P2 | mobile | 401 logs user out; no refresh token / single-flight | Open (needs backend refresh token) |

---

## 5. Database optimization report

- **Pooler/connection lifecycle:** correct for Supabase transaction-mode pooler (NullPool on serverless, `prepare_threshold=None`). No change needed.
- **Indexes present:** `status`, `availability`, composite `ix_pandit_dispatchable(status, availability)`, capability FKs, GiST `ix_pandit_base_geog`.
- **Recommended (P2, deferred — low impact at 2 rows):** partial index on `last_heartbeat WHERE availability='online'`; add `LIMIT` + `ST_DWithin` geo pre-filter to discovery (it currently loads all capable+online then filters radius in Python).
- **N+1 (P1):** booking list endpoints serialize one extra pandit SELECT per row — batch-load with `WHERE id IN (...)`.
- **RLS note:** every app table has `ENABLE ROW LEVEL SECURITY` with no SELECT policies, relying on owner-bypass. Safe only while the app's DB role owns the tables (previously verified on prod). If a non-owner/restricted role is ever used, every SELECT returns empty silently — keep this in mind for any role change.

## 6. Deployment verification (what was checked, how)

- **DB:** read-only `psql` over the transaction pooler (`:6543`) — gate funnel + per-partner eligibility (status/availability/heartbeat-age/coords/capability/service-area). Pulled `.env.db` deleted after use.
- **Live API:** `curl` against `panditji-express2.vercel.app` — reproduced empty discovery + serviceability at the partners' coordinates; captured region + latency.
- **Tests:** backend suite green, including new `test_discovery_freshness.py` (150s shown, >300s excluded, null-`base_lng` no longer 500s) and `test_partners_admin.py` diagnostics + RBAC. `ruff` clean. pandit-app `tsc --noEmit` clean.
- **Not yet verified post-merge:** the live effect of the 300s window requires PR #57 merged + deployed, then re-running the gate funnel / live API. The ops `/discovery-diagnostics` endpoint is the standing tool to confirm it.

## 7. OTA vs native-rebuild classification

- **Backend (PR #57):** server-only; backward compatible with installed APKs; no rebuild.
- **Mobile (PR #58):** pure JS/hook changes → **OTA-able via EAS Update**; no native rebuild. Package IDs, EAS project, and signing untouched.
- **Follow-up mobile P1s (M3–M5):** all OTA-able JS.
- **Genuinely native (none required now):** `EXPO_PUBLIC_API_BASE` is build-time inlined, so a backend host/region change would need a rebuild — but it is currently correct, so no rebuild is warranted.

## 8. Remaining blockers / decisions for the owner

1. **Latency (R1, P1).** The biggest multiplier behind "slow" is the Sydney stack serving Indian users. Options: move the Vercel function region + Supabase to an India/Mumbai region, or add edge caching for read-heavy public endpoints. This is infra with cost/migration implications — **needs owner approval**, per the "no infra migration without evidence and approval" constraint. Evidence: every request pays India↔Sydney RTT; cold serviceability measured at 3.4 s.
2. **Backend refresh token (M6).** Needed to stop surprise logouts; mobile single-flight is the client half.
3. **Follow-up PR** for N+1 (P1), mobile request-cancellation/timeout (M3/M4), and nearby-pandit geolocation fallback (M5).
4. **Physical-device pass** (owner): install the OTA update, mark a pandit online, background the app ~3–4 min, and confirm the customer still sees them (now within the 300s window) and that tab-switching no longer shows "Something went wrong".

---

### PRs
- **#57** — `fix(discovery): widen heartbeat liveness window to 300s + ops diagnostics` (backend P0).
- **#58** — `fix(mobile): stop transient refetches wiping data + end polling storm` (mobile P0, OTA).
