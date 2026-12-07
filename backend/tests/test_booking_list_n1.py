"""Booking-list serialization issues ONE batched pandit query, not N.

Regression cover for the N+1 in `serialize.booking_out`: it fetched the
assigned-pandit brief with a per-row SELECT, so a list of N bookings made N
extra round trips to the (far-away) database. `bookings_out` batch-loads all
briefs in a single query. This test counts the Pandit SELECTs issued while
serializing a multi-booking list and asserts it is exactly one.
"""

from __future__ import annotations

import uuid

from sqlalchemy import select

from app.marketplace.constants import Availability, BookingStatus, PanditStatus
from app.marketplace.models import Booking, Customer, Pandit
from app.marketplace.serialize import bookings_out
from app.models.service import Service
from tests.conftest import TestSession

LAT, LNG = 26.45, 80.33


async def _mk_pandit(s, phone: str) -> uuid.UUID:
    p = Pandit(
        phone=phone, name=f"P-{phone[-3:]}", base_lat=LAT, base_lng=LNG,
        service_radius_km=10.0, status=PanditStatus.APPROVED,
        availability=Availability.ONLINE,
    )
    s.add(p)
    await s.flush()
    return p.id


async def _mk_booking(s, service_id, customer_id, pandit_id, code: str) -> None:
    s.add(
        Booking(
            code=code, customer_id=customer_id, service_id=service_id,
            mode="immediate", status=BookingStatus.COMPLETED,
            address_line="12 MG Road", dest_lat=LAT, dest_lng=LNG,
            service_title_snapshot="Published Puja", price_paise=210000,
            assigned_pandit_id=pandit_id,
        )
    )


async def test_bookings_out_batches_pandit_lookups_into_one_query():
    async with TestSession() as s:
        svc = (
            await s.execute(select(Service).where(Service.slug == "published-puja"))
        ).scalar_one()
        cust = Customer(phone="+919999900001", name="Asha")
        s.add(cust)
        await s.flush()
        p1 = await _mk_pandit(s, "+910000009001")
        p2 = await _mk_pandit(s, "+910000009002")
        # 5 bookings: p1 x2, p2 x2, and one unassigned (None).
        await _mk_booking(s, svc.id, cust.id, p1, "PJ-N1-01")
        await _mk_booking(s, svc.id, cust.id, p1, "PJ-N1-02")
        await _mk_booking(s, svc.id, cust.id, p2, "PJ-N1-03")
        await _mk_booking(s, svc.id, cust.id, p2, "PJ-N1-04")
        await _mk_booking(s, svc.id, cust.id, None, "PJ-N1-05")
        await s.commit()

        rows = (
            await s.execute(select(Booking).where(Booking.code.like("PJ-N1-%")))
        ).scalars().all()
        assert len(rows) == 5

        # Count SELECTs that touch mp_pandit while serializing the list.
        orig_execute = s.execute
        pandit_queries = 0

        async def counting_execute(statement, *a, **k):
            nonlocal pandit_queries
            if "mp_pandit" in str(statement).lower():
                pandit_queries += 1
            return await orig_execute(statement, *a, **k)

        s.execute = counting_execute  # type: ignore[method-assign]
        try:
            out = await bookings_out(s, rows)
        finally:
            s.execute = orig_execute  # type: ignore[method-assign]

        # The whole point: ONE pandit query for the whole list, never N.
        assert pandit_queries == 1, f"expected 1 batched pandit query, got {pandit_queries}"

        # And the briefs are correctly attached per booking.
        by_code = {b.code: b for b in out}
        assert by_code["PJ-N1-01"].assigned_pandit is not None
        assert by_code["PJ-N1-01"].assigned_pandit.id == str(p1)
        assert by_code["PJ-N1-03"].assigned_pandit.id == str(p2)
        assert by_code["PJ-N1-05"].assigned_pandit is None
