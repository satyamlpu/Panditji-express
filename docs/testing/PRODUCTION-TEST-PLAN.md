# Production Test Plan — Phase 02

_Test the REAL apps on existing production infra. DEV-OTP (allowlist) for auth only; **payments test-mode only**; track all test records for cleanup. Do not mark physical-device testing done based on API tests or successful builds alone._

## Test levels (keep distinct)
Unit (backend pytest on real PG/PostGIS) · Integration (webhook/dispatch/finance/geo) · API E2E · Emulator · **Physical-device** · External-provider verification.

## 1. Main customer→partner workflow (physical devices)
1. Customer installs APK → login (allowlisted number + DEV-OTP) → profile.
2. Partner installs APK → login → register → KYC upload.
3. Admin verifies + approves partner (CRM).
4. Partner sets availability → online.
5. Customer: select service → real location (map) → date/time → backend computes amount.
6. Customer: Razorpay **sandbox** payment → backend verifies signed webhook.
7. Booking created + dispatched → partner gets **push + sound + vibration** → accepts (server countdown).
8. Customer sees assigned partner + **live map tracking + road ETA**.
9. Partner: navigate → arrived → start → complete.
10. Earnings + commission recorded (ledger) → customer receipt → review.
11. Admin verifies full workflow; **verify every record in Supabase** (customer, otp, booking, dispatch_attempt, payment, ledger entries, review, notification + delivery_attempt).

## 2. Failure scenarios
Invalid OTP · unauthorized number (expect 403 `otp_not_allowed`) · expired OTP · expired session · payment fail · payment pending · **duplicate webhook** (idempotent) · refund (full + partial) · booking cancel · **simultaneous partner accept** (one wins, 409) · partner decline · offer timeout · reassignment · internet drop · GPS denied/unavailable · stale location · notification denied · app background/terminated · provider timeout · unauthorized API access (RBAC 403).

## 3. Theme & visual (every screen)
Light / Dark / System · text contrast (AA) · layout consistency · no clipped/overlapping content · safe areas · keyboard behavior · **Hindi + English** rendering · navigation · loading/error states · theme persistence. Capture before/after screenshots; maintain a screen-by-screen QA checklist.

## 4. Record tracking & cleanup
Tag all test bookings/customers/pandits; keep an ID list; clean up before commercial launch. Payments stay sandbox; no real payouts.

## 5. CI gates (every PR)
backend unit + PG/PostGIS integration · frontend lint/typecheck/build · mobile typecheck · migration verify (`alembic upgrade head`) · security review. **Do not merge failing PRs.** Branch protection on `main` requires green.

## 6. Pre-production checklist
prod DB compat · secure backup + restore-test · migration safety (drift-safe, RLS on new tables) · env + provider config · feature flags · rollback readiness · existing prod health.
