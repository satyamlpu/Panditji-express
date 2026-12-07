# Phase 03 — Release & Operations Runbook

Operational companion to `phase-03-stabilization.md` and
`phase-03-availability-and-plan.md`. Covers the integration review of the
Phase-03 fixes, the signed-OTA publish procedure (and its one hard blocker),
the backend refresh-token production-migration runbook, the Firebase Phase-B
credential checklist, and the final Mumbai region-migration execution plan.

Date: 2026-12-07. Author: automated stabilization pass (Claude).

---

## 1. Integration review — PRs #57 → #66

All merged to `main` except **#65** (backend refresh-token, gated on the
production migration — see §3).

| Requirement (brief §2) | Covered by | Mechanism |
|---|---|---|
| Tab-switch does not trigger repeated requests | #58, #61, #64 | `usePolling` is self-scheduling (no `setInterval` overlap); identical concurrent GETs are de-duplicated; focus loads carry a monotonic id and abort on blur |
| Data stays visible during a background refresh | #58, #64 | On a refetch failure the last-good data is never wiped (fallback seeded only on the *first* load); foreground-resume refetch keeps showing current data while it revalidates |
| API failures don't cause full-screen errors | #58 | Screens escalate to the error state only when `error && data.length === 0`; the no-wipe rule keeps `data` populated |
| Auth stays stable across normal use | #61, #66 | Single-flight logout (one bounce per session); silent refresh rotates the 15-min access token and retries once before any logout |
| Partner presence independent of dashboard navigation | #62 | App-level `PresenceProvider` owns the heartbeat on a 45 s cadence + foreground-resume beat, decoupled from the dashboard poll and the focused screen |
| Discovery reflects eligible partners | #57 | Freshness window 120 s → 300 s; `base_lng IS NOT NULL` guard prevents a 500; `discovery-diagnostics` ops endpoint exposes the eligibility funnel |
| Booking/payment not duplicated by retries | #61, #66 | Only idempotent GETs are auto-retried (5xx/network); mutations never are. The refresh-retry fires **only on a 401**, which guarantees the original request had no server-side effect, so retrying it cannot double-book or double-charge |

