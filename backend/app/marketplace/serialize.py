"""Model → schema helpers for the marketplace."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.marketplace.models import Booking, Pandit, PanditCapability
from app.marketplace.schemas import (
    BookingOut,
    CapabilityRef,
    PanditBrief,
    PanditOut,
)
from app.models.service import Service
from app.services.money import price_display


async def _pandit_briefs(session: AsyncSession, pandit_ids) -> dict:
    """Batch-load the assigned-pandit briefs for a set of ids in ONE query.

    Keyed by ``Pandit.id`` (UUID). Skips ``None`` (unassigned bookings). This is
    what lets a booking *list* serialize with a single pandit query instead of
    one per row (the previous N+1)."""
    ids = {pid for pid in pandit_ids if pid is not None}
    if not ids:
        return {}
    rows = (await session.execute(select(Pandit).where(Pandit.id.in_(ids)))).scalars().all()
    return {p.id: PanditBrief(id=str(p.id), name=p.name, languages=p.languages) for p in rows}


def _booking_out(b: Booking, brief: PanditBrief | None) -> BookingOut:
    """Pure serializer for one booking given its (already-loaded) pandit brief."""
    return BookingOut(
        id=str(b.id),
        code=b.code,
        status=b.status,
        service_title=b.service_title_snapshot,
        price_display=price_display(b.price_paise),
        mode=b.mode,
        scheduled_at=b.scheduled_at,
        address_line=b.address_line,
        landmark=b.landmark,
        dest_lat=b.dest_lat,
        dest_lng=b.dest_lng,
        assigned_pandit=brief,
        created_at=b.created_at,
        confirmed_at=b.confirmed_at,
    )


async def booking_out(session: AsyncSession, b: Booking) -> BookingOut:
    """Serialize a single booking (loads its one pandit brief)."""
    briefs = await _pandit_briefs(session, (b.assigned_pandit_id,))
    return _booking_out(b, briefs.get(b.assigned_pandit_id))


async def bookings_out(session: AsyncSession, rows) -> list[BookingOut]:
    """Serialize a list of bookings with a SINGLE batched pandit query.

    Drop-in for ``[await booking_out(session, b) for b in rows]``, which issued
    one SELECT per row against the (far-away) database."""
    briefs = await _pandit_briefs(session, [b.assigned_pandit_id for b in rows])
    return [_booking_out(b, briefs.get(b.assigned_pandit_id)) for b in rows]


async def pandit_out(session: AsyncSession, p: Pandit) -> PanditOut:
    caps = (
        await session.execute(
            select(Service)
            .join(PanditCapability, PanditCapability.service_id == Service.id)
            .where(PanditCapability.pandit_id == p.id)
        )
    ).scalars().all()
    return PanditOut(
        id=str(p.id),
        phone=p.phone,
        name=p.name,
        languages=p.languages,
        city=p.city,
        status=p.status,
        availability=p.availability,
        base_lat=p.base_lat,
        base_lng=p.base_lng,
        service_radius_km=p.service_radius_km,
        rating_avg=round(p.rating_sum / p.rating_count, 2) if p.rating_count else None,
        rating_count=p.rating_count,
        experience_years=p.experience_years,
        specialisation=p.specialisation,
        capabilities=[
            CapabilityRef(service_id=str(s.id), slug=s.slug, title=s.title) for s in caps
        ],
    )
