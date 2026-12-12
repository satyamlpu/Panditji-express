"""Discovery API: catalogue, nearby eligible partners and serviceability."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.constants import ContentStatus
from app.core.errors import NotFoundError
from app.db.session import get_session
from app.marketplace.constants import Availability, PanditStatus
from app.marketplace.dispatch import HEARTBEAT_FRESH_SECONDS
from app.marketplace.eta import eta_minutes
from app.marketplace.geo import haversine_km
from app.marketplace.models import Pandit, PanditCapability
from app.marketplace.schemas import PanditSearchItem, Serviceability
from app.models.service import Service
from app.services.money import price_display

router = APIRouter(prefix="/api/v1/mp/discovery", tags=["mp:discovery"])


async def _available_partners(
    session: AsyncSession, service_slug: str, lat: float, lng: float
) -> tuple[Service, list[tuple[Pandit, float]]]:
    service = (
        await session.execute(
            select(Service).where(
                Service.slug == service_slug, Service.status == ContentStatus.PUBLISHED
            )
        )
    ).scalar_one_or_none()
    if service is None:
        raise NotFoundError("Service not found")

    capable_ids = (
        await session.execute(
            select(PanditCapability.pandit_id).where(
                PanditCapability.service_id == service.id
            )
        )
    ).scalars().all()
    if not capable_ids:
        return service, []

    pandits = (
        await session.execute(
            select(Pandit).where(
                Pandit.id.in_(capable_ids),
                Pandit.status == PanditStatus.APPROVED,
                Pandit.availability == Availability.ONLINE,
                # Both coordinates are required: haversine_km(base_lat, base_lng,
                # ...) raises TypeError on a NULL, which would 500 the whole
                # request and hide *every* pandit — not just the half-located one.
                Pandit.base_lat.is_not(None),
                Pandit.base_lng.is_not(None),
                # Google-Play reviewer demo partners never appear in the public
                # browse — they only receive bookings from reviewer customers
                # via immediate-mode dispatch.
                Pandit.is_reviewer.is_(False),
            )
        )
    ).scalars().all()

    cutoff = datetime.now(UTC) - timedelta(seconds=HEARTBEAT_FRESH_SECONDS)
    out: list[tuple[Pandit, float]] = []
    for p in pandits:
        hb = p.last_heartbeat
        if hb and not hb.tzinfo:
            hb = hb.replace(tzinfo=UTC)
        if hb is None or hb < cutoff:
            continue
        dist = haversine_km(p.base_lat, p.base_lng, lat, lng)
        if dist <= p.service_radius_km:
            out.append((p, dist))
    out.sort(key=lambda t: t[1])
    return service, out


@router.get("/services")
async def services(session: AsyncSession = Depends(get_session)) -> list[dict]:
    rows = (
        await session.execute(
            select(Service)
            .where(Service.status == ContentStatus.PUBLISHED)
            .order_by(Service.sort_order.asc(), Service.title.asc())
        )
    ).scalars().all()
    return [
        {
            "slug": s.slug,
            "title": s.title,
            "title_hi": s.title_hi,
            "summary": s.summary,
            "price_display": price_display(s.price_paise),
            "duration_label": s.duration_label,
            # Centralised thumbnail (same Media Library asset as the website) so
            # service imagery is a single source of truth across web + apps.
            "thumbnail": (
                {"url": s.thumbnail_url, "thumb_url": None, "alt": s.thumbnail_alt}
                if s.thumbnail_url
                else None
            ),
        }
        for s in rows
    ]


@router.get("/pandits", response_model=list[PanditSearchItem])
async def search_pandits(
    service_slug: str = Query(...),
    lat: float = Query(..., ge=-90, le=90),
    lng: float = Query(..., ge=-180, le=180),
    session: AsyncSession = Depends(get_session),
) -> list[PanditSearchItem]:
    service, found = await _available_partners(session, service_slug, lat, lng)
    price = price_display(service.price_paise)
    return [
        PanditSearchItem(
            id=str(p.id),
            name=p.name,
            languages=p.languages,
            distance_km=round(d, 2),
            service_radius_km=p.service_radius_km,
            rating_avg=round(p.rating_sum / p.rating_count, 2) if p.rating_count else None,
            rating_count=p.rating_count,
            eta_minutes=eta_minutes(d),
            price_display=price,
            experience_years=p.experience_years,
            specialisation=p.specialisation,
        )
        for p, d in found
    ]


@router.get("/serviceability", response_model=Serviceability)
async def serviceability(
    service_slug: str = Query(...),
    lat: float = Query(..., ge=-90, le=90),
    lng: float = Query(..., ge=-180, le=180),
    session: AsyncSession = Depends(get_session),
) -> Serviceability:
    _service, found = await _available_partners(session, service_slug, lat, lng)
    if found:
        return Serviceability(serviceable=True, available_partners=len(found))
    return Serviceability(
        serviceable=False,
        reason="No available partner near this location right now.",
        available_partners=0,
    )
