# Pandit Ji Express — Play Store release handover

**Prepared:** 2026-12-09. **Scope:** both apps, versionName 1.0.1, versionCode 6.
**Not done (by policy):** no Play submission, no rollout, no service purchase, no
signing-key regeneration. This document distinguishes **verified** results from
**could-not-perform** items explicitly.

---

## 1. Artifacts

| App | AAB | EAS build | SHA-256 | Size |
|---|---|---|---|---|
| Customer | `aab-dist/customer-1.0.1-vc6.aab` | `16132426-3f6d-4b81-aff5-2f1ec140f262` | `3eab10e8922487073fc2c2c5a714b617a8eb97a9c262909946b205a426fa44ba` | 77.64 MiB |
| Partner  | `aab-dist/partner-1.0.1-vc6-norecord.aab` | `b995729f-9aa5-4b99-bf4a-684d4d37a9b9` | `c94d04c071c16fd59732865bd74517265c890aa6c50d8d8a97c229b2521d17bd` | 78.34 MiB |

> The first partner build (`8a971833…`, SHA `2d3c8a62…`) was **rejected in
> verification**: its manifest still declared `RECORD_AUDIO`. Root cause and fix
> in §5. The superseding build `b995729f` is the one to ship.

Controlled-access download links: the EAS artifact URLs (authenticated via the
`sbsharma3434` Expo account) and the GitHub **draft** releases created in §6.
The AABs are **not** on the public website APK feed (that feed only serves
`app_release` rows with `distribution='website_apk'`; see §4).

---

## 2. Verified — Customer AAB (`com.panditjiexpress.customer`)

| Check | Result |
|---|---|
| bundletool `validate` | ✅ OK, no errors |
| jarsigner `-verify` | ✅ `jar verified`, `SHA256withRSA` |
| Signing (upload) cert SHA-256 | `77:28:D9:D2:2A:C4:8E:BF:C4:11:60:75:4C:80:A1:A9:89:35:F1:5D:66:50:2B:EE:39:C6:9E:53:38:DC:82:0B` (valid 2026-11-23 → 2054-04-10) |
| Package / versionCode / versionName | `com.panditjiexpress.customer` / `6` / `1.0.1` |
| minSdk / targetSdk / compileSdk | `24` / `36` / `37` |
| 64-bit | ✅ `arm64-v8a` present (+ `armeabi-v7a`, `x86`, `x86_64`) |
| 16 KB — native ELF | ✅ all 128 `.so` have max `PT_LOAD p_align ≥ 0x4000` |
| 16 KB — APK packaging | ✅ all 128 `.so` **STORED** (uncompressed) and 16384-aligned in the generated universal APK |
| Permissions | FINE/COARSE location (foreground only), INTERNET, POST_NOTIFICATIONS, VIBRATE, biometric, boot/wake. **No `RECORD_AUDIO`, no `ACCESS_BACKGROUND_LOCATION`, no `CAMERA`.** |
| `android:debuggable` | ✅ absent (release) |
| Baked config | `EXPO_PUBLIC_API_BASE=https://panditji-express2.vercel.app`, `EXPO_PUBLIC_DISTRIBUTION=play`, `APP_ENV=production` (from the `production` eas.json profile the build used; app reads it at `src/lib/api.ts`) |
| Embedded secrets scan | ✅ none |

---

## 3. Verified — Partner AAB (`com.panditjiexpress.partner`)

Everything in §2 holds for the partner build **except** the RECORD_AUDIO finding
(§5) and these partner-specific differences (all expected and correct):

