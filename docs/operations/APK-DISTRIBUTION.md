# APK Distribution

How verified Android APKs are hosted and served for the website `/download`
routes and the in-app native-update flow. iOS is distributed via the App Store /
TestFlight (no self-hosted binary).

## 1. Requirement vs. the options

A release-build RN/Expo APK for these apps is ~40–80 MB. We need **durable**,
HTTPS, correctly-typed, large-file downloads with integrity verification and no
silent overwrite.

| Option | Durable? | Per-file / egress | Verdict |
|---|---|---|---|
| EAS build artifact URL | ❌ temporary, not a public CDN | — | Fine as the *source* CI fetches; **never** the public download URL |
| **GitHub Release assets** | ✅ | 2 GB/asset; **no egress billing** on a public repo | **Chosen (primary)** — free, durable, immutable tags, public HTTPS, no new service |
| Supabase Storage (free) | ✅ | **50 MB/file cap** (< a universal APK); ~10 GB/mo egress | **Unsuitable** on the free plan — can't upload a >50 MB APK; egress ≈125–200 downloads/mo |
| Cloudflare R2 | ✅ | 10 GB free, zero egress | Viable alternative, but **adds a service/account** — not needed while the repo is public |

**Chosen: GitHub Releases on the public repo `satyamlpu/Panditji-express`.** No
Supabase Storage bucket and **no Supabase service-role key** are required for APK
hosting. (The `supabase_app_releases_bucket` config remains only as an optional
future backend; it is not used by this pipeline.)

## 2. Storage layout (versioned, never overwritten)

- **Tag** (immutable, one per build): `<app>-v<version>+<build>`
  — e.g. `customer-v1.2.0+12`, `partner-v1.0.0+3`.
- **Asset**: `panditji-<app>-<version>-<build>.apk`.
- **Public download URL** (immutable once the release is published):
  `https://github.com/satyamlpu/Panditji-express/releases/download/<tag>/<asset>`.
- A new build always creates a **new tag** → the artifact is immutable; a URL
  that worked keeps working. The release is created as a **draft** (its assets
  are not publicly downloadable) until it is deliberately published.

## 3. Pipeline (who verifies what)

`.github/workflows/mobile-release.yml`, `kind=native` job
(`production-apk` profile → installable APK, `contents: write` only):

1. **EAS build** the APK and download it.
2. **Validate** (fail-closed): package identifier matches the expected
   `com.panditjiexpress.customer` / `.partner` (`aapt dump badging`); the APK is
   v2/v3 **signed** (`apksigner verify --print-certs`, SHA-256 logged); compute
   **SHA-256** and **file size**.
3. **Publish a DRAFT GitHub Release** with the versioned tag and upload the APK
   asset (immutable destination).
4. **Register a DRAFT** in the backend via
   `POST /api/v1/admin/app-releases/register-build` with the durable GitHub URL,
   `checksum_sha256`, `size_bytes`, `version`, `build_number`, `runtime_version`,
   and release notes → stored `status=draft`, `is_active=false`.
5. **Manual gates** (human): publish the GitHub Release (assets become public),
   smoke-test, then **publish** in the CRM (`/publish`). Publish refuses a
   release with no URL (`no_artifact`) or a non-HTTPS URL (`insecure_url`).
6. The website `/download*` + the in-app policy resolve the published build
   automatically (on-demand revalidation — no redeploy). Rollback re-points to a
   prior build and archives newer ones.

Item-6/P2 checklist — versioned tags (§2), separate customer/partner assets,
immutable destinations, package-id + signing validation (CI, step 2), SHA-256 +
size (step 2), release metadata/notes (step 4), automated draft registration
(`register-build`), authorized publication (CRM publish gate), no temporary EAS
URLs (durable GitHub URL registered), no Supabase service-role key — **all
covered**.

## 4. Draft safety & integrity

- A **draft** GitHub Release's assets are not anonymously downloadable, and the
  backend row is `draft`/inactive — so the website never advertises it. The
  predictable public URL only resolves once the release is published.
- Unverified APKs are never auto-published: both the GitHub Release publish and
  the CRM publish are deliberate manual actions.
- Integrity: SHA-256 is computed in CI, stored, and shown on the download card;
  HTTPS is enforced at publish; the EAS build fixes package id + signing.

## 5. Security

- `GITHUB_TOKEN` is used only inside CI with `contents: write`; it is **never**
  exposed to the mobile apps or the website frontend.
- **Draft registration uses a scoped credential, not a personal admin token.**
  The CI `register-build` call authenticates with `X-Release-Token`
  (`secrets.BACKEND_RELEASE_TOKEN`, equal to the backend's
  `RELEASE_REGISTRATION_TOKEN`). That token is narrowly scoped to this one
  draft-only endpoint — it can register a `draft`, inactive release but can never
  publish — and is revoked by rotating the env var. A full admin JWT still works
  for humans, so no behaviour is lost. See the backend `require_release_registrant`.
- No Supabase service-role key is needed for APK hosting.
- Immutability: a published tag/asset is never overwritten.

## 6. Cost

Public-repo GitHub Releases: free, no storage or egress billing for release-asset
downloads. **Do not purchase additional services without approval.** If the repo
were ever made private (release downloads would then require auth), fall back to
Cloudflare R2 (10 GB free, zero egress) with the same `download_url` contract —
no code change beyond where the URL points.
