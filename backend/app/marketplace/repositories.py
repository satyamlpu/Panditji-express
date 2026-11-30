"""Read-side data access for the marketplace admin surfaces.

The write-side flows (payments, refunds, payouts, dispatch, support) already
live in dedicated service modules (``finance.py``, ``dispatch.py``,
``support.py``). These repositories cover the remaining query construction that
was embedded in the admin routers — audit search, and the recent-rows listings —
so those routers no longer build ``select(...)`` statements inline.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Select, or_, select

from app.marketplace.models import Booking, Payment, Review, SupportTicket
from app.models.audit import AuditLog
from app.repositories.base import BaseRepository

# A sane cap for the "recent activity" admin tables, matching prior behaviour.
RECENT_LIMIT = 200


class AuditLogRepository(BaseRepository[AuditLog]):
    model = AuditLog

    def search_query(
        self,
        *,
        action: str | None = None,
        entity: str | None = None,
        actor: str | None = None,
        q: str | None = None,
        date_from: datetime | None = None,
        date_to: datetime | None = None,
    ) -> Select:
        stmt: Select = select(AuditLog)
        if action:
            stmt = stmt.where(AuditLog.action == action)
        if entity:
            stmt = stmt.where(AuditLog.entity == entity)
        if actor:
            stmt = stmt.where(AuditLog.actor_email.ilike(f"%{actor.strip()}%"))
        if q:
            like = f"%{q.strip()}%"
            stmt = stmt.where(
                or_(
                    AuditLog.action.ilike(like),
                    AuditLog.actor_email.ilike(like),
                    AuditLog.entity_id.ilike(like),
                    AuditLog.entity.ilike(like),
                )
            )
        if date_from:
            stmt = stmt.where(AuditLog.created_at >= date_from)
        if date_to:
            stmt = stmt.where(AuditLog.created_at <= date_to)
        return stmt.order_by(AuditLog.created_at.desc())

    async def distinct_actions(self) -> list[str]:
        rows = await self.scalars(
            select(AuditLog.action).distinct().order_by(AuditLog.action)
        )
        return list(rows)

    async def distinct_entities(self) -> list[str]:
        rows = await self.scalars(
            select(AuditLog.entity)
            .distinct()
            .where(AuditLog.entity.is_not(None))
            .order_by(AuditLog.entity)
        )
        return list(rows)


class BookingRepository(BaseRepository[Booking]):
    model = Booking

    async def recent(self, *, status: str | None = None, limit: int = RECENT_LIMIT):
        stmt = select(Booking).order_by(Booking.created_at.desc()).limit(limit)
        if status:
            stmt = stmt.where(Booking.status == status)
        return await self.scalars(stmt)


class PaymentRepository(BaseRepository[Payment]):
    model = Payment

    async def recent(self, limit: int = RECENT_LIMIT):
        return await self.scalars(
            select(Payment).order_by(Payment.created_at.desc()).limit(limit)
        )


class ReviewRepository(BaseRepository[Review]):
    model = Review

    async def recent(
        self,
        *,
        reported: bool | None = None,
        hidden: bool | None = None,
        rating: int | None = None,
        limit: int = RECENT_LIMIT,
    ):
        stmt = select(Review).order_by(Review.created_at.desc()).limit(limit)
        if reported is not None:
            stmt = stmt.where(Review.reported.is_(reported))
        if hidden is not None:
            stmt = stmt.where(Review.hidden.is_(hidden))
        if rating is not None:
            stmt = stmt.where(Review.rating == rating)
        return await self.scalars(stmt)


class SupportTicketRepository(BaseRepository[SupportTicket]):
    model = SupportTicket

    async def recent(self, *, status: str | None = None, limit: int = RECENT_LIMIT):
        stmt = (
            select(SupportTicket).order_by(SupportTicket.created_at.desc()).limit(limit)
        )
        if status:
            stmt = stmt.where(SupportTicket.status == status)
        return await self.scalars(stmt)
