# Google Play Data Safety — Customer app (`com.panditjiexpress.customer`)

App: **Pandit Ji Express** (customer) — Expo / React Native.
Scope: the Data Safety form answers below are grounded in the app and backend
code as of 2026-12-09. File citations are relative to the repo root
(`customer-app/…`, `backend/…`). Anything not determinable from code is marked
**NEEDS OWNER CONFIRMATION**.

## Ground-truth summary (code evidence)

- **Auth** — phone number + OTP. `customer-app/src/services/auth.ts` posts
  `{ phone, kind: "customer", code }` to the backend. The phone number is
  **stored** server-side: `backend/app/marketplace/models.py:48` —
  `Customer.phone` is a unique, indexed, non-null column. Name/language are
  optional (`Customer.name`, `Customer.language`, nullable).
- **Transit encryption** — production traffic is HTTPS. `customer-app/src/lib/api.ts:11-12`
  reads `EXPO_PUBLIC_API_BASE` (documented `https://panditji-express2.vercel.app`);
  the `http://localhost:8099` / `http://10.0.2.2:8099` default is dev-only.
- **Location** — **foreground only.** `customer-app/src/lib/location.ts` calls
  `Location.requestForegroundPermissionsAsync()` + `getCurrentPositionAsync()`.
  No `watchPositionAsync`, no `startLocationUpdatesAsync`, no background flags.
  `app.config.js` sets only `locationWhenInUsePermission`. Used to find nearby
  Panditjis and to set/confirm the puja address. Precise lat/lng is sent to the
  backend only as part of a saved address or booking (`AddressCreate.lat/lng`,
  `schemas.py:76-77`).
- **Addresses** — precise coordinates + free-text address are **stored**:
  `backend/app/marketplace/models.py` `CustomerAddress` (line/landmark/
  instructions/lat/lng).
- **Push token** — Expo push token collected and sent to backend.
  `customer-app/src/lib/notifications.tsx` → `pushService.register(token, platform)`
  (`services/push.ts`) → stored in `mp_push_token` (`models.py:478`). Deleted on
  sign-out via `DELETE /push-token` (`routers/customer.py:527`). No-op without
  FCM creds / EAS projectId.
- **Payments (Razorpay)** — the app does **not** handle or collect card/UPI
  credentials. `customer-app/src/components/RazorpayCheckout.tsx` loads Razorpay's
  hosted `checkout.razorpay.com/v1/checkout.js` inside a WebView; all payment
  instrument entry happens in Razorpay's sheet. The app sends only `booking_id`
  to create the order (`services/payments.ts`); the amount is server-derived and
  payment truth comes from a signature-verified webhook. Backend
  `payment_provider` defaults to **`mock`** (`backend/app/core/config.py:146`),
  so the live Razorpay path is not active unless switched.
- **Crash/diagnostics** — Sentry (`@sentry/react-native`, app.json plugin).
  `customer-app/src/lib/observability.ts`: init **only** if
  `EXPO_PUBLIC_SENTRY_DSN` set; `sendDefaultPii: false`, `tracesSampleRate: 0`
  (error capture only).
- **Local secure storage** — auth tokens held in Keychain/Keystore via
  `expo-secure-store` (`customer-app/src/lib/storage.ts`); not transmitted as data.
- **Account/data deletion** — **no endpoint exists.** The only customer `DELETE`
  route is `/push-token`. No `delete-account` / data-erasure route in
  `backend/app`. See "Deletion" below.

## Data Safety worksheet

### Personal info — Name
- Collected: **Yes** (optional). Shared: **No** (code shows no third-party send).
- Purpose: Account management, booking fulfilment (name prefilled to Razorpay at
  checkout, `RazorpayCheckout.tsx` `prefill.name`).
- Processed ephemerally: No (stored, `Customer.name`). Required: Optional.
- Encrypted in transit: Yes. User can request deletion: **No mechanism — NEEDS OWNER CONFIRMATION.**

### Personal info — Phone number
- Collected: **Yes** (required for auth). Shared: **No** in code. **NEEDS OWNER
  CONFIRMATION** whether the OTP SMS provider (MSG91, `payment`/`otp` config)
  counts as "shared" vs a service provider — Google treats transmission to an
  SMS vendor as a processing disclosure, not necessarily "sharing", but confirm.
- Purpose: Account management (OTP sign-in); also passed to Razorpay checkout as
  `prefill.contact`.