**Composition checks:**
- A GET that passes its own `AbortSignal` bypasses the in-flight dedup map (so
  one screen's cancellation can't tear down another's shared request) — correct
  by construction in `request()`.
- The silent-refresh wrapper (`doRequestAuthed`) sits *outside* the dedup map
  and *inside* nothing that would double-count, so a refresh is attempted once
  per failed request and coalesced to one network call by the auth layer's
  in-flight ref.
- The refresh endpoint call is marked `skipAuthRefresh`, so a 401 from the
  refresh itself cannot recurse into another refresh (it falls straight through
  to logout).

CI on all PRs: backend (PostgreSQL) suite, both mobile typechecks
(customer-app + pandit-app), frontend build — all green.

---

## 2. Signed OTA publish — procedure + blocker

### 2.1 State verified
- EAS account: `sbsharma3434` (Owner). Projects:
  customer `6cef0738-6a0e-4053-b7b4-26b6f7be3f85`,
  pandit `c45a1991-1796-4768-9cb9-3f85fb8520ab`.
- `runtimeVersion.policy = "appVersion"` → runtime **1.0.0**. Installed
  production build is **versionCode 3, runtime 1.0.0** (pandit build
  `2f3d2662…`, commit `3cc658e`). ⇒ **runtime-compatible**: a `1.0.0` update
  reaches build 3 with **no APK rebuild**.
- Channel `production` exists for both apps and currently has **no update
  groups** — this would be the *first* OTA either app has received.
- Reload safety: `UpdateGate` + `activityLock` return `null` while any protected
  activity is locked (payment, booking, offer decision, navigation, puja,
  tracking, auth), so an OTA never reloads the app mid-activity.
- Payload is JS-only (hooks, api layer, auth layer, services, one screen) — no
  native module/permission/config change ⇒ OTA-eligible, no rebuild.

### 2.2 ⛔ Blocker — code-signing private key is missing
Build 3 was compiled **with code signing enabled**
(`updates.codeSigningCertificate = ./certs/certificate.pem`,
`codeSigningMetadata.keyid = "main"`, verified at commit `3cc658e`). The APK
therefore **embeds the public certificate and will reject any update that is
not signed by the matching private key.**

Only the **public** certificate is in the repo (committed on purpose); the
**private key is git-ignored and is not present in any working copy or the
session scratchpad.** Searched: all git worktrees, both app trees, the
scratchpad — only `certs/certificate.pem` exists, never a private key.

Certificates found (so the owner can confirm which key matches):

| App | Cert subject | SHA-256 fingerprint | Expires |
|---|---|---|---|
| customer-app | `CN=Pandit Ji Express` | `A3:C5:77:BF:15:F2:09:E9:84:88:02:ED:68:86:F8:8B:67:E7:62:8C:50:41:08:DF:BD:52:62:96:CC:26:8D:5C` | 2036-12-05 |
| pandit-app | `CN=Pandit Ji Partner` | `EC:73:0F:BB:20:E5:CB:7F:64:8D:71:1A:F4:AD:67:D3:A8:AE:A6:78:90:DC:BF:BA:F4:DF:CF:5E:C7:82:EF:A3` | 2036-12-05 |

**Consequence:** publishing without the private key produces updates that every
installed app silently rejects — worse than not publishing (it *looks* shipped
but isn't). So the publish is held until the owner supplies the key.

> Regenerating the keypair is **not** a workaround: a new certificate would not
> match the one embedded in build 3, so existing installs would reject it. A new
> cert can only take effect via a new native build — which this change does not
> warrant and which would require redistributing APKs.

### 2.3 Resume steps (once the owner provides `keys/private-key.pem`)
For **each** app directory (`customer-app`, then `pandit-app`):

```bash
# 0. place the matching private key at ./keys/private-key.pem (git-ignored)
# 1. controlled pre-publish validation — bundle must export cleanly for the runtime
npx expo export --platform android --output-dir /tmp/ota-export-check

# 2. publish the signed update to the production channel
eas update --branch production \
  --message "Phase 03 stabilization: networking + availability + silent auth refresh" \
  --private-key-path ./keys/private-key.pem --non-interactive
```

Capture from each publish: **update group ID**, per-platform **update IDs**,
runtime (`1.0.0`), branch/channel (`production`). Record them in this file.

### 2.4 Post-publish verification
- `eas update:list --branch production` shows the new group, runtime `1.0.0`.
- `eas channel:view production` now points at the new group.
- On a device/emulator running build 3: cold-start twice (first launch fetches
  in the background per `checkAutomatically: ON_LOAD`; second launch runs the
  new bundle). Confirm no reload occurs while a protected activity is active.

### 2.5 Rollback
OTA rollback is immediate and does not need a build:
```bash
# option A: roll the channel back to the previous group (embedded build if first OTA)
eas channel:edit production --branch production   # then republish the prior group, or:
eas update:republish --group <PREVIOUS_GROUP_ID> --private-key-path ./keys/private-key.pem
```
Because this is the **first** OTA, rolling back = republishing an update that
matches the embedded build, or (cleanest) deleting the branch's pointer so
clients fall back to the embedded bundle. Clients revert on next cold start.

---

## 3. Backend refresh-token — production migration runbook (PR #65 gate)

PR #65 adds the `mp_refresh_token` table + `/api/v1/mp/auth/refresh`. The code
**must not deploy before the table exists** (`/otp/verify` writes to it). The
one approval gate in the brief is applying this migration to production.

### 3.1 Pre-flight
- **Correction (2026-12-07):** an earlier draft of this runbook stated prod head
  was `e9f2a1b3c4d7` and that `b7c8d9e0f1a2` was *also pending*. That was wrong.
  Verified directly against prod (`alembic current` via the Supabase session
  pooler): prod head was already `b7c8d9e0f1a2` (app-release-update-policy, which
  shipped with the Phase-02 release). Applying head therefore runs a **single
  step** — `c7e1f2a3b4d5` (mp_refresh_token) — not two.
- `c7e1f2a3b4d5` is additive + drift-safe (create-if-absent) and RLS-locked
  (owner-bypass; anon/authenticated revoked, guarded by `IF EXISTS pg_roles`).

### 3.2 Backup
Supabase (ap-southeast-2). Take a fresh logical backup immediately before:
```bash
pg_dump "$PROD_DATABASE_URL" --no-owner --format=custom -f pje_pre_mp_refresh_$(date +%Y%m%d%H%M).dump
```
Confirmed-restorable rehearsal: restore the dump into a throwaway local PG and
run `alembic current` + a smoke `pytest` before touching prod.

**Done (2026-12-07):** fresh public-schema custom-format dump taken
(`prod-public-pre-c7e1f2a3b4d5-20261207-123708.dump`, 126 KB, 249 objects incl.
`alembic_version`) and restore-verified on an isolated PostgreSQL 17 + PostGIS
cluster — 0 restore errors, 42 tables, 134 indexes, all 33 FKs re-validated with
0 failures, real app rows intact (mp_booking=3, mp_pandit=2, admin_user=1).

### 3.3 Apply
```bash
DATABASE_URL="$PROD_DATABASE_URL" alembic upgrade head     # or: ... upgrade c7e1f2a3b4d5
DATABASE_URL="$PROD_DATABASE_URL" alembic current          # expect c7e1f2a3b4d5 (head)
```
Then merge PR #65 → Vercel auto-deploys the code that uses the new table.
Verify: `POST /api/v1/mp/auth/otp/verify` now returns `refresh_token`;
`POST /api/v1/mp/auth/refresh` rotates; a reused refresh token → 401.

**Done (2026-12-07):** `c7e1f2a3b4d5` applied to prod (single step from
`b7c8d9e0f1a2`); `alembic current` = `c7e1f2a3b4d5 (head)`. Table verified on
prod: 8 columns, unique `ix_mp_refresh_token_jti`, composite
`ix_mp_refresh_token_principal`, `ck_mp_refresh_token_kind`, RLS enabled, zero
anon/authenticated grants. PR #65 merged → backend redeployed. Live-endpoint
check: `/api/v1/mp/auth/refresh` + `/logout` are served and enforce the #65
request schema (confirms the new code is live). A full live-token rotation on
prod was **not** exercisable this session — the dev-OTP secrets are redacted in
the Vercel env pull (and the prod OTP provider value is redacted), so no OTP
login could be driven. Rotation/reuse/revoke/suspended/concurrent behaviour is
instead proven by the 10 dedicated tests on the real app + DB and by an atomic
compare-and-set race test on real PostgreSQL READ COMMITTED (see §3.4).

### 3.4 Rollback
```bash
DATABASE_URL="$PROD_DATABASE_URL" alembic downgrade b7c8d9e0f1a2   # drops mp_refresh_token only
```
`TokenOut.refresh_token` is optional and the mobile client degrades gracefully,
so rolling the code back to access-only is safe at any time. If the migration
itself must be undone, the downgrade drops only the new table (no data loss to
existing tables). Worst case, restore the §3.2 dump.

**Verified this session (throwaway PostgreSQL 17):** the **actual Alembic chain**
(not hand-run SQL) was run from base → head on a PG-built database. Upgrade
`b7c8d9e0f1a2 → c7e1f2a3b4d5` creates the table (native `uuid` + `timestamptz`,
unique `jti` index, composite principal index, CHECK on `principal_kind`, RLS
enabled with no policies → owner-bypass only, zero anon/authenticated grants); a
marker row seeded in an existing table (`mp_customer`) survived the downgrade
`c7e1f2a3b4d5 → b7c8d9e0f1a2` (which drops only `mp_refresh_token`) and the
re-upgrade → record preservation + idempotency proven.

Behavioural: 10 dedicated tests green (rotate, reuse→401, logout revoke,
suspended customer/pandit blocked, row persisted/revoked, and a new
**concurrent-refresh** test asserting two simultaneous refreshes of the same
token yield exactly one 200 + one 401). Rotation was hardened to an **atomic
compare-and-set** (`UPDATE ... SET revoked=true WHERE jti=:jti AND revoked=false`,
proceed only if rowcount=1), and that atomicity was separately demonstrated on
real PostgreSQL READ COMMITTED with two genuinely contending transactions (one
rowcount=1, one rowcount=0) — so one presented refresh token can never mint two
live sessions.

---

## 4. Firebase + locked-screen availability (Phase B) — credential checklist

Phase A (shipped, #62) heartbeats app-wide while the app process is alive, but
**JS timers are suspended by Android Doze when the phone is locked** — so
reliable locked-screen presence needs native support: a foreground service
and/or FCM high-priority "push-to-confirm". This is **not** claimable with
app-level JS alone.

Native Phase B requires a native rebuild **and** these Firebase credentials.
They will be requested **one at a time** in the follow-up guided flow; listed
here for reference only (do not paste secrets into chat — place files directly):

1. **Firebase project** — the project ID that will own FCM for both apps.
2. **Android app registration** — package names
   (`com.panditji.customer` / `…partner`, confirm exact) added to the Firebase
   project; download each **`google-services.json`**.
3. **FCM server credential** — a **service-account JSON** (Firebase Admin SDK
   private key) for the backend to send pushes, stored as a backend secret
   (Vercel env), never committed.
4. **EAS ↔ FCM link** — upload the FCM key to EAS credentials
   (`eas credentials`) so builds can receive push.
5. **APNs** (only if iOS is added later) — not needed for the Android-only
   rollout.

Once provided, Phase B work = add `expo-notifications` + a foreground-service
config plugin, wire backend push-to-confirm on dispatch, and cut a new native
build (the one place an APK rebuild *is* justified).

---

## 5. Mumbai region migration — final execution plan (prepare only; do NOT execute)

Goal: cut backend + database latency for India users by moving from Sydney
(Vercel `syd1` + Supabase `ap-southeast-2`) to Mumbai (Vercel `bom1` + Supabase
`ap-south-1`). **Preserve the existing public backend URL.** Do not execute
until separately approved.

### 5.1 Feasibility (confirmed)
- Vercel `bom1` region exists; changing a project's region is a config change +
  redeploy — the domain/URL is unchanged.
- Supabase **cannot change an existing project's region**; it requires creating
  a **new** `ap-south-1` project and a logical migration. Free-tier projects
  cannot use the clone/PITR path and pause after a week of inactivity — a paid
  plan is required for a safe cutover (the one paid-infra item; needs approval).
- PostGIS ≥ 2.3 is not relocatable in place; the logical dump/restore path
  handles it.

### 5.2 Cost (to verify at execution time)
- Supabase Pro (new ap-south-1 project): ~US$25/mo (confirm current pricing).
- Vercel region change: no additional cost on the current plan.
- One-time: brief write-downtime during cutover (see §5.4).

### 5.3 Backup & restore
- `pg_dump --format=custom` of the Sydney DB (as §3.2).
- Restore into the new ap-south-1 project; run `alembic current` to confirm
  schema parity; run the backend suite against it (`DATABASE_URL` → new project).

### 5.4 Cutover
1. Freeze writes (maintenance flag) — target off-peak IST; expected window
   minutes, dominated by dump/restore size.
2. Final incremental `pg_dump` / `pg_restore` into ap-south-1.
3. Repoint backend `DATABASE_URL` (Vercel env) to the new project; set Vercel
   region to `bom1`; redeploy. **Public backend URL unchanged.**
4. Smoke-test `/api/v1/mp/discovery/services` + an authenticated read; verify
   latency from an India client.
5. Unfreeze writes.

### 5.5 Rollback
- Keep the Sydney project **read-write-capable but idle** for ≥ 48 h.
- If cutover fails validation, repoint `DATABASE_URL` back to Sydney + region
  back to `syd1` + redeploy. URL unchanged, so clients need no update.
- Decommission Sydney only after a clean validation window.

### 5.6 Constraints honored
No destructive change to the current prod DB; no paid infra provisioned without
approval; existing public backend URL preserved; no commercial-launch claim.

---

## 6. Owner action items

1. **OTA (blocking):** provide `keys/private-key.pem` matching the embedded
   cert (fingerprints in §2.2), per app → then §2.3 publishes both apps.
2. **Backend #65 (gate):** approve the §3 production migration → apply → merge
   #65 → verify.
3. **Firebase Phase-B:** start the §4 guided credential flow when ready.
4. **Mumbai:** approve §5 (incl. the one paid-infra item) before any execution.
