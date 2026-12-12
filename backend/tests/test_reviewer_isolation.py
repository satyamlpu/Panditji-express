"""Google-Play reviewer isolation (is_reviewer flag).

A reviewer demo account must be sealed off from the real marketplace:
  * dispatch matches reviewer customers only to reviewer pandits, and real
    customers only to real pandits (both directions);
  * reviewer pandits never appear in the public discovery browse;
  * a reviewer booking never creates a real Razorpay order;
  * a reviewer booking never posts a ledger entry / partner payable.
These tests pin each boundary so a refactor can't silently reopen it.
"""

from __future__ import annotations

import uuid

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import select

from app.core.errors import APIError
from app.marketplace import finance, payment_razorpay
from app.marketplace.constants import (
    Availability,
    BookingMode,
    BookingStatus,
    LedgerType,
    PanditStatus,
    PaymentStatus,
)
from app.marketplace.dispatch import _rank_candidates, manual_reassign
from app.marketplace.models import (
    Booking,
    Customer,
    LedgerEntry,
    Pandit,
    PanditCapability,
    Payment,
)
from app.models.service import Service
from tests.conftest import TestSession
from tests.test_marketplace import LAT, LNG, _make_pandit


@pytest_asyncio.fixture
async def service_id() -> str:
    async with TestSession() as s:
        svc = (
            await s.execute(select(Service).where(Service.slug == "published-puja"))
        ).scalar_one()
        return str(svc.id)


async def _make_reviewer_pandit(phone: str, service_id: str) -> str:
    async with TestSession() as s:
        p = Pandit(
            phone=phone, name=f"ZZ-Reviewer {phone[-3:]}", base_lat=LAT, base_lng=LNG,
            service_radius_km=25.0, status=PanditStatus.APPROVED,
            availability=Availability.ONLINE, is_reviewer=True,
        )
        from datetime import UTC, datetime

        p.last_heartbeat = datetime.now(UTC)
        s.add(p)
        await s.flush()
        s.add(PanditCapability(pandit_id=p.id, service_id=uuid.UUID(service_id)))
        await s.commit()
        return str(p.id)


async def _make_booking(service_id: str, *, reviewer: bool) -> tuple[str, str]:
    """Create a customer (reviewer or real) + an immediate booking. Returns ids."""
    async with TestSession() as s:
        svc = (
            await s.execute(select(Service).where(Service.id == uuid.UUID(service_id)))
        ).scalar_one()
        cust = Customer(
            phone=f"+9190000{uuid.uuid4().hex[:5]}",
            name="ZZ-Reviewer" if reviewer else "Real Cust",
            is_reviewer=reviewer,
        )
        s.add(cust)
        await s.flush()
        b = Booking(
            code=f"BK{uuid.uuid4().hex[:8]}",
            customer_id=cust.id,
            service_id=svc.id,
            mode=BookingMode.IMMEDIATE,
            status=BookingStatus.REQUESTED,
            address_line="Test addr",
            dest_lat=LAT,
            dest_lng=LNG,
            service_title_snapshot=svc.title,
            price_paise=svc.price_paise,
        )
        s.add(b)
        await s.commit()
        return str(cust.id), str(b.id)


async def _candidates(booking_id: str) -> list[str]:
    async with TestSession() as s:
        booking = (
            await s.execute(select(Booking).where(Booking.id == uuid.UUID(booking_id)))
        ).scalar_one()
        ranked = await _rank_candidates(s, booking, set())
        return [str(p.id) for p, _ in ranked]


async def test_reviewer_customer_matches_only_reviewer_pandit(service_id):
    real = await _make_pandit("+910000007001", LAT, LNG, service_id)
    rev = await _make_reviewer_pandit("+910000007002", service_id)
    _, bid = await _make_booking(service_id, reviewer=True)

    cands = await _candidates(bid)
    assert rev in cands
    assert real not in cands


async def test_real_customer_never_matches_reviewer_pandit(service_id):
    real = await _make_pandit("+910000007011", LAT, LNG, service_id)
    rev = await _make_reviewer_pandit("+910000007012", service_id)
    _, bid = await _make_booking(service_id, reviewer=False)

    cands = await _candidates(bid)
    assert real in cands
    assert rev not in cands


async def test_real_booking_with_only_reviewer_pandit_online_finds_nobody(service_id):
    await _make_reviewer_pandit("+910000007021", service_id)
    _, bid = await _make_booking(service_id, reviewer=False)
    assert await _candidates(bid) == []


async def test_discovery_hides_reviewer_pandit(client: AsyncClient, service_id):
    await _make_pandit("+910000007031", LAT, LNG, service_id)
    await _make_reviewer_pandit("+910000007032", service_id)
    svc_slug = "published-puja"
    r = await client.get(
        "/api/v1/mp/discovery/pandits",
        params={"service_slug": svc_slug, "lat": LAT, "lng": LNG},
    )
    assert r.status_code == 200, r.text
    names = [row["name"] for row in r.json()]
    assert not any(n.startswith("ZZ-Reviewer") for n in names)
    assert len(names) == 1  # only the real pandit


async def test_reviewer_booking_skips_real_razorpay_order(service_id, monkeypatch):
    from app.core import config

    # Razorpay "enabled" — a real booking here would hit the network; a reviewer
    # booking must NOT, and instead gets a simulated order id.
    monkeypatch.setattr(config.settings, "payment_provider", "razorpay", raising=False)
    monkeypatch.setattr(config.settings, "razorpay_key_id", "rzp_test_x", raising=False)
    monkeypatch.setattr(config.settings, "razorpay_key_secret", "secret_x", raising=False)

    _, bid = await _make_booking(service_id, reviewer=True)
    async with TestSession() as s:
        booking = (
            await s.execute(select(Booking).where(Booking.id == uuid.UUID(bid)))
        ).scalar_one()
        payment = await payment_razorpay.create_order(s, booking)
        await s.commit()
        assert payment.provider_order_id.startswith("order_review_")


