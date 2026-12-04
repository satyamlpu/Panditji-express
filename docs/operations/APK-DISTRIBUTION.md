# APK Distribution

How verified Android APKs are hosted and served for the website `/download`
routes and the in-app native-update flow. iOS is distributed via the App Store /
TestFlight (no self-hosted binary).

## 1. Requirement vs. the options

A release-build RN/Expo APK for these apps is ~40–80 MB. We need **durable**,
HTTPS, correctly-typed, large-file downloads with integrity verification and no
silent overwrite.

| Option | Durable? | Cost | Verdict |
|---|---|---|---|
| **EAS build artifact URL** | ❌ build artifacts are not a permanent public CDN | included | Fine as the *source* to fetch in CI; **not** the public download URL |
| GitHub Release assets | ✅ | free (public repo) | Workable fallback; ties distribution to GitHub |
| **Supabase Storage public bucket** | ✅ | see §4 | **Chosen** — same infra as media/KYC, versioned paths, public HTTPS URL |

**Chosen: a dedicated public Supabase Storage bucket `app-releases`** (config
`supabase_app_releases_bucket`, default `app-releases`), separate from the
private KYC bucket and the images-only media bucket.

## 2. Storage layout (versioned, never overwritten)

```
app-releases/<app_type>/<platform>/<version>-<build>/<app_type>-<version>-<build>.apk
# e.g. app-releases/customer/android/1.2.0-12/customer-1.2.0-12.apk
```

- A new build always writes a **new path** (version+build in the path), so a
  published artifact is immutable — a URL that worked keeps working.
- `contentType: application/vnd.android.package-archive`.
- Bucket is public-read; **writes are admin/service-role only**.

## 3. Pipeline (who verifies what)

1. **CI** (`.github/workflows/mobile-release.yml`, native job) downloads the EAS
   artifact, computes **SHA-256** and size, and (the build step itself) proves
   package id + signing + versionCode. *Uploading the APK to the bucket is the
   one credential-gated step* (needs the service-role key) — done in CI with a
   repo secret, or by an admin.
2. CI calls `POST /api/v1/admin/app-releases/register-build` with the resulting
   **HTTPS** `download_url`, `checksum_sha256`, `size_bytes`, version/build,
   runtime_version → stored as a **draft**.
3. An admin smoke-tests, then **publishes** (`/publish`). Publish refuses a
   release with no URL (`no_artifact`) or a non-HTTPS URL (`insecure_url`), so a
   dead/insecure link can never go live.
4. The website `/download*` routes + the in-app policy resolve to the published
   build automatically (no redeploy). Rollback re-points to a prior build and
   archives newer ones.

So of the item-6 checklist: versioned storage (§2), SHA-256 (CI + stored field),
package-id/signing/versionCode (CI build), size validation (`size_bytes ≥ 0`,
schema), trusted HTTPS URL (publish guard), automated draft registration
(`register-build`), controlled publication (publish gate) — **all covered**; the
only credential-gated action is the actual upload (service-role key).

## 4. Limits & cost (verify before enabling)

Supabase Storage (verify against the project's current plan):
- Free tier: ~1 GB storage + a monthly egress allowance; per-file upload limits
  apply. Two apps × a few retained versions × ~60 MB ≈ well under 1 GB; prune
  archived versions if needed.
- Egress scales with downloads — monitor it; front with a CDN only if egress
  becomes material. **Do not purchase additional services without approval.**
- If the plan can't reliably host both APKs, fall back to **GitHub Release
  assets** (free for a public repo) with the same `download_url` contract — no
  code change beyond where the URL points.

## 5. Security

- Public read, admin/service-role write only — no unauthorized replacement.
- Never overwrite a published path (immutability).
- Integrity: SHA-256 shown on the download card + stored; HTTPS enforced at
  publish; the EAS build fixes package id + signing.
- The service-role key lives only in CI/backend secrets — never in the app,
  the CRM frontend, or the repo.
