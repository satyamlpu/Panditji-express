"""Read access for the smaller public-content entities.

FAQs, testimonials, homepage sections, static pages, settings and redirects are
simple published-read lookups; grouping their repositories here keeps one small
module rather than a file per tiny entity.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence

from sqlalchemy import select

from app.core.constants import ContentStatus
from app.models.banner import HomepageSection
from app.models.faq import Faq
from app.models.page import Page
from app.models.redirect import Redirect
from app.models.setting import Setting
from app.models.testimonial import Testimonial
from app.repositories.base import BaseRepository

_PUBLISHED = ContentStatus.PUBLISHED


class FaqRepository(BaseRepository[Faq]):
    model = Faq

    async def list_for_service(self, service_id: uuid.UUID) -> Sequence[Faq]:
        return await self.scalars(
            select(Faq)
            .where(Faq.service_id == service_id, Faq.status == _PUBLISHED)
            .order_by(Faq.sort_order.asc())
        )

    async def list_global_published(self) -> Sequence[Faq]:
        return await self.scalars(
            select(Faq)
            .where(Faq.service_id.is_(None), Faq.status == _PUBLISHED)
            .order_by(Faq.sort_order.asc())
        )


class TestimonialRepository(BaseRepository[Testimonial]):
    model = Testimonial

    async def list_published(self) -> Sequence[Testimonial]:
        return await self.scalars(
            select(Testimonial)
            .where(Testimonial.status == _PUBLISHED)
            .order_by(Testimonial.sort_order.asc(), Testimonial.created_at.desc())
        )


class HomepageSectionRepository(BaseRepository[HomepageSection]):
    model = HomepageSection

    async def list_published(self) -> Sequence[HomepageSection]:
        return await self.scalars(
            select(HomepageSection)
            .where(HomepageSection.status == _PUBLISHED)
            .order_by(HomepageSection.sort_order.asc())
        )


class PageRepository(BaseRepository[Page]):
    model = Page

    async def get_published_by_slug(self, slug: str) -> Page | None:
        return await self.first(
            select(Page).where(Page.slug == slug, Page.status == _PUBLISHED)
        )


class SettingRepository(BaseRepository[Setting]):
    model = Setting

    async def get_values(self, keys: Sequence[str]) -> dict[str, object]:
        rows = await self.scalars(select(Setting).where(Setting.key.in_(list(keys))))
        return {row.key: row.value for row in rows}


class RedirectRepository(BaseRepository[Redirect]):
    model = Redirect

    async def get_by_from_path(self, path: str) -> Redirect | None:
        return await self.first(select(Redirect).where(Redirect.from_path == path))
