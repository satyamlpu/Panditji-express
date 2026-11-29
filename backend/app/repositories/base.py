"""Generic async repository shared by the concrete repositories.

Encapsulates the common read/write primitives (get by id, count, list, paginate,
add, delete) so entity repositories only express the queries unique to them.
It deliberately does NOT commit: the per-request session dependency owns the
transaction boundary.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from typing import Generic, TypeVar

from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError
from app.core.pagination import PageParams
from app.db.base import Base

ModelT = TypeVar("ModelT", bound=Base)


class BaseRepository(Generic[ModelT]):
    """Read/write access to a single mapped model."""

    model: type[ModelT]

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    # ── reads ────────────────────────────────────────────────────────────────
    async def get(self, entity_id: uuid.UUID) -> ModelT | None:
        return await self.session.get(self.model, entity_id)

    async def get_or_404(
        self, entity_id: uuid.UUID | str, *, message: str = "Resource not found"
    ) -> ModelT:
        """Fetch by id or raise :class:`NotFoundError`.

        A malformed UUID string is treated as "not found" rather than a 500,
        matching the prior inline behaviour.
        """
        if isinstance(entity_id, str):
            try:
                entity_id = uuid.UUID(entity_id)
            except ValueError:
                raise NotFoundError(message) from None
        obj = await self.get(entity_id)
        if obj is None:
            raise NotFoundError(message)
        return obj

    async def scalars(self, stmt: Select) -> Sequence[ModelT]:
        return (await self.session.execute(stmt)).scalars().all()

    async def first(self, stmt: Select) -> ModelT | None:
        return (await self.session.execute(stmt)).scalars().first()

    async def count(self, stmt: Select) -> int:
        """Count rows a SELECT would return, ignoring ordering/limit/offset."""
        subq = stmt.order_by(None).subquery()
        return (
            await self.session.execute(select(func.count()).select_from(subq))
        ).scalar_one()

    async def paginate(
        self, stmt: Select, params: PageParams
    ) -> tuple[Sequence[ModelT], int]:
        """Return ``(rows, total)`` for ``stmt`` under ``params``.

        ``total`` is the unpaginated count; ``rows`` is the requested page.
        """
        total = await self.count(stmt)
        page_stmt = stmt.offset(params.offset).limit(params.limit)
        rows = (await self.session.execute(page_stmt)).scalars().all()
        return rows, total

    # ── writes (no commit — the session dependency commits) ────────────────────
    def add(self, obj: ModelT) -> ModelT:
        self.session.add(obj)
        return obj

    async def delete(self, obj: ModelT) -> None:
        await self.session.delete(obj)

    async def flush(self) -> None:
        await self.session.flush()
