# App Release Runbook

Operational guide for administrators and release managers. See
[APP-UPDATE-ARCHITECTURE](../architecture/APP-UPDATE-ARCHITECTURE.md) for the
model and [OTA-UPDATE-GUIDE](./OTA-UPDATE-GUIDE.md) for OTA publishing.

## Roles

- Release/publish, rollback, maintenance toggle, flag changes: **admin only**
  (every `/admin/*` route is staff-gated and fully audited).
- The CRM frontend never holds EAS tokens or service-role keys.

## 1. Where things are managed

| Task | Where |
|---|---|
| Register/edit a release, publish, roll back | CRM → **App Releases** (`/admin/releases`) |
| Remote config (banners, support, announcement) | `PUT /api/v1/admin/app-config/{app_type}` |
| Maintenance mode | `PUT /api/v1/admin/app-maintenance/{app_type}` |
| Feature flags | `/api/v1/admin/feature-flags` |

## 2. Publishing a native release (class D)

1. A new APK/AAB is produced by EAS Build (see OTA-UPDATE-GUIDE §6). **Do not**
   trigger builds just for website integration.
2. CI (or an admin) registers the verified artifact as a **draft**:
   `POST /api/v1/admin/app-releases/register-build` with version, build_number,
   runtime_version, download_url, checksum_sha256, size_bytes, min_android.
3. Smoke-test the draft build (install + launch + core flow).
4. **Publish** when ready: `POST /api/v1/admin/app-releases/{id}/publish`.
   - A release with no `download_url` **cannot** be published (409) — the site
     must never link a dead URL.
   - Publishing sets `status=published`, `is_active=true`, stamps `release_date`.
5. The website `/download`, `/download/customer`, `/download/partner` update
   automatically (data-driven, 5-min revalidate) — **no site redeploy**.
6. Installed apps see the new native version via `/public/app-update-policy` at
   next launch/foreground (optional unless the release is marked mandatory).

### Optional vs mandatory
Mark `is_mandatory` on a release (create/patch) to force installs below its
version to update before continuing. Use sparingly (security/data-integrity
fixes). Require explicit confirmation for mandatory updates.

## 3. Emergency rollback

To revert the public listing + update policy to a previous compatible build:

```
POST /api/v1/admin/app-releases/{previous_release_id}/rollback
```

This re-activates the target and **archives any strictly-newer live build** of
the same (app_type, platform, channel), so `/download` and the policy resolve to
the target as current. Audited. (OTA/JS rollback is separate — see
OTA-UPDATE-GUIDE §7.)

## 4. Maintenance mode

```
PUT /api/v1/admin/app-maintenance/customer
{ "active": true, "message_en": "...", "message_hi": "..." }
```

The app shows a maintenance screen regardless of version. Require confirmation
before enabling. Turn off by setting `active:false`.

## 5. Feature flags

```
PUT /api/v1/admin/feature-flags/<name>
{ "enabled": true, "apps": ["customer"], "platforms": ["android"],
  "min_version": "1.2.0", "tester_numbers": ["+9199..."], "rollout_percent": 25,
  "kill": false }
```

- `kill: true` forces the flag OFF everywhere (emergency kill switch).
- `tester_numbers` → ON for authorized testers regardless of rollout.
- Flags toggle **visibility only**; they never bypass backend authorization.

## 6. Release states

`draft` → `published` → `archived`. Only `is_active=true` rows are public and
feed the update policy. `register-build` always lands in `draft`.

## 7. Verification checklist after publishing

- [ ] `/download/customer` and `/download/partner` show the new version.
- [ ] Customer link serves the Customer APK; Partner link serves the Partner APK.
- [ ] SHA-256 on the card matches the artifact.
- [ ] `GET /public/app-update-policy` returns the expected policy for an old
      install (optional vs mandatory).
- [ ] Unpublish/rollback updates the listing within the revalidate window.
- [ ] Booking/auth/website flows unaffected.
