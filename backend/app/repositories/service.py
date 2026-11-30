"""Service (puja) data access."""

from __future__ import annotations

import uuid
from collections.abc import Sequence

from sqlalchemy import Select, or_, select

from app.core.constants import ContentStatus
from app.models.location import ServiceLocation
from app.models.service import Service
from app.repositories.base import BaseRepository

_PUBLISHED = ContentStatus.PUBLISHED


class ServiceRepository(BaseRepository[Service]):
    model = Service

    def _admin_filtered(self, *, status: str | None, q: str | None) -> Select:
        stmt = select(Service)
        if status:
            stmt = stmt.where(Service.status == status)
        if q:
            like = f"%{q.strip()}%"
            stmt = stmt.where(or_(Service.title.ilike(like), Service.slug.ilike(like)))
        return stmt.order_by(Service.sort_order.asc(), Service.created_at.desc())

    def admin_list_query(self, *, status: str | None, q: str | None) -> Select:
        """SELECT for the admin listing (paginated by the caller)."""
        return self._admin_filtered(status=status, q=q)

    async def get_published_by_slug(self, slug: str) -> Service | None:
        return await self.first(
            select(Service).where(Service.slug == slug, Service.status == _PUBLISHED)
        )

    async def slug_taken(self, slug: str, *, exclude: uuid.UUID | None) -> bool:
        stmt = select(Service.id).where(Service.slug == slug)
        if exclude is not None:
            stmt = stmt.where(Service.id != exclude)
        return (await self.session.execute(stmt)).first() is not None

    async def exists(self, service_id: uuid.UUID) -> bool:
        return (
            await self.session.execute(
                select(Service.id).where(Service.id == service_id)
            )
        ).first() is not None

    async def list_published(
        self,
        *,
        category_id: uuid.UUID | None,
        category_filtered: bool,
        featured: bool | None,
        q: str | None,
    ) -> Sequence[Service]:
        """Published services for the public catalogue.

        ``category_filtered`` with a ``None`` ``category_id`` means a category
        slug was supplied but did not resolve to a published category — the
        result is empty (preserving the prior ``where(False)`` behaviour).
        """
        if category_filtered and category_id is None:
            return []
        stmt = select(Service).where(Service.status == _PUBLISHED)
        if category_id is not None:
            stmt = stmt.where(Service.category_id == category_id)
        if featured is not None:
            stmt = stmt.where(Service.is_featured == featured)
        if q:
            like = f"%{q.strip()}%"
            stmt = stmt.where(Service.title.ilike(like))
        stmt = stmt.order_by(Service.sort_order.asc(), Service.title.asc())
        return await self.scalars(stmt)

    async def list_published_in_category(
        self, category_id: uuid.UUID
    ) -> Sequence[Service]:
        return await self.scalars(
            select(Service)
            .where(Service.category_id == category_id, Service.status == _PUBLISHED)
            .order_by(Service.sort_order.asc(), Service.title.asc())
        )

    async def list_published_in_location(
        self, location_id: uuid.UUID
    ) -> Sequence[Service]:
        return await self.scalars(
            select(Service)
            .join(ServiceLocation, ServiceLocation.service_id == Service.id)
            .where(
                ServiceLocation.location_id == location_id,
                Service.status == _PUBLISHED,
            )
            .order_by(Service.sort_order.asc(), Service.title.asc())
        )

    async def published_slugs_with_updated(self) -> Sequence[tuple[str, object]]:
        return (
            await self.session.execute(
                select(Service.slug, Service.updated_at).where(
                    Service.status == _PUBLISHED
                )
            )
        ).all()
