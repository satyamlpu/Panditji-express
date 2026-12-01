"""Phase 02: Razorpay webhook — signature verify, idempotency, duplicate no-op.

These exercise the real-provider seam without touching the network: order
creation (which calls Razorpay) is not exercised here; instead a payment order
is created through the existing provider-agnostic path and the webhook is driven
directly with a correctly-signed raw body.
"""

from __future__ import annotations

import hashlib
import hmac
import json

import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import func, select

from app.core import config
from app.marketplace.models import LedgerEntry, PaymentWebhookEvent
from app.models.service import Service
from tests.conftest import TestSession
from tests.test_marketplace import LAT, LNG, _auth, _book, _make_pandit, _token

WEBHOOK_SECRET = "whsec_test_123"


@pytest_asyncio.fixture
async def service_id() -> str:
    async with TestSession() as s:
        svc = (
            await s.execute(select(Service).where(Service.slug == "published-puja"))
        ).scalar_one()
        return str(svc.id)


@pytest_asyncio.fixture(autouse=True)
def _enable_razorpay(monkeypatch):
    monkeypatch.setattr(config.settings, "payment_provider", "razorpay", raising=False)
    monkeypatch.setattr(
        config.settings, "razorpay_webhook_secret", WEBHOOK_SECRET, raising=False
    )


async def _paid_order(client: AsyncClient, service_id, phone="+910000009001"):
    """A completed booking with an open payment order. Returns the order dict."""
    await _make_pandit(phone, LAT, LNG, service_id)
    ctok = await _token(client, "+919999977000", "customer")
    booking = await _book(client, ctok)
    ptok = await _token(client, phone, "pandit")
    await client.post(
        f"/api/v1/mp/partner/booking-requests/{booking['id']}/accept",
        headers=_auth(ptok),
    )
    for to in ("en_route", "arrived", "in_progress", "completed"):
        await client.post(
            f"/api/v1/mp/partner/bookings/{booking['id']}/status",
            headers=_auth(ptok),
            json={"to_status": to},
        )
    res = await client.post(
        f"/api/v1/mp/customer/bookings/{booking['id']}/pay", headers=_auth(ctok)
    )
    assert res.status_code == 200, res.text
    return res.json()


def _signed(order_id, payment_id="pay_rzp_1", event="payment.captured"):
    body = json.dumps(
        {
            "event": event,
            "payload": {"payment": {"entity": {"id": payment_id, "order_id": order_id}}},
        }
    ).encode()
    sig = hmac.new(WEBHOOK_SECRET.encode(), body, hashlib.sha256).hexdigest()
    return body, sig


async def _post(client, body, sig, event_id="evt_1"):
    return await client.post(
        "/api/v1/mp/webhooks/razorpay",
        content=body,
        headers={
            "x-razorpay-signature": sig,
            "x-razorpay-event-id": event_id,
            "content-type": "application/json",
        },
    )


async def test_webhook_rejects_bad_signature(client: AsyncClient, service_id):
    order = await _paid_order(client, service_id)
    body, _ = _signed(order["provider_order_id"])
    bad = await _post(client, body, "deadbeef")
    assert bad.status_code == 401


async def test_webhook_records_payment_and_is_idempotent(client: AsyncClient, service_id):
    order = await _paid_order(client, service_id)
    body, sig = _signed(order["provider_order_id"])

    ok = await _post(client, body, sig, event_id="evt_1")
    assert ok.status_code == 200, ok.text
    assert ok.json()["status"] == "paid"
    assert ok.json()["deduped"] is False

    # Duplicate delivery of the SAME event id → deduped no-op.
    dup = await _post(client, body, sig, event_id="evt_1")
    assert dup.status_code == 200
    assert dup.json()["deduped"] is True

    # A different event id for the same payment → record_paid's own idempotency
    # (unique provider_payment_id) prevents a second ledger posting.
    again = await _post(client, body, sig, event_id="evt_2")
    assert again.status_code == 200

    async with TestSession() as s:
        charges = (
            await s.execute(
                select(func.count())
                .select_from(LedgerEntry)
                .where(LedgerEntry.entry_type == "customer_charge")
            )
        ).scalar_one()
        events = (
            await s.execute(select(func.count()).select_from(PaymentWebhookEvent))
        ).scalar_one()
    assert charges == 1  # ledger posted exactly once
    assert events == 2  # evt_1 + evt_2 both persisted; evt_1 dup not re-inserted


async def test_webhook_disabled_without_secret(client: AsyncClient, service_id, monkeypatch):
    order = await _paid_order(client, service_id)
    monkeypatch.setattr(config.settings, "razorpay_webhook_secret", "", raising=False)
    body, sig = _signed(order["provider_order_id"])
    res = await _post(client, body, sig)
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "provider_disabled"


async def test_order_endpoint_disabled_without_keys(client: AsyncClient, service_id):
    # payment_provider=razorpay but no API keys → clear feature-disabled error,
    # never a crash.
    ctok = await _token(client, "+919999977111", "customer")
    booking = await _book(client, ctok)
    res = await client.post(
        "/api/v1/mp/payments/razorpay/order",
        headers=_auth(ctok),
        json={"booking_id": booking["id"]},
    )
    # Booking isn't payable yet AND keys are unset; either way it must not 500.
    assert res.status_code in (409, 503)
    assert res.status_code != 500
