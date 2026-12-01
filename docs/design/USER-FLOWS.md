# User Flows — Phase 02

_Target flows. Backend state machine is authoritative and must not change; UI simplifies the path._

## 1. Customer: discover → book → pay → track → review
```
Login (phone→OTP) → Home/discovery → Service detail → Date/time → Location (map picker)
→ Auto-match or choose eligible pandit → Review + PriceBreakdown → Pay (Razorpay test)
→ Backend verifies signed webhook → Booking confirmed + dispatched
→ Partner assigned → live map tracking + road ETA → arrived → in progress → completed
→ Receipt → Review (1–5)
```
Reduce repeated inputs (saved addresses, defaults). No fake "15 min" copy — real ETA or honest range.

## 2. Partner: online → offer → accept → serve → earn
```
Login → (if new) Onboard → KYC upload → [Admin approves] → Go online
→ Incoming OfferCard (sound+haptics, server-authoritative countdown) → Accept/Decline
→ Navigate to customer (real GPS, map) → Arrived → Start → Complete
→ Earnings recorded (ledger) → commission split → (review visible)
```
Preserve state machine; invalid transitions → 409. Countdown from server `expires_at`, not client clock.

## 3. Payment (Track D)
```
order (server amount) → Razorpay checkout (UPI/card) → webhook (verify raw-body sig)
→ dedupe (payment_webhook_event) → finance.record_paid → ledger
Failure/pending → clear state + retry; refund (full/partial) → ledger REFUND row
```

## 4. Dispatch + realtime (Track F)
```
Booking → rank eligible (approved+online+fresh+capable+in-radius, preferred first)
→ offer (60s TTL) → accept (row lock + unique index) OR expire → next rank → else no_partner_available
Realtime: Supabase channel delivers offer/status; polling fallback; DB authoritative; scheduler expires offers durably
```

## 5. Auth (prelaunch + commercial)
```
Prelaunch: DEV-OTP — allowlisted numbers only, server-side, single-use, time-limited, rate-limited, no staff, fail-closed
Commercial: MSG91 real SMS; DEV-OTP disabled; temp secrets removed; test sessions revoked
```

## 6. Theme
```
First run → Light. Settings → ThemeSelector (Light/Dark/System) → persisted → applies instantly (no restart)
```

## 7. Error/empty/offline (every screen)
```
Loading → Skeleton; Empty → EmptyState; Error → ErrorState + Retry; Offline → banner + cached;
Expired session → re-auth; Duplicate submit → disabled; Payment pending → poll + status
```