- Processed ephemerally: No (stored unique). Required: **Required.**
- Encrypted in transit: Yes. User can request deletion: **No mechanism — NEEDS OWNER CONFIRMATION.**

### Personal info — Address
- Collected: **Yes** (saved puja addresses: line, landmark, instructions).
  Shared with the assigned Pandit for fulfilment (served to the partner app via
  booking detail, `schemas.py` `address_line/landmark/dest_lat/lng`). This is an
  in-platform disclosure to the service provider, not a third party.
- Purpose: App functionality (service delivery). Required: Optional (needed to book).
- Encrypted in transit: Yes. Deletion: **No mechanism — NEEDS OWNER CONFIRMATION.**

### Location — Precise location
- Collected: **Yes**, foreground only, with a one-time fix at discovery/address
  time (`location.ts`). Precise lat/lng persisted when attached to a saved
  address or booking.
- Shared: in-platform with the assigned Pandit (booking destination coords).
- Purpose: App functionality (find nearby Panditjis, routing/ETA).
- Processed ephemerally: the live discovery fix is transient, but coordinates
  saved to an address/booking are **stored**. Required: Optional.
- Encrypted in transit: Yes. Deletion: **No mechanism — NEEDS OWNER CONFIRMATION.**

### Location — Approximate location
- Collected: **No** separate coarse collection in code (the app requests
  foreground precise; Android may still grant coarse). **NEEDS OWNER
  CONFIRMATION** of how to declare when the user grants "approximate" only.

### Financial info — Payment info
- Collected by the app: **No.** Card/UPI details are entered only in Razorpay's
  hosted checkout WebView (`RazorpayCheckout.tsx`); the app never reads them.
- Declare in Data Safety: Google's guidance is that data collected solely by a
  payment processor's own flow and not accessible to the developer need not be
  declared by the app. **NEEDS OWNER CONFIRMATION** with legal; see
  `payments-policy.md`.
- Order/booking amount: stored server-side (ledger, `models.py`). Encrypted in
  transit: Yes.

### App activity (bookings, enquiries, in-app actions)
- Collected: **Yes** — bookings, enquiries, support tickets persisted server-side
  (`backend/app/marketplace/models.py`, `routers/customer.py`). Shared: No.
- Purpose: App functionality, customer support. Required: Optional.
- Encrypted in transit: Yes. Deletion: **No mechanism — NEEDS OWNER CONFIRMATION.**

### App info & performance — Crash logs / Diagnostics
- Collected: **Only if Sentry DSN configured** (`observability.ts`). When on:
  crash/error events with `sendDefaultPii: false` and no tracing.
- Shared with third party: **Yes, Sentry** (processor) — only when DSN is set.
- Purpose: App stability / diagnostics. Processed ephemerally: No. Required:
  N/A (not user-facing). Encrypted in transit: Yes (Sentry TLS).
- **NEEDS OWNER CONFIRMATION**: whether the production customer build ships a
  Sentry DSN. If yes, declare Crash logs + Diagnostics.

### Device or other IDs
- Collected: **Expo push token** (device-scoped push identifier),
  `mp_push_token`. Analytics/advertising IDs: **none found in code.**
- Shared: delivered via Expo/FCM push transport. Purpose: messaging (booking
  updates). Required: Optional. Encrypted in transit: Yes. Deletion: token
  removed on sign-out (`DELETE /push-token`); full-account deletion **has no
  mechanism — NEEDS OWNER CONFIRMATION.**

## Deletion (Play "Account deletion" requirement)
No account- or data-deletion endpoint exists in the backend (only
`DELETE /push-token`). The public site returns **404** for `/account-deletion`,
`/delete-account`, and `/data-deletion` (checked 2026-12-09). The
`/privacy-policy` page (HTTP 200) does **not** mention data or account deletion.
Google Play requires apps with accounts to offer in-app account deletion **and**
a web deletion URL. **This is a compliance gap — NEEDS OWNER ACTION.**

## Items needing owner confirmation
1. Production Sentry DSN present in the customer build? (drives Crash/Diagnostics declaration)
2. MSG91 SMS vendor + Razorpay disclosure classification (processor vs "shared").
3. Whether any analytics SDK is added outside this repo.
4. Account/data deletion mechanism + public URL (currently none).
5. Data retention periods (not expressed in code).
