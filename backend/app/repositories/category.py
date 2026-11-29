"""Category data access."""

from __future__ import annotations

import uuid
from collections.abc import Sequence

from sqlalchemy import func, select

from app.core.constants import ContentStatus
from app.models.category import Category
from app.models.service import Service
from app.repositories.base import BaseRepository

_PUBLISHED = ContentStatus.PUBLISHED


class CategoryRepository(BaseRepository[Category]):
    model = Category

    async def list_all_ordered(self) -> Sequence[Category]:
        return await self.scalars(
            select(Category).order_by(Category.sort_order.asc(), Category.name.asc())
        )

    async def list_published_ordered(self) -> Sequence[Category]:
        return await self.scalars(
            select(Category)
            .where(Category.status == _PUBLISHED)
            .order_by(Category.sort_order.asc(), Category.name.asc())
        )

    async def get_published_by_slug(self, slug: str) -> Category | None:
        return await self.first(
            select(Category).where(Category.slug == slug, Category.status == _PUBLISHED)
        )

    async def published_id_by_slug(self, slug: str) -> uuid.UUID | None:
        return (
            await self.session.execute(
                select(Category.id).where(
                    Category.slug == slug, Category.status == _PUBLISHED
                )
            )
        ).scalar_one_or_none()

    async def slug_taken(self, slug: str, *, exclude: uuid.UUID | None) -> bool:
        stmt = select(Category.id).where(Category.slug == slug)
        if exclude is not None:
            stmt = stmt.where(Category.id != exclude)
        return (await self.session.execute(stmt)).first() is not None

    async def service_count(self, category_id: uuid.UUID, *, published_only: bool) -> int:
        stmt = select(func.count()).select_from(Service).where(
            Service.category_id == category_id
        )
        if published_only:
            stmt = stmt.where(Service.status == _PUBLISHED)
        return (await self.session.execute(stmt)).scalar_one()

    async def service_counts(
        self, category_ids: Sequence[uuid.UUID], *, published_only: bool
    ) -> dict[uuid.UUID, int]:
        """Service counts for many categories in ONE query (avoids N+1)."""
        if not category_ids:
            return {}
        stmt = (
            select(Service.category_id, func.count())
            .where(Service.category_id.in_(list(category_ids)))
            .group_by(Service.category_id)
        )
        if published_only:
            stmt = stmt.where(Service.status == _PUBLISHED)
        rows = (await self.session.execute(stmt)).all()
        counts = {cid: n for cid, n in rows}
        return {cid: counts.get(cid, 0) for cid in category_ids}

    async def published_slugs_with_updated(self) -> Sequence[tuple[str, object]]:
        return (
            await self.session.execute(
                select(Category.slug, Category.updated_at).where(
                    Category.status == _PUBLISHED
                )
            )
        ).all()

    async def published_map(
        self, category_ids: Sequence[uuid.UUID]
    ) -> dict[uuid.UUID, Category]:
        """Map of id → published Category for the given ids, in ONE query."""
        return await self._map_by_ids(category_ids, published_only=True)

    async def map_by_ids(
        self, category_ids: Sequence[uuid.UUID]
    ) -> dict[uuid.UUID, Category]:
        """Map of id → Category (any status) for the given ids, in ONE query."""
        return await self._map_by_ids(category_ids, published_only=False)

    async def _map_by_ids(
        self, category_ids: Sequence[uuid.UUID], *, published_only: bool
    ) -> dict[uuid.UUID, Category]:
        wanted = {cid for cid in category_ids if cid is not None}
        if not wanted:
            return {}
        stmt = select(Category).where(Category.id.in_(wanted))
        if published_only:
            stmt = stmt.where(Category.status == _PUBLISHED)
        rows = await self.scalars(stmt)
        return {c.id: c for c in rows}

    async def exists(self, category_id: uuid.UUID) -> bool:
        return (
            await self.session.execute(
                select(Category.id).where(Category.id == category_id)
            )
        ).first() is not None
