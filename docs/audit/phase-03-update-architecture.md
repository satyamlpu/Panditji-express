# Phase 03 — Free & Secure Application Update Architecture

**Status:** decision document (pre-launch). **Date:** 2026-12-07.
**Context:** the signed `eas update` publication (Brief C Task 4) failed because the
EAS account `sbsharma3434` has no paid plan, and *"EAS Update code signing requires a
subscription to the EAS Production or Enterprise plan."* We need a sustainable,
secure update path **without recurring subscription cost**. This document answers the
six-part brief: self-hosted OTA feasibility, CRM update management, the 1.0.1
stabilization scope, remaining production work, release security, and an A/B/C
architecture comparison with a recommendation.

> **Constraints honoured throughout:** no EAS purchase/upgrade; no unsigned OTA; code
> signing never disabled; no insecure JS download-and-execute; no native build started;
> no infra migration; no live-payment activation; no production secrets extracted.

---

## 0. Recommendation (read this first)

**Adopt a hybrid, zero-subscription update architecture:**

1. **Self-hosted, code-signed OTA** (Option C) for JavaScript/asset changes — served by
   the **existing FastAPI backend** (tiny signed-manifest JSON) with **bundles on GitHub
   Releases** (free, uncapped bandwidth). This reuses the **code-signing certificate and
   private keys already embedded in / recovered for the apps**, so no paid EAS plan is
   ever required.
2. **Native APK via GitHub Releases** (Option B — *already built and working*) for native
   changes and mandatory updates. Keep it as the floor.
3. **Reject paid EAS** (Option A) — it is the only option with a recurring bill (~US$99/mo)
   and buys nothing the self-hosted path can't do for this pre-launch app.

**Sequencing:** the self-hosted OTA endpoint and the `updates.url` switch land in the
**next native build (1.0.1)** — which the Phase 03 JS fixes need anyway (see §3). After
1.0.1 ships, every future JS/asset fix is a **free, silent, signed OTA**; native builds
are reserved for native changes (Firebase, foreground service — §4). This is the
decisive unlock: **one more build, then no build is ever required for a JS hotfix again.**

**Release security (done):** the `production-release` GitHub Environment now has a
**required-reviewer gate** (owner `satyamlpu`) — see §5. Production publishes can no
longer happen silently.

---

## 1. Self-hosted OTA feasibility

**Verdict: FEASIBLE, and secure, with no paid EAS plan.** The paid gate applies only to
Expo's *hosted* `eas update` signing service — not to the Expo Updates **protocol** or
the `expo-updates` **client**. The client is just `expo-updates` pointed at a `updates.url`;
it verifies a signed manifest against a certificate embedded in the build, and **any
server holding the matching private key can sign**.

### 1.1 What makes this work for *our* apps specifically

Both apps already ship with code signing configured (verified in-repo today):

```jsonc
// customer-app/app.json and pandit-app/app.json → "updates"
"codeSigningCertificate": "./certs/certificate.pem",
"codeSigningMetadata": { "keyid": "main", "alg": "rsa-v1_5-sha256" }
```

- `certs/certificate.pem` is present in **both** app repos.
- Build 3 was built from this config, so **the certificate is embedded in the shipped
  binaries**, and the matching **private keys were recovered and verified** (Brief C
  Task 4; stored under `~/panditji-prod-backups/codesigning/`).
- **Consequence:** a self-hosted server that signs manifests with those private keys
  produces updates that the apps' embedded certificate will verify. **We reuse the
  existing cert/keys — no new certificate, no paid EAS.**

### 1.2 The one wrinkle — `updates.url` is baked into the binary

`updates.url` currently points at `https://u.expo.dev/<projectId>` (EAS hosted), and like
the certificate it is fixed at build time. Redirecting an install to a self-hosted endpoint
therefore requires **a new build** (changing `updates.url` to our endpoint). The runtime
override (`setUpdateURLAndRequestHeadersOverride`) exists but needs
`disableAntiBrickingMeasures: true` and is explicitly risky — **we will not use it.**
Since the Phase 03 JS fixes already require a new build to reach users (build 3 predates
them and cannot receive the blocked EAS OTA), the `updates.url` switch rides along in the
**same 1.0.1 build** at zero extra cost (§3).

### 1.3 Protocol compliance checklist (what the server must implement)

Evaluated against the Expo Updates protocol spec and the official reference server:

