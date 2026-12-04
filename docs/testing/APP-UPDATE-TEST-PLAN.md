# App Update System — Test Plan

Verifies the OTA, native-update, remote-config and feature-flag system. The
backend logic is covered by automated tests; the on-device items must be run on
**actual installed native builds**, not web exports. Nothing here is declared
production-ready until the on-device items pass.

## 1. Automated (backend) — implemented

`backend/tests/test_app_update_system.py` (17 tests), run in the suite
(234 passed / 6 skipped):

- [x] Semver compare (trailing-zero equivalence, unknown version sorts lowest).
- [x] Policy: no release → no update; optional (newer, not forced); required
      (below min-supported); mandatory release forces update; current==latest → none.
- [x] Maintenance surfaced in the policy.
- [x] Remote config: defaults served; ETag → 304; admin edit bumps version + ETag.
- [x] Feature flags: platform gate, min-version gate, kill switch forces OFF.
- [x] Publish requires an artifact (409 without `download_url`); goes live + stamps date.
- [x] Rollback deactivates strictly-newer live builds.
- [x] `register-build` creates a draft, invisible publicly until published.

## 2. Website (run against a running backend with seeded releases)

- [ ] `/download`, `/download/customer`, `/download/partner` render; latest
      published build shown; QR resolves to the permanent official URL.
- [ ] Customer link serves the Customer APK; Partner link serves the Partner APK.
- [ ] SHA-256 + size + min-Android shown match the artifact.
- [ ] Publishing a release updates the pages within the revalidate window (no redeploy).
- [ ] Unpublish/rollback updates the listing safely.
- [ ] A build with no URL shows an honest "coming soon".
- [ ] Nav/hero/footer/become-a-pandit entry points navigate correctly.
- [ ] Responsive + Light/Dark; WCAG AA contrast; booking/auth unaffected.

## 3. OTA (on an installed native build) — pending OTA client

- [ ] OTA update on an existing compatible installation downloads + applies at
      next safe restart.
- [ ] Incompatible `runtimeVersion` is **rejected** (not delivered) — class-D
      change does not arrive over the air.
- [ ] Update downloads in the background; failure keeps the last good bundle.
- [ ] Interrupted/failed download recovers; app still starts.
- [ ] Offline startup works on the cached bundle.
- [ ] OTA/JS rollback (republish previous) reaches the device.

## 4. Native update policy (on device)

- [ ] Optional update → dismissible modal; app continues on dismiss.
- [ ] Mandatory update → blocking screen → routes to /download/{app}.
- [ ] Maintenance mode → maintenance screen regardless of version.
- [ ] Update prompts/reloads are **suppressed** during payment checkout, booking
      creation, active offer, partner navigation, ongoing puja, live tracking,
      and auth transactions.
- [ ] Settings → About → Check for Updates works.
- [ ] Android install flow respects install permissions + user consent; data and
      login session preserved across a compatible update; package ID + signing
      unchanged. iOS via App Store/TestFlight.

## 5. Remote config & flags (on device)

- [ ] CRM config change (banner/announcement/support) appears on foreground refresh.
- [ ] ETag 304 avoids re-downloading unchanged config.
- [ ] Offline → last-known-good config; invalid stored config → safe defaults.
- [ ] Flag change (enable/disable/kill/min-version/platform/tester) reflects per context.
- [ ] A flag OFF never blocks a server-authorized action (and ON never grants one).

## 6. Compatibility & regression

- [ ] Both apps, Light + Dark + System themes; Hindi + English.
- [ ] Older installed app keeps working against the current backend (backward-compatible contracts).
- [ ] Android + iOS where supported.
- [ ] Existing booking, payment, location, notification, auth flows unaffected.

## Exit criteria

All §2–§6 boxes pass on physical devices before the update system is declared
production-ready.
