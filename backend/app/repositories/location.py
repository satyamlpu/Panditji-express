"""Location data access."""

from __future__ import annotations

import uuid
from collections.abc import Sequence

from sqlalchemy import func, select

from app.core.constants import ContentStatus
from app.models.location import Location, ServiceLocation
from app.models.service import Service
from app.repositories.base import BaseRepository

_PUBLISHED = ContentStatus.PUBLISHED


class LocationRepository(BaseRepository[Location]):
    model = Location

    async def list_all_ordered(self) -> Sequence[Location]:
        return await self.scalars(
            select(Location).order_by(Location.sort_order.asc(), Location.city.asc())
        )

    async def list_published_ordered(self) -> Sequence[Location]:
        return await self.scalars(
            select(Location)
            .where(Location.status == _PUBLISHED)
            .order_by(Location.sort_order.asc(), Location.city.asc())
        )

    async def get_published_by_slug(self, slug: str) -> Location | None:
        return await self.first(
            select(Location).where(Location.slug == slug, Location.status == _PUBLISHED)
        )

    async def slug_taken(self, slug: str, *, exclude: uuid.UUID | None) -> bool:
        stmt = select(Location.id).where(Location.slug == slug)
        if exclude is not None:
            stmt = stmt.where(Location.id != exclude)
        return (await self.session.execute(stmt)).first() is not None

    async def published_slugs_with_updated(self) -> Sequence[tuple[str, object]]:
        return (
            await self.session.execute(
                select(Location.slug, Location.updated_at).where(
                    Location.status == _PUBLISHED
                )
            )
        ).all()

    async def published_service_counts(
        self, location_ids: Sequence[uuid.UUID]
    ) -> dict[uuid.UUID, int]:
        """Published-service counts per location in ONE grouped query."""
        if not location_ids:
            return {}
        rows = (
            await self.session.execute(
                select(ServiceLocation.location_id, func.count())
                .join(Service, Service.id == ServiceLocation.service_id)
                .where(
                    ServiceLocation.location_id.in_(list(location_ids)),
                    Service.status == _PUBLISHED,
                )
                .group_by(ServiceLocation.location_id)
            )
        ).all()
        counts = {lid: n for lid, n in rows}
        return {lid: counts.get(lid, 0) for lid in location_ids}

    async def service_ids(self, location_id: uuid.UUID) -> list[str]:
        rows = (
            await self.session.execute(
                select(ServiceLocation.service_id).where(
                    ServiceLocation.location_id == location_id
                )
            )
        ).scalars().all()
        return [str(r) for r in rows]

    async def service_ids_map(
        self, location_ids: Sequence[uuid.UUID]
    ) -> dict[uuid.UUID, list[str]]:
        """Associated service ids for many locations in ONE query (avoids N+1)."""
        result: dict[uuid.UUID, list[str]] = {lid: [] for lid in location_ids}
        if not location_ids:
            return result
        rows = (
            await self.session.execute(
                select(ServiceLocation.location_id, ServiceLocation.service_id).where(
                    ServiceLocation.location_id.in_(list(location_ids))
                )
            )
        ).all()
        for lid, sid in rows:
            result.setdefault(lid, []).append(str(sid))
        return result

    async def list_service_links(
        self, location_id: uuid.UUID
    ) -> Sequence[ServiceLocation]:
        return (
            await self.session.execute(
                select(ServiceLocation).where(
                    ServiceLocation.location_id == location_id
                )
            )
        ).scalars().all()

    def add_service_link(self, location_id: uuid.UUID, service_id: uuid.UUID) -> None:
        self.session.add(
            ServiceLocation(location_id=location_id, service_id=service_id)
        )