| Capability | How it is satisfied self-hosted |
|---|---|
| **Protocol compatibility** | Manifest + asset endpoints; honour `expo-protocol-version: 1`, `expo-platform`, `expo-runtime-version`, `expo-channel-name`, `expo-expect-signature`; respond `multipart/mixed` (or single JSON per `accept`), with `expo-protocol-version: 1` + `expo-sfv-version: 0`. |
| **Signed manifests** | Sign the serialized manifest (RSA-v1_5-SHA256, `keyid=main`) with the existing private key; return `expo-signature` SFV header. Signature also covers assets (their hashes are in the manifest). |
| **Existing cert reuse** | Yes — the embedded cert verifies any manifest signed by the matching key. No re-issue. |
| **Runtime enforcement** | Server returns only a manifest whose `runtimeVersion` matches the request header; a mismatched update is never served (the classic brick vector). |
| **Asset hosting + integrity** | Each asset carries a Base64URL SHA-256 `hash` the client verifies; `url` is arbitrary → **assets live on GitHub Releases**, integrity enforced by the signed manifest. |
| **Channels** | Server reads `expo-channel-name` (set via `updates.requestHeaders`) and selects the update — e.g. `preview` vs `production`. |
| **Staged rollout** | **Not** a protocol primitive — the server implements percentage bucketing. We already have this: `app_update._bucket()` (see §2). |
| **Rollback** | Return a signed `directive` part `type: rollBackToEmbedded` to revert installs to the binary-embedded bundle. |
| **Offline fallback** | Built into `expo-updates`: server unreachable → last good cached update, else the embedded bundle (`fallbackToCacheTimeout: 0` already set). The app never bricks on a dead server. |

### 1.4 Serverless viability (our stack)

Fully viable. Each update check is a **single stateless HTTPS request** — no daemon. The
manifest + signature are **precomputed at publish time** and stored in Postgres (Supabase),
so the request-time function just looks up a row and returns it (no per-request re-signing).
**Bundles are 302-redirected to GitHub Releases**, so large bytes never transit the
function (this sidesteps Vercel's 4.5 MB response cap and its 100 GB Fast Data Transfer
allotment entirely — see §6). This maps cleanly onto FastAPI + Supabase + Vercel + GitHub
Releases.

### 1.5 Security & maintenance foot-guns (must get right)

- **Private-key secrecy** — the signing key = ability to push code to every install. Keep
  it only in GitHub Actions secrets / Vercel secrets (never in the repo). *Already the case.*
- **Runtime-version matching** — serving a JS update to a non-matching native runtime
  crashes the app. Enforce strict matching server-side.
- **Exact SFV formatting** of `expo-signature` / `expo-expect-signature`, and the mandatory
  `expo-protocol-version: 1` response header — malformed → verification fails.
- **Manifest correctness** — correct `launchAsset`, asset hashes, `createdAt` (client picks
  newest), `contentType`; immutable asset caching vs. short manifest cache
  (`private, max-age=0`).
- The official reference server is a **template, not production-grade** — we implement a
  hardened endpoint inside our backend, not a drop-in.

**Doc references:** protocol spec `technical-specs/expo-updates-1`, SFV `technical-specs/expo-sfv-0`,
`distribution/custom-updates-server`, `eas-update/custom-updates-server`, `eas-update/code-signing`,
SDK 58 `versions/v58.0.0/sdk/updates`, reference repo `github.com/expo/custom-expo-updates-server`.

---

## 2. Centralized CRM update management (design)

The existing release system already provides most of what the brief asks — the OTA work is
an **extension, not a rebuild**.

**Already in place** (`backend/app/models/release.py`, `api/routers/admin_releases.py`,
`services/app_update.py`):

- `AppRelease` per `(app_type, platform, channel)` with `version`, `build_number`,
  `runtime_version`, `download_url`, `checksum_sha256`, `size_bytes`, `is_mandatory`,
  `min_supported_version`, bilingual release notes, `status`.
- Full lifecycle: **draft → published → archived**, with `publish` / `unpublish` /
  `archive` / **`rollback`** / `register-build` endpoints and an audit trail.
- `evaluate_update_policy()` (version/build comparison, mandatory, maintenance) and a
  reusable percentage **`_bucket()`** rollout function.

**Additive extension for OTA** (all nullable/backward-compatible):

