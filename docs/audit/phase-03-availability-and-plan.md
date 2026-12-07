# Phase 03 (cont.) — Availability Architecture, Infra Feasibility, Booking/OTA Verification & Device Checklist

Companion to [`phase-03-stabilization.md`](phase-03-stabilization.md). Covers the design + investigation deliverables that are not pure code: the permanent partner-availability architecture (and exactly which parts are OTA vs native vs credential-blocked), the Mumbai region feasibility, booking/dispatch + OTA pipeline verification, and the physical-device checklist for the owner.

---

## 1. Permanent partner-availability architecture

### 1.1 Why 300s is only a mitigation
Raising `HEARTBEAT_FRESH_SECONDS` 120 → 300 (PR #57) buys tolerance for brief foreground gaps, but the heartbeat is still **foreground-only** and **coupled to the dashboard poll**. A locked phone or a backgrounded app stops JS timers (Android Doze), so after the window elapses an *intentionally-online* partner still disappears. The real fix is to model availability as several independent facts and stop inferring "reachable" from "recently polled the dashboard".

### 1.2 The six-factor model (target)
Availability for discovery/dispatch should be the **conjunction** of these independently-tracked facts, never one proxy for another:

| Factor | Source of truth | Today | Target |
|---|---|---|---|
| **Intentional status** (online/offline) | partner toggles it | `mp_pandit.availability` | unchanged — the partner's explicit intent, persisted |
| **Device connectivity / liveness** | heartbeat / push round-trip | `last_heartbeat`, foreground-only | app-level heartbeat + push-reachability (below) |
| **Last known location + freshness** | GPS | `base_lat/lng` (onboarding only); `live_lat/lng` (active booking only) | periodic location refresh while online; freshness timestamp |
| **Eligibility / verification** | ops | `status=approved`, capabilities | unchanged — never bypassed |
| **Booking / availability conflict** | dispatch | `availability=busy`, active booking | unchanged |
| **Actual ability to receive an offer** | push delivery + accept path | assumed if fresh heartbeat | **push-confirmed** (data push → app ACK) before marking immediately bookable |

**Rule the design must preserve:** never advertise a disconnected partner as immediately bookable, and never bypass eligibility/verification/conflict checks to pad results. "Intentional online" + "stale/unreachable" should surface as *intends-to-work-but-not-reachable-now* (demoted/filtered for immediate dispatch), not as bookable.

### 1.3 Android background execution — what actually works
Investigated against Expo SDK 58 / Android Doze:

- **Plain JS timers (`setInterval`) in background:** do **not** run reliably. Doze and App Standby suspend timers within minutes of the screen locking. This is the root reason heartbeat dies. (Why the current approach fails.)
- **FCM high-priority data messages:** the reliable way to reach a backgrounded/Dozing device. Doze allows high-priority FCM to wake the app briefly. This enables a **push-to-confirm dispatch**: when a booking needs a partner, the server sends a data push; the app wakes, confirms it can take the job (and refreshes presence), then the offer is shown. This removes the need for a continuous background heartbeat for *dispatch correctness*. **Credential-dependent** (see 1.5).
- **Android foreground service** (persistent notification, e.g. "You are online for bookings"): the supported way to keep a short periodic task (heartbeat + location) alive while online, surviving background/lock. Requires native config (`expo-task-manager` + a foreground-service module / config plugin, `FOREGROUND_SERVICE` + `FOREGROUND_SERVICE_LOCATION` permissions) → **native rebuild**.
- **`expo-background-fetch` / `expo-task-manager` background tasks:** OS-throttled to ~15 min minimum and best-effort under Doze — fine for a coarse "still online" refresh, not for sub-minute presence. Native.
- **Background location (`expo-location` `startLocationUpdatesAsync`):** supported with a foreground service; gives both presence *and* fresh location while online. Native + sensitive permission.

### 1.4 Proposed design (phased)

**Phase A — OTA, no rebuild (ship now):** Decouple heartbeat from the dashboard/screen lifecycle.
- A top-level `PresenceProvider` (mounted under `AuthProvider`) owns the heartbeat: while authenticated **and** intended-online, send a heartbeat on a fixed ~60s interval regardless of which screen is focused, and an immediate heartbeat on `AppState` → `active` (returning to the app). Intended-online is seeded from the profile and updated whenever the partner toggles availability.
- Fixes the **tab-switch** and **return-to-app-within-5-min** cases fully; improves the "minimize briefly" case. Does **not** fix locked-screen/Doze (JS timers suspend) — that needs Phase B.
- Implemented in PR #62 (see below).

**Phase B — native rebuild + FCM (one consolidated build per app):**
- Add a **foreground service** so the presence heartbeat + periodic location run while online even when backgrounded/locked, with a clear "You're online" notification.
- Add **push-to-confirm dispatch**: server sends a high-priority FCM data message to candidate partners; the app ACKs reachability; dispatch prefers push-confirmed partners. This makes "actual ability to receive an offer" a *measured* fact, not an assumption.
- Bump `runtimeVersion` (new native runtime) — OTA JS from Phase A stays compatible with v1.0.0; Phase B ships as **one** new native build per app (not per-fix), per the no-unnecessary-rebuild rule.

### 1.5 Credential-dependent blockers (externally blocked — owner action)
- **FCM server credentials**: push-to-confirm and reliable background wake need a configured Firebase project — `google-services.json` in the app, and the **FCM server key / service account** on the backend. Memory indicates push scaffolding exists (PR #44/#45), but the production FCM credential wiring must be confirmed/provided by the owner. Until then, Phase B push cannot be verified end-to-end.
- **Play Console / foreground-service + background-location policy**: a persistent foreground service and background location require Play Store disclosures and a privacy-policy update at submission. Owner/policy decision.
- **Native rebuild + signing**: Phase B requires an EAS production build (keystore already EAS-managed; package IDs preserved). Owner triggers the build/submit.

---

## 2. Mumbai infrastructure feasibility (§5) — research, no migration performed

Researched 2026-12-07 against Vercel + Supabase docs. **No migration will be performed without explicit owner approval of a plan.**

### 2.1 Vercel (backend function region)
- **Mumbai `bom1` (ap-south-1) exists.** Current region is `syd1` (Sydney). Default for new projects is `iad1` (US).
- **Plan gating:** Hobby = single function region; Pro = 5 regions; Enterprise = all. Changing region: Project Settings → Functions → Function Regions, or `vercel.json "regions"`, or `vercel --regions bom1`. Hobby can select *one* region (so pinning `bom1` is expected), but the docs don't state it in those words — **verify in the dashboard** before relying on it.
- Vercel's own guidance: run functions in the same region as the database.

### 2.2 Supabase (database region)
- **Mumbai `ap-south-1` exists** as a specific region (not part of the generic "APAC/Singapore" option — must pick it explicitly). Current is `ap-southeast-2` (Sydney).
- **Existing projects cannot change region** ("Once you select a region … you cannot change it"). The route is **create a new Mumbai project and migrate**. The "Restore to a new project" clone keeps the *same* region, so it cannot be used for the move.
- **Free tier:** 500 MB DB, 5 GB egress, 2 active projects, **projects pause after 1 week inactivity**; automatic backups and PITR are **not** included; the clone feature is paid-only. A logical `pg_dump`-style migration works on Free but is manual; a paused source must be unpaused before dumping.

### 2.3 Migration outline (Supabase logical dump — the Free-tier path)
1. Create the new project in **Mumbai**.
2. Enable required extensions on the target **first** (PostGIS etc.).
3. `supabase db dump` roles → schema → data (`--use-copy --data-only`) from Sydney.
4. Restore with `psql --single-transaction -v ON_ERROR_STOP=1` (roles, schema, `SET session_replication_role=replica`, data).
5. Recreate Realtime publications, webhooks, storage files (separate copy script), and **rotate the app's DB URL + keys** to the new project.
6. Copy any Vault root key **before** pausing/deleting the old project (it becomes unretrievable once paused).

- **PostGIS:** install into the `extensions` schema (Supabase warns never `public`); as of PostGIS ≥2.3 the extension is **not relocatable**, so if the source has it in `public`, fix on source/target via `DROP EXTENSION postgis CASCADE` + recreate + restore. Confirm the target's PostGIS version matches the dump.
- **Downtime:** not quantified by the docs; the safe path is freeze writes → dump → restore → switch DB URL/keys. Duration scales with data size (currently tiny).
- **Rollback:** keep the Sydney project intact until the Mumbai project is verified; roll back by pointing the app's DB URL/keys back to Sydney. Do not pause/delete Sydney until verified and Vault key copied.
- **Cost:** a Mumbai project is a *second* project. Free allows 2 active projects but with the pause/backup limits above. For backups/clone/no-pause you need **Pro ($25/mo)**; extra project compute is ~$10/mo (Micro). Running both during cutover doubles compute for the overlap.

### 2.4 Expected improvement & recommendation
Qualitative only (docs give no latency numbers): co-locating functions **and** DB in Mumbai removes the India↔Sydney RTT that every request currently pays (measured cold serviceability 3.4s; warm reads 180–480ms). Expect the biggest win on cold/first requests and multi-round-trip flows. **Recommendation:** move **both** together (never one independently — split regions would re-introduce a cross-region function↔DB hop). This needs: Vercel region change (plan-check first) + a new Supabase Mumbai project + logical migration + env/key rotation. **Awaiting owner approval of this plan before any migration.**

---

## 3. Booking / dispatch reliability verification (§6)

Verified by code trace + the backend test suite (250 passed, 6 skipped), **not** by creating records in production (no destructive/prod-mutating actions).

- **Flow covered by tests:** discovery (`_available_partners`), booking creation + inline dispatch (`customer.py` create_booking → dispatch), offer generation/TTL (`OFFER_TTL_SECONDS=60`), accept (atomic, `test_marketplace_concurrency`), expiry + reassignment (`test_scheduled_dispatch`), completion, and the server-side offer sweep + scheduler cron (PR #53).
- **Consistency fix shipped (PR #57):** discovery and dispatch now share the same 300s freshness window, so a customer is less likely to see a partner that dispatch then can't reach. The deeper guarantee — "never show a partner who cannot actually receive an offer" — is fully delivered only by **push-to-confirm** (§1.4 Phase B).
- **Scheduler:** the low-latency sweep cron exists (PR #53). Its production cadence/config should be confirmed live after the current PRs merge (ops `/discovery-diagnostics` + sweep logs).
- **Not done (needs a controlled env):** a full prod end-to-end with a real partner device is part of the owner device checklist (§5), since it requires the pandit app live on a device.

## 4. OTA pipeline verification (§7)

- **Runtime compatibility:** both apps use `runtimeVersion.policy = "appVersion"` → runtime **"1.0.0"**. Installed APKs are **v1.0.0 build 3** → runtime "1.0.0". Production builds use channel **"production"** (`eas.json`), and the updates URL is set (`u.expo.dev/...`). **Therefore the OTA JS fixes in PRs #58, #61, #62 target runtime "1.0.0" and are delivered to the installed build-3 APKs over EAS Update with no rebuild.** ✅ Classification confirmed.
- **Code signing:** OTA code-signing was set up in PR #52 (release hardening). The actual publish command (`eas update --branch/-channel production`) is an **outward-facing publish to installed devices** and needs (a) EAS auth (`sbsharma3434`) and (b) **explicit owner go-ahead** — it is intentionally **not** run from here. Recommended: publish **after** PRs #58/#61/#62 merge and a device smoke test.
- **Rollback:** EAS Update supports republishing a previous update / `eas update:rollback`; keep the prior update on the channel so a bad JS push can be rolled back without a store release.

---

## 5. Physical-device testing checklist (§8) — for the owner to execute

> These require the apps running on real phones; this environment cannot drive them, so results are **not** claimed here. Run after the OTA publish of PRs #58/#61/#62.

**Partner presence (the core regression):**
1. Partner marks **online**; confirm customer (other device) sees them for a capable service nearby.
2. Partner switches tabs in the app for 2–3 min → customer still sees them. *(Phase A fix)*
3. Partner backgrounds the app (home button) 3–4 min, returns → still online, heartbeat fresh. *(Phase A)*
4. Partner **locks the phone** 5 / 15 / 30 min → **known limitation until Phase B**: expect to drop after 300s (document actual behaviour).
5. Toggle Wi-Fi ↔ mobile data; lose network 30s then restore → app recovers without a stuck error. *(PR #61)*

**Customer app stability:**
6. Rapidly switch Home/Bookings/Notifications tabs repeatedly on a slow network → **no full-screen "Something went wrong"** (last good data retained). *(PR #58)*
7. Let the access token expire mid-session → **single** bounce to login, not a loop. *(PR #61)*
8. Pull-to-refresh during a transient failure → content stays, inline error only.

**Booking / dispatch:**
9. Create a booking end-to-end with a live online partner → offer appears, accept, complete.
10. Let an offer expire → reassignment/sweep behaves (check within the sweep cadence).

**OTA:**
11. With a build-3 APK installed, publish the OTA to `production`, reopen the app twice → update applies; verify the fixes are live.
12. `eas update:rollback` (or republish prior) → app reverts cleanly.

---

## 6. Status summary

| § | Item | State |
|---|---|---|
| 1 | Existing PRs #57/#58/#59 | **Merged + backend deployed + verified** |
| 4 | Backend N+1 | PR #60 (open) |
| 3 | Mobile network layer (dedup, 401 single-flight, timeouts, abort support) | PR #61 (open) |
| 2A | Availability: heartbeat decoupled from screen lifecycle (OTA) | PR #62 (this batch) |
| 2B | Availability: foreground service + FCM push-to-confirm | **Native + FCM credentials → owner-blocked**; designed above |
| 5 | Mumbai region move | **Owner approval required**; plan above |
| 6 | Booking/dispatch | Verified via suite + trace; full prod E2E on device checklist |
| 7 | OTA pipeline | Verified compatible w/ build 3; **publish needs owner go-ahead** |
| 8 | Physical-device testing | Checklist handed to owner (not performed here) |

**Externally-blocked (not code):** FCM production credentials, native rebuild decision (Phase B), Mumbai migration approval, and the OTA publish authorization. Everything implementable without those is shipped or in review.
