# OTA Code Signing, Channels & Runtime Policy

How over-the-air (`expo-updates` / EAS Update) delivery is secured and routed for
the Customer (`com.panditjiexpress.customer`) and Partner
(`com.panditjiexpress.partner`) apps. Native Android signing (the APK keystore)
is a separate concern — see [§5](#5-android-keystore-native-signing).

## 1. What is configured

Both `app.json` files declare, under `expo.updates`:

```json
"codeSigningCertificate": "./certs/certificate.pem",
"codeSigningMetadata": { "keyid": "main", "alg": "rsa-v1_5-sha256" }
```

- Generated with the **official** `expo-updates codesigning:generate` /
  `codesigning:configure` mechanism (RSA, SHA-256, self-signed, 10-year validity).
- The app embeds **only the public certificate** (`<app>/certs/certificate.pem`,
  committed). At runtime `expo-updates` rejects any manifest/bundle not signed by
  the matching private key — a tampered or unsigned OTA cannot be applied.
- The certificate takes effect in the **next native build**; existing installs
  adopt it when users move to a code-signed build.

## 2. Where the private keys live (NEVER in the repo)

Generated outside the repository and kept there:

```
~/panditji-prod-backups/codesigning/customer-app/{private-key.pem,public-key.pem}
~/panditji-prod-backups/codesigning/pandit-app/{private-key.pem,public-key.pem}
```

`private-key.pem` is `chmod 600`; the directory is `chmod 700`. Defensive
`.gitignore` rules (`*.pem` per app + `**/private-key.pem` at the root, with a
`!certs/certificate.pem` negation so only the public cert commits) ensure a key
copied into the tree is never committed.

## 3. Signing updates at publish time (self-hosted — no EAS Update)

Delivery is **self-hosted**: no hosted EAS Update (`u.expo.dev`), no paid plan.
The publish pipeline (`.github/workflows/mobile-release.yml`, `kind=ota`) runs
entirely in CI and the request-serving backend never holds a private key — it
stores and serves the exact pre-signed bytes.

Flow (per app, per channel):

1. `expo export --platform android` produces the JS bundle + assets (`dist/`).
2. `scripts/ota/ci_sign_update.py prepare` builds the Expo Updates Protocol
   manifest (asset URLs → a GitHub Release; each `hash` = base64url SHA-256 of
   the bytes), **signs** the exact served bytes with the private key
   (RSASSA-PKCS1-v1_5 / SHA-256), and **verifies** that signature against the
   app's committed `certs/certificate.pem` — **fail-closed**: if it does not
   verify (key ≠ embedded cert) the job aborts and nothing is uploaded.
3. The bundle + assets are uploaded to a **draft GitHub Release** (durable,
   free, no Vercel egress for binaries).
4. The signed manifest is registered as a **DRAFT** in the backend via the
   scoped `X-Release-Token` (`POST /api/v1/admin/ota-updates/register`). It is
   never published by CI; an owner approves + publishes it in the CRM
   (production is owner-gated).

**Publish the GitHub Release before publishing in the CRM.** A draft Release's
asset URLs return `404` to anonymous clients. Before the backend marks an update
**active**, `publish_update` probes the manifest's launch-asset URL (a read-only
`HEAD` / 1-byte ranged `GET`, following redirects — no credentials sent, the
bundle is never streamed through the backend) and **refuses to activate**
(`409 assets_unreachable`) if it is not publicly downloadable. So the correct
order is: **publish the GitHub Release → then Approve + Publish in the CRM.** The
probe is controlled by `OTA_VERIFY_ASSET_AVAILABILITY` (default on; set to `0`
only in dev/test where asset hosts are not real).

The private keys are encrypted CI secrets
(`EXPO_CODE_SIGNING_PRIVATE_KEY_CUSTOMER` / `…_PARTNER`) passed to the signer via
an environment variable only; they are **never** written to the app bundle, the
website, a public manifest/asset URL, or the logs. The signing algorithm matches
`backend/app/services/ota_signing.py` byte-for-byte, cross-checked by
`backend/tests/test_ota_ci_signing.py` (CI-signed manifests verify with the same
code path the installed app runs).

> The legacy `eas update --private-key-path …` command still works for anyone on
> a paid EAS plan, but is **not** used by this project's pipeline.

## 4. Backup, recovery & rotation

- **Backup**: keep an encrypted offline copy of each `private-key.pem` (e.g. a
  password manager / encrypted vault). Losing it means you can no longer publish
  OTA updates that current code-signed installs will accept — only a new native
  build (with a new cert) can recover.
- **Recovery**: restore `private-key.pem` to the secure directory above; the
  committed public cert is unchanged, so publishing resumes immediately.
- **Rotation** (cert expiry or suspected key compromise):
  1. `codesigning:generate` a new key + cert into a fresh dir, `codesigning:configure`.
  2. Commit the new public cert; keep the old private key only until all installs
     have moved to a build carrying the new cert.
  3. Ship a **new native build** with the new cert (OTA alone cannot rotate the
     embedded cert — it is read from the binary).
  4. Sign subsequent `eas update`s with the new private key.

## 5. Android keystore (native signing)

Managed by **EAS credentials** (remote), independent of OTA code signing:
- Customer app has an existing EAS-managed keystore (a finished signed build
  exists). Verify with `eas credentials -p android` (interactive) or
  `eas build:list -p android`.
- Partner app's keystore is created/verified on its first EAS build.
- **Preserve** these keystores and the package identifiers
  (`com.panditjiexpress.customer` / `.partner`) — regenerating a keystore breaks
  Play Store update continuity. Back up via `eas credentials` → download keystore.

## 6. Channels, branches & runtime policy

- **Channels** (in both `eas.json`): `development` → dev client, `preview` →
  internal APK testing, `production` → Play Store (AAB) **and** the self-hosted
  download APK (`production-apk` profile). Preview and production are isolated —
  an update on `preview` never reaches a `production` install.
- **Branch mapping**: `eas channel:create <name>` + `eas branch:create <name>` +
  `eas channel:edit <name> --branch <name>` (or auto-created on first
  `eas update --channel <name> --branch <name>`).
- **Runtime compatibility policy**: `runtimeVersion` is the **`appVersion`**
  policy, so the OTA runtime equals the app's marketing `version` (currently
  `1.0.0`). A native-affecting change MUST bump `version`; that fences the new
  binary onto a new runtime so **incompatible OTA bundles can never reach an
  older native binary** (and vice-versa). The in-app client additionally sends
  its resolved `Updates.runtimeVersion` to the backend policy endpoint.

## 7. Rollback

- **OTA rollback**: republish the previous good update to the channel —
  `eas update:republish --channel production --group <previous-group-id>` — or
  publish a `rollback-to-embedded` directive. Installs pick it up on the next
  check and apply it at a safe boundary.
- **Release rollback (CRM/backend)**: `POST /admin/app-releases/{id}/rollback`
  re-points the published release to a prior build and archives newer ones; the
  website `/download*` and the in-app policy follow automatically.

## 8. Protected-activity suppression (verified)

`reloadAsync()` is refused while any protected activity holds the
reference-counted lock (`useAppUpdates` checks `useIsLocked()` before applying),
and `fallbackToCacheTimeout: 0` means no blocking reload at launch. Locks are
held during: **Auth** (login), **Booking**, **Payment** (Razorpay checkout),
**Tracking**, **Navigation** (partner en-route), **Puja** (in-progress), and
partner **Offer** review — so an automatic update can never interrupt a booking,
payment, navigation or auth flow. The update applies only at a user-confirmed
restart or the next cold start.