| Need | Change |
|---|---|
| Native **and** OTA releases | Add `release_kind: "native" | "ota"` to `AppRelease` (default `native`). |
| Signed OTA manifests | Store precomputed `manifest_json`, `manifest_signature`, `update_group_id`, launch-asset + asset refs (pointing at GitHub Releases). |
| Customer **and** Partner | Already modelled via `app_type`. |
| Draft/testing/published/archived | Reuse `status`; map `preview` channel = "testing". |
| Optional/mandatory native updates | Reuse `is_mandatory` + `evaluate_update_policy`. |
| Runtime compatibility | Reuse `runtime_version`; the manifest endpoint filters on the request's `expo-runtime-version`. |
| Release notes | Reuse `release_notes` / `release_notes_hi`. |
| Update telemetry | New lightweight `app_update_event` (update_id, install id, event: offered/downloaded/applied/failed) — feeds rollout decisions. |
| Rollback + audit | Reuse `rollback` endpoint + existing audit log; OTA rollback emits a `rollBackToEmbedded` directive. |
| Staged rollout | Reuse `_bucket()` keyed on a stable client id passed via `updates.requestHeaders`. |

**New public endpoint:** `GET /api/v1/updates/manifest` (protocol-compliant) — reads the
request headers, selects the newest matching **published** OTA `AppRelease` for the channel
+ runtime, applies rollout bucketing, and returns the stored signed manifest (or a
`rollBackToEmbedded` directive), 302-redirecting asset URLs to GitHub Releases.

---

## 3. Immediate stabilization release — 1.0.1 scope (NO build yet)

> Per the brief, **no native build is started**; this establishes the scope first.