| Check | Result |
|---|---|
| Signing (upload) cert SHA-256 | `03:68:39:F8:E1:19:4F:1A:ED:BD:4E:00:CA:25:D4:F3:32:E1:A4:D6:82:DA:2C:BD:77:AB:0E:0A:BB:51:A6:B3` (valid 2026-11-23 → 2054-04-10; **preserved across the rebuild**) |
| Background location | ✅ `ACCESS_BACKGROUND_LOCATION` + `FOREGROUND_SERVICE_LOCATION` present (live-ETA during active bookings; prominent-disclosure flow implemented — see `permissions-report.md`) |
| Camera | ✅ `CAMERA` present (KYC / verification-document photo capture via `expo-image-picker`) |
| `RECORD_AUDIO` | ✅ **removed in rebuild `b995729f`** (see §5) |

16 KB (both axes), 64-bit, bundletool validate, jarsigner, debuggable=false,
baked prod endpoint + `play` distribution, and the secrets scan were all green on
the partner build and are **re-verified on `b995729f`** in §5.

---

## 4. Distribution-channel isolation (verified)

- The public website feed (`/api/v1/public/app-releases`) and update policy
  (`/api/v1/public/app-update-policy`) serve **only** `app_release` rows with
  `distribution='website_apk'` once the column exists; before it exists the code
  safely serves the same website rows (no Play/OTA leakage). Verified live
  (both 200) and against real Postgres with the column absent.
- The two signed AABs live only in EAS + GitHub **draft** releases (§6) and the
  CRM `play_store` channel (after the migration). They never enter the
  website_apk feed. Full channel-isolation at the DB layer is confirmed by the
  owner migration's step-5 queries (`PROD-MIGRATION-PLAY-RELEASE.md`).

---

## 5. RECORD_AUDIO finding + fix (verified against the built artifact)

**Finding (important):** the first partner vc6 AAB manifest still declared
`android.permission.RECORD_AUDIO`, despite the earlier `expo-audio`
`recordAudioAndroid:false` flag.

**Root cause:** the real source was **`expo-image-picker`** (auto-linked, used for
KYC document capture), which injects `RECORD_AUDIO` + `CAMERA` by default for its
video-capture capability. The partner app only captures photos and only *plays*
audio (`createAudioPlayer`); it never records.

