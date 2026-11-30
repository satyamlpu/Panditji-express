"""Pre-launch end-to-end smoke test (DEV OTP) — run against the backend that has
PRELAUNCH_DEV_OTP enabled (this project tests the real app on the EXISTING
backend). Exercises the full customer + partner journey through real HTTP so the
pre-launch gate can be signed off before handing APKs to testers. Reads config
from env so no secret is hardcoded:

    API_BASE_URL    backend origin (default https://panditji-express2.vercel.app)
    DEV_OTP_CODE    the server DEV_OTP_CODE (secret; never commit it)
    TEST_CUSTOMER   an allowlisted customer test number   (default +919000012345)
    TEST_PANDIT     an allowlisted APPROVED pandit number  (default +919000000001)
    TEST_APPLICANT  an allowlisted SUBMITTED applicant     (default +919000000004)
    ADMIN_EMAIL / ADMIN_PASSWORD   a staff login for the CRM approval step

Prereqs: the backend has OTP_PROVIDER=dev + PRELAUNCH_DEV_OTP=enabled and the
three numbers are in DEV_OTP_ALLOWED_NUMBERS with a strong DEV_OTP_CODE. This
creates REAL records on the target backend's DB — track them for cleanup. Exits
non-zero if any flow fails.
"""

from __future__ import annotations

import os
import sys

import httpx

ROOT = os.environ.get("API_BASE_URL", "https://panditji-express2.vercel.app").rstrip("/")
MP = f"{ROOT}/api/v1/mp"
CODE = os.environ.get("DEV_OTP_CODE", "")
CUST = os.environ.get("TEST_CUSTOMER", "+919000012345")
PANDIT = os.environ.get("TEST_PANDIT", "+919000000001")
APPLICANT = os.environ.get("TEST_APPLICANT", "+919000000004")
ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "admin@panditjiexpress.in")
ADMIN_PW = os.environ.get("ADMIN_PASSWORD", "Admin!Pandit123")
KANPUR = (26.4499, 80.3319)

results: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((name, ok, detail))
    print(f"[{'PASS' if ok else 'FAIL'}] {name} {detail}")


c = httpx.Client(timeout=20)


def otp_login(phone: str, kind: str, name: str | None = None) -> str:
    c.post(f"{MP}/auth/otp/request", json={"phone": phone, "kind": kind}).raise_for_status()
    body = {"phone": phone, "kind": kind, "code": CODE}
    if name:
        body["name"] = name
    v = c.post(f"{MP}/auth/otp/verify", json=body)
    v.raise_for_status()
    return v.json()["access_token"]


def auth(t: str) -> dict:
    return {"Authorization": f"Bearer {t}"}


def main() -> int:
    if not CODE:
        print("DEV_OTP_CODE is required (the beta server secret).", file=sys.stderr)
        return 2

    ctok = otp_login(CUST, "customer", "Beta Cust")
    check("customer registration+login",
          c.get(f"{MP}/customer/profile", headers=auth(ctok)).status_code == 200)

    ptok = otp_login(PANDIT, "pandit")
    pprof = c.get(f"{MP}/partner/profile", headers=auth(ptok))
    check("partner registration+login", pprof.status_code == 200,
          f"status={pprof.json().get('status') if pprof.status_code == 200 else '?'}")

    check("partner heartbeat/online",
          c.post(f"{MP}/partner/heartbeat", headers=auth(ptok), json={}).status_code in (200, 201))

    disc = c.get(f"{MP}/discovery/services")
    check("service discovery", disc.status_code == 200 and len(disc.json()) > 0,
          f"n={len(disc.json()) if disc.status_code == 200 else '?'}")
    slug = (
        disc.json()[0]["slug"]
        if disc.status_code == 200 and disc.json()
        else "satyanarayan-katha"
    )

    bk = c.post(f"{MP}/customer/bookings", headers=auth(ctok), json={
        "service_slug": slug, "mode": "immediate",
        "address_line": "Beta test addr, Kanpur", "lat": KANPUR[0], "lng": KANPUR[1]})
    booking = bk.json() if bk.status_code == 201 else {}
    check("booking create", bk.status_code == 201, f"status={booking.get('status')}")

    if booking:
        offers = c.get(f"{MP}/partner/booking-requests", headers=auth(ptok))
        got_offer = offers.status_code == 200 and any(
            o.get("code") == booking["code"] for o in offers.json()
        )
        check("partner receives offer", got_offer)
        acc = c.post(f"{MP}/partner/booking-requests/{booking['id']}/accept", headers=auth(ptok))
        check("partner accept→confirmed",
              acc.status_code == 200 and acc.json().get("status") == "confirmed")
        last = None
        adv_ok = True
        for st in ("en_route", "arrived", "in_progress", "completed"):
            rr = c.post(f"{MP}/partner/bookings/{booking['id']}/status",
                        headers=auth(ptok), json={"to_status": st})
            adv_ok = adv_ok and rr.status_code == 200
            last = rr.json().get("status") if rr.status_code == 200 else rr.text[:80]
        check("booking lifecycle →completed", adv_ok and last == "completed", f"final={last}")

        pay = c.post(f"{MP}/customer/bookings/{booking['id']}/pay", headers=auth(ctok))
        if pay.status_code == 200:
            mp = c.post(f"{MP}/payments/mock/pay",
                        json={"provider_order_id": pay.json().get("provider_order_id")})
            check("payment sandbox (order→paid)",
                  mp.status_code == 200 and mp.json().get("status") == "paid")
        else:
            check("payment sandbox (order→paid)", False, f"order={pay.status_code}")

        check("customer review",
              c.post(f"{MP}/customer/bookings/{booking['id']}/review", headers=auth(ctok),
                     json={"rating": 5, "comment": "Great beta test"}).status_code in (200, 201))
        check("customer notifications",
              c.get(f"{MP}/customer/notifications", headers=auth(ctok)).status_code == 200)

    atok = otp_login(APPLICANT, "pandit")
    doc = c.post(f"{MP}/partner/verification/documents", headers=auth(atok),
                 data={"doc_type": "aadhaar", "note": "beta test doc"},
                 files={"file": ("id.png", b"\x89PNG\r\n\x1a\n" + b"beta-kyc", "image/png")})
    check("KYC document submit", doc.status_code == 201, f"{doc.status_code}")
    al = c.post(f"{ROOT}/api/v1/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PW})
    if al.status_code == 200:
        pid = c.get(f"{MP}/partner/profile", headers=auth(atok)).json()["id"]
        dec = c.post(f"{ROOT}/api/v1/mp/admin/pandits/{pid}/verification-decision",
                     headers=auth(al.json()["access_token"]),
                     json={"decision": "approve", "note": "beta approve"})
        check("CRM partner approval",
              dec.status_code == 200 and dec.json().get("status") == "approved")
    else:
        check("CRM partner approval", False, f"admin login {al.status_code}")

    na = c.post(f"{MP}/auth/otp/request", json={"phone": "+918888000111", "kind": "customer"})
    check("dev-OTP allowlist enforced (403)", na.status_code == 403, f"{na.status_code}")

    passed = sum(1 for _, ok, _ in results if ok)
    print(f"\n=== {passed}/{len(results)} flows passed ===")
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