**What 1.0.1 would carry:** all merged Phase 03 fixes that are not yet in a shipped binary —
heartbeat liveness window (#57), refetch-wipe + polling-storm fix (#58), N+1 booking
serialization (#60), hardened network layer (#61), partner presence heartbeat (#62),
cancel-on-blur / stale-guard / geolocation fallback / resume recovery (#64), marketplace
refresh-token rotation (#65), single-flight silent refresh (#66), plus the behavioral test
coverage (#68). **It would also switch `updates.url` to the self-hosted endpoint** (§1.2),
making 1.0.1 the first build on the free OTA architecture.

**Version / build mechanics:**
- `version`: `1.0.0 → 1.0.1`.
- `versionCode`: **do not hand-edit** — both apps use `autoIncrement: true` on the
  `production`/`production-apk` EAS profiles, so EAS assigns the next code **above build 3
  (→ 4)** automatically.
- **Package IDs preserved:** `com.panditjiexpress.customer`, `com.panditjiexpress.partner`.
- **Android signing preserved:** EAS-managed keystore (unchanged).

**Build-count discipline (the brief's key ask).** A native build is expensive; avoid a
1.0.1-then-1.1.0 double build. The remaining **native** work — Firebase FCM, foreground
service, permanent background presence (§4) — all requires a native build. Two options:

- **(a) Fold-in:** wait until the Firebase/foreground-service native work is ready and ship
  **one** build (1.1.0) carrying JS fixes + `updates.url` switch + native changes. Fewest
  builds; slower to get fixes out.
- **(b) Ship-now:** build **1.0.1** now (JS fixes + `updates.url` switch), accept a later
  **1.1.0** for the native work. Gets fixes + the OTA unlock out immediately; costs one
  extra build.

**Recommendation:** at pre-launch scale (≈2 owner devices + testers), **(b)** — ship 1.0.1
soon to get the fixes and the free-OTA foundation live; the one extra build is cheap
insurance against sitting on fixes while native work matures. Reassess if Firebase is within
days of ready, in which case **(a)**.

---

## 4. Remaining production work (unchanged, sequenced)

Tracked in `phase-03-availability-and-plan.md` / `phase-03-release-runbook.md`; the update
architecture changes only *how* these ship:

- **Firebase FCM**, **permanent background partner availability**, **foreground service**,
  **reliable booking-offer delivery**, **scheduler reliability** → all **native** → land in
  the next native build (1.0.1 fold-in or 1.1.0, per §3).
- **Owner-assisted production authentication verification** → still blocked on the secure
  owner-assisted session (dev-OTP secrets are redacted; token minting outside the login
  flow is correctly refused — not worked around).
- **Mumbai infrastructure migration** → feasibility only; **not executed** (needs separate
  approval).

Once 1.0.1 is on the self-hosted OTA channel, any *JavaScript* portion of this work (UI,
polling, offer-handling logic) can ship as free OTA between native builds.

---

## 5. Release security — owner-approved gate (DONE)

**Finding:** the `production-release` GitHub Environment had **no protection rules**
(`protection_rules: []`, `can_admins_bypass: true`), so a production OTA/native job would
have deployed with no human checkpoint.

**Availability:** required reviewers / wait timer / branch policies are **free on public
repositories** (this repo is public). They are Pro/Team/Enterprise-only for *private* repos.

**Configured today** via `PUT /repos/satyamlpu/Panditji-express/environments/production-release`:

```jsonc
{ "wait_timer": 0, "prevent_self_review": false,
  "reviewers": [ { "type": "User", "id": 246639648 } ],   // satyamlpu
  "deployment_branch_policy": null }
```

- Any job referencing `environment: production-release` (the production OTA and native jobs
  in `mobile-release.yml`) now **pauses for the owner to approve** via *Review deployments*
  before it runs or can read the environment's secrets.
- `prevent_self_review: false` so the solo owner can approve their own triggered deploy
  (otherwise a single-maintainer repo would deadlock); the gate still forces a deliberate
  manual approval — **"never silently publish" is enforced.**
- Add more reviewers (up to 6) or set `prevent_self_review: true` once there is a second
  maintainer.

---

## 6. A / B / C comparison & recommendation

| Dimension | **A. Paid EAS signed OTA** | **B. Free native APK (GitHub Releases)** | **C. Self-hosted signed OTA** |
|---|---|---|---|
| **Actual cost** | **~US$99/mo recurring** (EAS Production plan; signing needs Production/Enterprise) | **$0** | **$0 incremental** (reuses existing Vercel backend + Supabase; bundles on GitHub Releases) |
| **What it delivers** | Silent signed JS/asset OTA, hosted | Full app replacement only | Silent signed JS/asset OTA, self-run |
| **Technical feasibility** | Works, but blocked today (no plan) | **Already built & working** (`mobile-release.yml` native job → draft Release → CRM) | Feasible; reuses embedded cert + recovered keys; needs a manifest endpoint + the `updates.url` switch in the next build |
| **Security** | Expo-managed signing | APK signed by EAS keystore; user reinstalls | Same signing primitive as A (RSA-v1_5-SHA256, embedded cert); we hold the key — **key protection is on us** |
| **Update friction** | Low (silent) | **High** — every fix = full APK rebuild + manual reinstall; no silent delivery | Low (silent, background) |
| **Bandwidth/limits** | Expo's | GitHub Releases: 2 GiB/file, **uncapped free egress** | Manifest = tiny JSON on Vercel; **bundles 302→GitHub Releases** (uncapped); nowhere near Vercel's 100 GB |
| **Maintenance** | None (managed) | Low (pipeline exists) | **Moderate** — we own manifest correctness, runtime matching, key security, protocol headers |
| **Migration effort** | Upgrade plan (disallowed) | None | One manifest endpoint (reuses AppRelease/CRM/`_bucket`) + publish step + `updates.url` switch in 1.0.1 |
| **Complexity** | Lowest | Low | Medium (one-time) |
| **Recurring cost** | **Yes** | No | No |

**Vercel caveat (orthogonal to OTA):** Vercel's **Hobby** plan is non-commercial-only (ToS
§4) and hard-pauses at 100 GB/mo. The backend already runs on Vercel for this commercial
app, so the plan-tier question pre-exists and should be confirmed (is `panditji-express2` on
**Pro**?) independent of OTA. OTA itself adds only tiny JSON + redirects, so it does not move
the bandwidth needle.

### Recommendation

**Primary: C (self-hosted signed OTA) for JS/asset updates, with B (native APK) as the
mandatory/native channel. Reject A.**

- **C** gives the same silent, signed delivery as the paid service for **$0 recurring**,
  reusing cert/keys we already have, with full control and GitHub Releases' free uncapped
  bandwidth. The only wrinkle (`updates.url` is build-time) is absorbed by the 1.0.1 build
  the Phase 03 fixes need anyway.
- **B** stays as the floor for native changes and forced upgrades — it is already built and
  costs nothing.
- **A** is rejected: it is the only option with a monthly bill and adds no capability over C
  for a pre-launch app.

**Immediate next steps (all unblocked, none requiring purchase):**
1. Implement the protocol-compliant `GET /api/v1/updates/manifest` endpoint + publish step
   (reusing `AppRelease` / `_bucket`); store precomputed signed manifests in Supabase,
   bundles on GitHub Releases.
2. Add `release_kind` + OTA fields to `AppRelease` (additive migration) and the CRM UI.
3. Establish 1.0.1 scope (§3) and, when the native-work decision (a/b) is made, build it
   with `updates.url` pointed at the new endpoint.
4. (Done) owner-approved `production-release` gate.

---

*Prepared as part of Phase 03 stabilization. No services were purchased, no unsigned update
published, no infrastructure migrated, and no live payments activated in producing this
document. The only live change made was adding the required-reviewer protection rule in §5.*