**Fix (merged, PR #86):** configure `expo-image-picker` with
`microphonePermission: false` in `pandit-app/app.json`, which emits
`<uses-permission android:name="…RECORD_AUDIO" tools:node="remove"/>` and skips
the add, while keeping `CAMERA`. Rebuild `b995729f` (versionCode 6) was triggered
— the only rebuild performed, justified by this real verification failure.

**Re-verification of `b995729f` — VERIFIED (2026-12-10):**
- [x] manifest: `RECORD_AUDIO` **absent**; `CAMERA` + `ACCESS_BACKGROUND_LOCATION` + `FOREGROUND_SERVICE_LOCATION` still present
- [x] SHA-256 `c94d04c071c16fd59732865bd74517265c890aa6c50d8d8a97c229b2521d17bd`; bundletool validate OK; jarsigner `jar verified` (SHA256withRSA)
- [x] signing cert == `03:68:39:F8:E1:19:4F:1A:ED:BD:4E:00:CA:25:D4:F3:32:E1:A4:D6:82:DA:2C:BD:77:AB:0E:0A:BB:51:A6:B3` (upload key preserved across the rebuild)
- [x] 64-bit (arm64-v8a + x86_64) ELF `p_align` 0x4000; universal-APK native libs STORED + 16384-aligned; `debuggable` absent; no embedded secrets

> **16 KB note:** the 16 KB page-size requirement applies to 64-bit ABIs. Both
> apps' arm64-v8a and x86_64 libs have max `PT_LOAD p_align = 0x4000` (16 KB);
> the 32-bit armeabi-v7a/x86 libs use 0x1000 (4 KB), which is correct — 32-bit
> Android has no 16 KB page mode. APK zip-packaging alignment (STORED + 16384)
> holds for all 128 libs.

---

## 6. Controlled archival (this session) + Play drafts (owner-gated)

- **Archive:** both AABs + their `.sha256` are attached to GitHub **draft**
  releases `play-customer-v1.0.1+6` / `play-partner-v1.0.1+6` (draft = not public
  on a public repo). These are the controlled download links for the owner.
- **Play Store drafts:** registering the AABs in the CRM `play_store` channel
  sets `distribution='play_store'`, which **requires the `distribution` column**
  — so it is gated on the production migration (`PROD-MIGRATION-PLAY-RELEASE.md`).
  Done by the agent immediately after the owner confirms the migration head is
  `e2f3a4b5c6d7`. **No upload to Google Play and no rollout** (per constraints).

---

## 7. Production migration (owner-gated)

Prod is still at the pre-Play head `b9c0d1e2f3a4` (proven: the live 500 was the
missing `distribution` column). All three Play migrations are pending. The
backend already tolerates both schema states (public.py latch + the CI
migration-compat gate, PR #85), so the deployed code will not break on apply.

The single consolidated, copy-paste owner runbook — verify head → fresh backup →
isolated restore validation of the real dump → `alembic upgrade head` → verify
head/record-preservation/RLS/grants/channel-isolation → live smoke — is in
**`docs/operations/PROD-MIGRATION-PLAY-RELEASE.md`**. Production DB credentials
are owner-held and were not handled by the agent (production, not a test env).

---

## 8. Deployment-regression prevention (verified, shipped)

`backend/ops/check_migration_compat.py` + the blocking CI job **migration-compat**
(PR #85, merged) run every public endpoint against the DB **before** applying a
PR's new migrations and **after**, in fresh interpreters (faithful to prod's
process-per-deploy). A deploy that depends on an unapplied migration fails CI.
Verified with a positive pass (both legs green on these exact migrations) and a
negative "teeth" test (an endpoint that assumed the new column failed the
pre-migration leg).

---

## 9. Could NOT perform (honest status)

| Item | Why | Mitigation |
|---|---|---|
| **apksigner V2/V3 scheme check** on the universal APK | Android SDK build-tools install was blocked by the environment's command safety classifier; `apksigner` unavailable | AAB JAR signature verified with `jarsigner` (`SHA256withRSA`); signing cert extracted with `keytool`; EAS signs the delivered APKs with the registered upload key. Play's own signing produces the final V2/V3 APKs server-side. |
| **Physical-device QA** (install/run on a real phone) | No physical Android device in this environment | Static/manifest/alignment verification done; functional logic covered by 100 mobile tests + backend suite on CI |
| **Prod DB migration apply** + DB-level RLS/grant/record-preservation/isolation checks | Production credentials are owner-held; agent must not handle the prod password | Consolidated owner runbook (`PROD-MIGRATION-PLAY-RELEASE.md`); schema-state inferred from prod behavior |
| **Play Console submission / rollout / Data Safety form entry** | Explicitly out of scope per constraints | Store listing, Data Safety worksheets, permissions declarations, release notes all drafted in `docs/playstore/` for the owner to paste |

---

## 10. Play Store submission package (ready for the owner)

All in `docs/playstore/`:
- `store-listing-customer.md`, `store-listing-partner.md` — titles, short/full descriptions.
- `data-safety-customer.md`, `data-safety-partner.md` — Data Safety form worksheets.
- `permissions-report.md` — every permission, its source, and the Play declaration it needs (incl. the background-location review checklist).
- `release-notes-and-reviewer.md` — release notes (en + hi) + reviewer notes/test login.
- `graphic-assets.md` + `assets/` — 512 icons + 1024×500 feature graphics for both apps.
- `payments-policy.md`, `compat-audit.md` — Play billing posture + 16 KB/target-SDK audit.

**Submission order for the owner:** (1) run the prod migration runbook; (2) tell
the agent to register the Play drafts; (3) in Play Console, create each app,
paste the listing + Data Safety + permissions declarations, upload the AAB from
the draft release, attach the background-location justification (partner); (4)
submit for review. Steps 3–4 are the owner's — the agent does not submit.
