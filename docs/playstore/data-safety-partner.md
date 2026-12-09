# Google Play Data Safety — Partner app (`com.panditjiexpress.partner`)

App: **Pandit Ji Partner** — Expo / React Native. Used by Panditjis (service
providers). Grounded in code as of 2026-12-09; citations relative to repo root
(`pandit-app/…`, `backend/…`). Undeterminable items marked **NEEDS OWNER
CONFIRMATION**.

## Ground-truth summary (code evidence)

- **Auth** — phone + OTP, `kind: "pandit"` (`pandit-app/src/services/auth.ts`).
  Phone **stored** unique/indexed: `backend/app/marketplace/models.py:85`
  (`Pandit.phone`).
- **Transit encryption** — HTTPS in production (`pandit-app/src/lib/api.ts:11-12`,
  `EXPO_PUBLIC_API_BASE`); localhost/10.0.2.2 is dev-only.
- **Location — foreground AND opt-in background.** This is the key differentiator
  vs the customer app. `pandit-app/src/lib/locationTracking.ts`:
  - Foreground: `Location.watchPositionAsync` (High accuracy, ~8s / 20m).
  - Background: `TaskManager.defineTask(LOCATION_TASK)` +
    `Location.startLocationUpdatesAsync(...)` with an Android **foregroundService**
    ("Sharing your live location"), started only after a separate
    `requestBackgroundPermissionsAsync()` grant.
  - `app.config.js` sets `isIosBackgroundLocationEnabled`,
    `isAndroidBackgroundLocationEnabled`, `isAndroidForegroundServiceEnabled`,
    and both when-in-use + always permission strings.
  - Every fix is POSTed to `POST /api/v1/mp/partner/location`
    (`services/partner.ts` → `routers/pandit.py:309`). The backend **rejects**
    location unless the partner is on an active booking (409 `no_active_booking`,
    `routers/pandit.py:331`) — purpose-limited by design.
- **Live location retention** — overwritten snapshot only:
  `Pandit.live_lat/live_lng/live_accuracy_m/live_at` (`models.py:120-123`,
  comment: "only kept while on an active booking; overwritten"). An append-only
  trail model `BookingLocationEvent` (`models.py:535`) **exists but is not
  written anywhere in the backend** (no references found) — so no location
  history is persisted today. **NEEDS OWNER CONFIRMATION** if that is intended to
  be wired on later.
- **KYC / verification documents** — the partner uploads identity documents.
  `POST /verification/documents` (`routers/pandit.py:515-597`) accepts a
  multipart `doc_type` + optional note + optional **file (photo/scan)** stored in
  **private** storage; `VerificationDocumentOut` (`schemas.py:277`) exposes only
  `has_file`/`content_type`, never the storage key. This is sensitive personal
  info (government ID / certificates / photos).
- **Profile** — name, languages, city, **base_lat/base_lng** (precise home/base
  coords), service radius, services, experience, specialisation
  (`PanditOnboard`, `schemas.py:141`).
- **Push token** — Expo push token collected + registered:
  `pandit-app/src/lib/push.ts` → `partnerService.registerPushToken` →
  `mp_push_token`. New-offer pushes. Custom notification sound
  (`offer_alert.wav`, app.json `expo-notifications`).
- **Presence/heartbeat** — `pandit-app/src/lib/presence.tsx` sends liveness
  heartbeats (no location payload) while online.
- **Crash/diagnostics** — Sentry, DSN-gated, `sendDefaultPii:false`,
  `tracesSampleRate:0` (`pandit-app/src/lib/observability.ts`).
- **Secure storage** — tokens in Keychain/Keystore (`pandit-app/src/lib/storage.ts`).
- **Payments** — the partner app has **no payment capture**; earnings/ledger are
  server-side (`routers/pandit.py` earnings). No Razorpay in the partner app.
- **Account/data deletion** — **no endpoint** (only `DELETE /push-token`,
  `routers/pandit.py:691`).

## Data Safety worksheet

### Personal info — Name
- Collected: **Yes** (required at onboarding). Shared: in-platform with customers
  (partner name shown on bookings, `PanditBrief`). Purpose: app functionality.
  Required: Required. Encrypted in transit: Yes. Deletion: **No mechanism — NEEDS OWNER CONFIRMATION.**

