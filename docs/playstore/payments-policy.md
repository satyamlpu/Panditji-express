# Google Play Payments policy — Pandit Ji Express (customer app)

## What the app charges for
The customer app collects payment for **in-person physical religious services**:
a Panditji physically travels to the customer's address and performs a puja /
ceremony. This is a real-world service delivered off-app, not digital content or
in-app functionality.

## Policy position (physical services may use a third-party PSP)
Google Play's Payments policy requires Google Play Billing **only** for in-app
purchases of *digital* goods and services consumed within the app. Purchases of
**physical goods and services** (rides, food, physical event tickets, in-person
services) are **explicitly outside** the Play Billing requirement and may — and
in practice must — use a third-party payment method such as Razorpay.

Therefore, using **Razorpay** to charge for a Panditji's in-person puja is
**compliant**: it is a physical, in-person service, so Google Play Billing is not
required and an external PSP is permitted.

- Google Play — Payments policy: <https://support.google.com/googleplay/android-developer/answer/9858738> (seen 2026-12-09). The policy states Play's billing system is required for in-app digital goods/services, and that payments for physical goods/services are not subject to that requirement.

> The specific "physical goods/services are not required to use Google Play
> Billing" carve-out is stated in Google's Payments policy page above; confirm
> the exact current wording against that URL at submission time, as Google
> revises this policy periodically.

## How payments actually work in this codebase (do NOT overstate)
- **Not verified as live / not confirmed in production.** The backend payment
  provider defaults to **`mock`**: `payment_provider: str = "mock"`
  (`backend/app/core/config.py:146`). The real Razorpay adapter is only active
  when `PAYMENT_PROVIDER=razorpay` is set **and** `RAZORPAY_KEY_ID`,
  `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` are provided
  (`config.py:471-483`); otherwise the mock gateway in
  `app/marketplace/routers/payments.py` remains in effect.
- The client Razorpay path is itself feature-gated on a public key id:
  `razorpayEnabled()` returns false without `EXPO_PUBLIC_RAZORPAY_KEY_ID`
  (`customer-app/src/lib/env.ts`); when false the app uses the sandbox
  mock-payment path.
- The app **does not handle card/UPI data**. Checkout runs in a WebView loading
  Razorpay's hosted `checkout.razorpay.com/v1/checkout.js`
  (`customer-app/src/components/RazorpayCheckout.tsx`); `originWhitelist` is
  pinned to Razorpay origins. All instrument entry happens inside Razorpay's
  sheet.
- The client **never** confirms payment. The app sends only `booking_id`
  (`services/payments.ts`); the amount is computed server-side and a payment is
  marked paid only after a **signature-verified webhook**
  (`payment_providers.py` `verify_razorpay_webhook_signature`;
  `routers/razorpay.py` `/webhooks/razorpay`).
- The partner app has no payment capture.

## Compliance notes / actions
1. Because this is a physical service, do **not** integrate Google Play Billing
   for puja bookings — doing so would misclassify the transaction.
2. Keep the app listing/description clear that purchases are for in-person
   services, so Play review classifies it correctly.
3. The integration is **configured but defaults to mock**; before claiming a
   live Razorpay flow, confirm the production env sets
   `PAYMENT_PROVIDER=razorpay` with all three secrets. **NEEDS OWNER
   CONFIRMATION** of the production payment configuration.
4. Ensure Razorpay's data handling is reflected in the Data Safety form and
   privacy policy (see `data-safety-customer.md` → Financial info). Card data is
   collected by Razorpay, not the app.

## Sources
- Google Play Payments policy: <https://support.google.com/googleplay/android-developer/answer/9858738> (seen 2026-12-09).
- Google Play — "Understanding Google Play's Payments policy" / physical vs digital distinction: same policy hub, <https://support.google.com/googleplay/android-developer/answer/9858738> (seen 2026-12-09).
- Razorpay WebView checkout docs (integration approach used): referenced in `customer-app/src/components/RazorpayCheckout.tsx` (checkout.razorpay.com).
