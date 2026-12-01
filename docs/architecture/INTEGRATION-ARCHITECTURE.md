# Integration Architecture — Phase 02

_Baseline `origin/main @ de1035e6959b`. How each new integration plugs into the existing modular monolith. No rebuilds; adapters into existing seams._

## 1. Payments — Razorpay into the existing ledger

**Existing (reuse, do not change):** `routers/payments.py` (webhook + dev `/mock/pay`), `finance.py` (`record_paid` idempotent on `provider_payment_id`, locks order row, posts 4 ledger entries: customer_charge / gateway_fee / platform_commission / partner_payable), `payment_providers.py` (`verify_razorpay_payment_signature`, `verify_razorpay_webhook_signature` — pure, unit-testable, **currently unwired**). Trust boundary: a payment is `paid` only after a server-verified **signed webhook**, never a client success screen.

**Add:**
- `POST /mp/payments/razorpay/order` → server creates a Razorpay order (amount from backend pricing, never client), persists to `mp_payment.provider_order_id`.
- `POST /mp/webhooks/razorpay` → verify with raw request body + `RAZORPAY_WEBHOOK_SECRET`; **idempotency via new `payment_webhook_event` table** (store event id, dedupe); on success call existing `finance.record_paid`.
- Refunds: reuse `finance.create_refund` (full/partial, over-refund capped); add provider refund call.
- Flag: `payment_provider=razorpay` (default `mock`). **Test mode only** until explicit live approval.

```
app → POST /razorpay/order → RZP order ──▶ checkout (UPI/card)
RZP ──signed webhook──▶ verify(raw body, secret) ▶ payment_webhook_event (dedupe) ▶ finance.record_paid ▶ ledger (unchanged)
```

## 2. Maps / Location — Google (new provider)

**Existing:** PostGIS `base_geog` on `mp_pandit` + `ST_DWithin` matching (`geo.py`, `GEO_BACKEND=postgis`); straight-line ETA (`eta.py`); customer/booking coords are plain floats.

**Add:**
- Backend: `GET /mp/geo/geocode` (address→lat/lng via Google Geocoding), `GET /mp/geo/route` (road distance + ETA via Google Routes) — server-side key; cache results. Replace straight-line ETA where a real route is needed (never present straight-line as road distance).
- Mobile: Google Maps SDK (restricted Android/iOS keys) + `expo-location`; address picker/autocomplete (Places); map tracking on `booking/[id]` (replace text ETA) and real GPS pings on `job/[id]` (replace fake Kanpur interpolation).
- Keys: `GOOGLE_MAPS_SERVER_KEY` (backend, IP-restricted), `GOOGLE_MAPS_ANDROID_KEY` / `GOOGLE_MAPS_IOS_KEY` (app-restricted). Set quotas. **Never ship an unrestricted server key in an app.**

## 3. Push — FCM/Expo send (registry exists)

**Existing:** `mp_push_token` registry + `/push-token` routes (`push.py`); `notify.py` writes in-app `mp_notification` rows.

**Add:** a send fan-out at the existing Notification creation points → Expo Push (or direct FCM) to registered tokens; token refresh + invalid-token cleanup; new `notification_delivery_attempt` table (per-channel delivery/retry log). Original licensed alert sound + `expo-haptics` for the partner offer. Push is a **delivery mechanism, not booking correctness** — DB + polling remain authoritative.

## 4. Realtime — Supabase Realtime + polling fallback

Vercel serverless can't hold sockets. Use **Supabase Realtime** (authenticated channels) for booking-offer delivery + live tracking, with **polling fallback** (already how apps work: 3–5s). Persistent DB state is the source of truth; realtime events are delivery only, with dedup + missed-event recovery + reconnection. Durable offer-expiry via the existing `/scheduler/dispatch-due` cron seam (set `SCHEDULER_SECRET`), replacing lazy `tick()`.

## 5. New tables (all RLS-enabled in-migration)

Prod enforces RLS on every table (owner-bypass) + Data-API revoke. New tables **must** `ENABLE ROW LEVEL SECURITY` or they become anon-reachable via PostgREST.

| Table | Purpose | Key cols |
|---|---|---|
| `payment_webhook_event` | webhook idempotency/inbox | provider, event_id (unique), payload, processed_at |
| `booking_location_event` | GPS track for active booking (purpose-limited, TTL) | booking_id, lat, lng, accuracy_m, recorded_at |
| `notification_delivery_attempt` | per-channel delivery/retry | notification_id, channel, status, attempts, last_error |
| `integration_audit_log` | webhook/provider audit distinct from admin audit | provider, action, ref, meta |
| (opt) `payment_order`/`payment_transaction` | split if needed | — currently folded into `mp_payment` |
| (opt) `partner_location_state` | if GPS history beyond latest needed | — currently `live_*` cols on `mp_pandit` |

Authored on `origin/main` (parent `de1035e6959b`), additive/nullable, `IF NOT EXISTS`, PG-only CHECK + partial unique indexes mirrored in models, applied via session pooler :5432 with backup first.

## 6. Feature-flag matrix

`payment_provider` (mock|razorpay) · `geo_backend` (haversine|postgis) · `sms_provider` (none|console|msg91) + `prelaunch_dev_otp` · `storage_backend` (local|supabase) · new `GOOGLE_MAPS_*`, `FCM_*`, `REALTIME_*`, `SCHEDULER_SECRET`, `REDIS_URL`/Upstash, `SENTRY_DSN`. **Missing credential ⇒ integration disabled safely**, unrelated features keep working.
