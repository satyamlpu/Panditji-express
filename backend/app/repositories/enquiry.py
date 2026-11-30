"""Booking-enquiry data access."""

from __future__ import annotations

from sqlalchemy import Select, select

from app.models.enquiry import BookingEnquiry
from app.repositories.base import BaseRepository


class EnquiryRepository(BaseRepository[BookingEnquiry]):
    model = BookingEnquiry

    def list_query(self, *, status: str | None) -> Select:
        """SELECT for the admin listing (paginated by the caller)."""
        stmt = select(BookingEnquiry)
        if status:
            stmt = stmt.where(BookingEnquiry.status == status)
        return stmt.order_by(BookingEnquiry.created_at.desc())