async def test_reviewer_payment_posts_no_ledger(service_id):
    _, bid = await _make_booking(service_id, reviewer=True)
    async with TestSession() as s:
        p = Payment(
            booking_id=uuid.UUID(bid),
            amount_paise=50000,
            status=PaymentStatus.CREATED,
            provider_order_id="order_review_abc123",
        )
        s.add(p)
        await s.commit()
    async with TestSession() as s:
        await finance.record_paid(s, "order_review_abc123", "pay_review_1")
        await s.commit()
    async with TestSession() as s:
        n = (
            await s.execute(
                select(LedgerEntry).where(LedgerEntry.booking_id == uuid.UUID(bid))
            )
        ).scalars().all()
        assert n == []  # reviewer booking posts NO ledger entry / payable


async def test_real_payment_posts_full_ledger(service_id):
    """Control: a real booking still posts the four ledger rows."""
    _, bid = await _make_booking(service_id, reviewer=False)
    async with TestSession() as s:
        p = Payment(
            booking_id=uuid.UUID(bid),
            amount_paise=50000,
            status=PaymentStatus.CREATED,
            provider_order_id="order_real_abc123",
        )
        s.add(p)
        await s.commit()
    async with TestSession() as s:
        await finance.record_paid(s, "order_real_abc123", "pay_real_1")
        await s.commit()
    async with TestSession() as s:
        n = (
            await s.execute(
                select(LedgerEntry).where(LedgerEntry.booking_id == uuid.UUID(bid))
            )
        ).scalars().all()
        assert len(n) == 4


async def _pay_booking(bid: str, order_id: str, pay_id: str) -> None:
    async with TestSession() as s:
        s.add(
            Payment(
                booking_id=uuid.UUID(bid),
                amount_paise=50000,
                status=PaymentStatus.CREATED,
                provider_order_id=order_id,
            )
        )
        await s.commit()
    async with TestSession() as s:
        await finance.record_paid(s, order_id, pay_id)
        await s.commit()


async def test_reviewer_refund_posts_no_ledger(service_id):
    """A refund on a reviewer booking must not post a REFUND ledger entry, so it
    can never skew refunds_paise / net_commission in a finance report."""
    _, bid = await _make_booking(service_id, reviewer=True)
    await _pay_booking(bid, "order_review_ref1", "pay_review_ref1")
    async with TestSession() as s:
        payment = (
            await s.execute(select(Payment).where(Payment.booking_id == uuid.UUID(bid)))
        ).scalar_one()
        await finance.create_refund(
            s, payment, amount_paise=None, reason="test", actor="admin@test"
        )
        await s.commit()
    async with TestSession() as s:
        rows = (
            await s.execute(
                select(LedgerEntry).where(LedgerEntry.booking_id == uuid.UUID(bid))
            )
        ).scalars().all()
        assert rows == []  # paid posted none; refund posts none either
        # The finance report stays clean of all reviewer activity.
        rep = await finance.report(s, None, None)
        assert rep["refunds_paise"] == 0


async def test_real_refund_posts_ledger(service_id):
    """Control: a refund on a real booking still posts a REFUND ledger entry."""
    _, bid = await _make_booking(service_id, reviewer=False)
    await _pay_booking(bid, "order_real_ref1", "pay_real_ref1")
    async with TestSession() as s:
        payment = (
            await s.execute(select(Payment).where(Payment.booking_id == uuid.UUID(bid)))
        ).scalar_one()
        await finance.create_refund(
            s, payment, amount_paise=None, reason="test", actor="admin@test"
        )
        await s.commit()
    async with TestSession() as s:
        refunds = (
            await s.execute(
                select(LedgerEntry).where(
                    LedgerEntry.booking_id == uuid.UUID(bid),
                    LedgerEntry.entry_type == LedgerType.REFUND,
                )
            )
        ).scalars().all()
        assert len(refunds) == 1


async def _reassign(bid: str, pandit_id: str) -> None:
    async with TestSession() as s:
        booking = (
            await s.execute(select(Booking).where(Booking.id == uuid.UUID(bid)))
        ).scalar_one()
        pandit = (
            await s.execute(select(Pandit).where(Pandit.id == uuid.UUID(pandit_id)))
        ).scalar_one()
        await manual_reassign(s, booking, pandit, actor="ops@test", reason="test")
        await s.commit()


async def test_manual_reassign_cannot_cross_into_real_partner(service_id):
    """Ops cannot hand a reviewer booking to a live (real) partner."""
    real = await _make_pandit("+910000007041", LAT, LNG, service_id)
    _, bid = await _make_booking(service_id, reviewer=True)
    with pytest.raises(APIError):
        await _reassign(bid, real)


async def test_manual_reassign_cannot_pull_real_booking_into_sandbox(service_id):
    """Ops cannot pull a real booking into the reviewer sandbox."""
    rev = await _make_reviewer_pandit("+910000007051", service_id)
    _, bid = await _make_booking(service_id, reviewer=False)
    with pytest.raises(APIError):
        await _reassign(bid, rev)


async def test_manual_reassign_reviewer_to_reviewer_ok(service_id):
    """Control: a same-side reassign (reviewer→reviewer) still works."""
    rev = await _make_reviewer_pandit("+910000007061", service_id)
    _, bid = await _make_booking(service_id, reviewer=True)
    await _reassign(bid, rev)
    async with TestSession() as s:
        booking = (
            await s.execute(select(Booking).where(Booking.id == uuid.UUID(bid)))
        ).scalar_one()
        assert str(booking.assigned_pandit_id) == rev