### Personal info — Phone number
- Collected: **Yes** (auth). Shared: customer sees partner phone on confirmed
  booking (`CustomerOut`-side `pandit` fields / booking detail) — in-platform.
  Purpose: account management + fulfilment contact. Required: Required.
  Encrypted in transit: Yes. Deletion: **No mechanism — NEEDS OWNER CONFIRMATION.**

### Personal info — Other (government ID / KYC documents, photos)
- Collected: **Yes** — identity/verification documents incl. optional file
  upload (`routers/pandit.py:515`). Stored in private storage. This likely maps
  to Google's **Personal info → Other info** and/or **Photos** (if images) and
  possibly **Files & docs**.
- Shared: No (internal review only; `reviewed_by` admin). Purpose: identity
  verification / fraud prevention / app functionality. Processed ephemerally: No
  (persisted until verification + beyond). Required: Required to be verified.
- Encrypted in transit: Yes. Deletion: **No mechanism — NEEDS OWNER CONFIRMATION.**
- **NEEDS OWNER CONFIRMATION**: exact doc types collected (Aadhaar/PAN/
  certificates?) — the schema stores a free `doc_type` string; the specific IDs
  determine the sensitive-data declarations and retention duties.

### Location — Precise location
- Collected: **Yes.** Foreground live tracking + **opt-in background** tracking,
  **only during an active booking** (`locationTracking.ts`, backend 409 gate).
  Base coords (`base_lat/lng`) also collected at onboarding.
- Shared: in-platform with the booking's customer (live ETA / tracking).
- Purpose: App functionality (live ETA, dispatch/eligibility).
- Processed ephemerally: live fix is overwritten (no history written today);
  base coords are stored. Required: Required (to receive/serve bookings).
- Encrypted in transit: Yes. Deletion: **No mechanism — NEEDS OWNER CONFIRMATION.**
- Play note: background location triggers **prominent disclosure + Play review**
  (see `permissions-report.md`).

### Location — Approximate location
- Collected: not explicitly requested (app asks for High-accuracy foreground).
  **NEEDS OWNER CONFIRMATION** for coarse-only grant handling.

### Financial info
- Collected by the app: **No** payment capture. Earnings/payout amounts are shown
  from server data; bank/payout details are **not collected in this repo's code**.
  **NEEDS OWNER CONFIRMATION**: is partner payout/bank info collected out of band?

### App activity
- Collected: **Yes** — job accept/decline, availability, support tickets
  (`routers/pandit.py`). Shared: No. Purpose: functionality. Required: Required.
  Encrypted in transit: Yes. Deletion: **No mechanism — NEEDS OWNER CONFIRMATION.**

### App info & performance — Crash logs / Diagnostics
- Collected: **only if Sentry DSN configured** (`observability.ts`),
  `sendDefaultPii:false`. Shared: Sentry (processor). Encrypted in transit: Yes.
- **NEEDS OWNER CONFIRMATION**: production partner build ships a DSN?

### Device or other IDs
- Collected: **Expo push token** (`mp_push_token`). No advertising/analytics ID
  in code. Shared: Expo/FCM push transport. Purpose: new-offer messaging.
  Required: Optional (push is best-effort). Encrypted in transit: Yes. Deletion:
  token removed on sign-out; account deletion **no mechanism — NEEDS OWNER CONFIRMATION.**

## Deletion (Play requirement)
No account/data-deletion endpoint; `/account-deletion`, `/delete-account`,
`/data-deletion` on the site all return **404** (2026-12-09); `/privacy-policy`
(200) does not mention deletion. KYC documents make this more sensitive. **NEEDS
OWNER ACTION** — in-app deletion + web URL required, and a documented process for
erasing uploaded ID documents.

## Items needing owner confirmation
1. Exact KYC doc types (which government IDs) + their retention period.
2. Whether `BookingLocationEvent` location history will be written (it isn't today).
3. Partner payout/bank details — collected anywhere? (not in this repo).
4. Production Sentry DSN present?
5. Account/data deletion mechanism + public URL (currently none).
