"""Unit tests for the repository layer and shared pagination helper."""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.constants import ContentStatus
from app.core.errors import NotFoundError
from app.core.pagination import PageParams
from app.db.base import utcnow
from app.models.category import Category
from app.models.service import Service
from app.repositories.category import CategoryRepository
from app.repositories.service import ServiceRepository


def test_page_params_offset_and_limit() -> None:
    assert PageParams(page=1, page_size=20).offset == 0
    assert PageParams(page=3, page_size=20).offset == 40
    assert PageParams(page=3, page_size=20).limit == 20


async def test_get_or_404_bad_uuid_raises_not_found(db_session: AsyncSession) -> None:
    with pytest.raises(NotFoundError):
        await ServiceRepository(db_session).get_or_404("not-a-uuid")


async def test_get_or_404_missing_raises_not_found(db_session: AsyncSession) -> None:
    with pytest.raises(NotFoundError):
        await ServiceRepository(db_session).get_or_404(uuid.uuid4())


async def test_service_counts_batched(db_session: AsyncSession) -> None:
    repo = CategoryRepository(db_session)
    cat = Category(slug="festivals", name="Festivals", status=ContentStatus.PUBLISHED,
                   published_at=utcnow())
    db_session.add(cat)
    await db_session.flush()
    db_session.add_all(
        [
            Service(slug="s-pub", title="Pub", status=ContentStatus.PUBLISHED,
                    category_id=cat.id, published_at=utcnow()),
            Service(slug="s-draft", title="Draft", status=ContentStatus.DRAFT,
                    category_id=cat.id),
        ]
    )
    await db_session.flush()

    all_counts = await repo.service_counts([cat.id], published_only=False)
    pub_counts = await repo.service_counts([cat.id], published_only=True)
    assert all_counts[cat.id] == 2
    assert pub_counts[cat.id] == 1
    # A category with no services still appears, with a zero count.
    empty_id = uuid.uuid4()
    assert (await repo.service_counts([empty_id], published_only=False))[empty_id] == 0


async def test_published_map_excludes_drafts(db_session: AsyncSession) -> None:
    repo = CategoryRepository(db_session)
    draft = Category(slug="hidden", name="Hidden", status=ContentStatus.DRAFT)
    db_session.add(draft)
    await db_session.flush()
    assert draft.id not in await repo.published_map([draft.id])
    assert draft.id in await repo.map_by_ids([draft.id])
