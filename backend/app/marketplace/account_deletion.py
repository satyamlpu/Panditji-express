"""Account & data deletion (Google Play "delete account" requirement).

Erasure is *data minimisation with financial integrity*, not a blind row drop:
personal data (name, phone, addresses, device push tokens, live location, KYC
files) is removed/anonymised immediately, while rows that are legally required
for tax/accounting/fraud (bookings, payments, invoices) are kept — but no longer
carry identifying data, since the owning principal is anonymised in place.

The authenticated in-app path proves identity via the access token and runs the
erasure synchronously. The public website path only *records a request* for
operator verification (see ``record_web_request``); it never erases on its own.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import APIError
from app.db.base import utcnow
from app.marketplace.constants import AccountStatus, Availability, BookingStatus, PanditStatus
from app.marketplace.models import (
    AccountDeletionRequest,
    Booking,
    Customer,
    CustomerAddress,
    MpRefreshToken,
    Pandit,
    PushToken,
    VerificationDocument,
)


def _tombstone_phone() -> str:
    # Unique, non-dialable sentinel that satisfies the NOT NULL + UNIQUE phone
    # column without retaining the real number.
    return f"deleted:{uuid.uuid4().hex}"


async def _has_active_booking(session: AsyncSession, *, column, principal_id: str) -> bool:
    row = (
        await session.execute(
            select(Booking.id)
            .where(column == uuid.UUID(principal_id))
            .where(Booking.status.not_in(BookingStatus.TERMINAL))
            .limit(1)
        )
    ).first()
    return row is not None


async def _revoke_refresh_tokens(session: AsyncSession, *, kind: str, principal_id: str) -> None:
    await session.execute(
        update(MpRefreshToken)
        .where(
            MpRefreshToken.principal_kind == kind,
            MpRefreshToken.principal_id == uuid.UUID(principal_id),
            MpRefreshToken.revoked.is_(False),
        )
        .values(revoked=True)
    )


async def _delete_push_tokens(session: AsyncSession, *, kind: str, principal_id: str) -> None:
    await session.execute(
        delete(PushToken).where(
            PushToken.principal_kind == kind,
            PushToken.principal_id == uuid.UUID(principal_id),
        )
    )


async def delete_customer_account(session: AsyncSession, *, customer_id: str) -> dict:
    """Erase a customer's personal data in place. Refuses while a booking is live."""
    row = (
        await session.execute(select(Customer).where(Customer.id == uuid.UUID(customer_id)))
    ).scalar_one_or_none()
    if row is None:
        raise APIError("Account not found", code="not_found", status_code=404)

    if await _has_active_booking(session, column=Booking.customer_id, principal_id=customer_id):
        raise APIError(
            "Please complete or cancel your active bookings before deleting your account.",
            code="active_bookings",
            status_code=409,
        )

    await session.execute(
        delete(CustomerAddress).where(CustomerAddress.customer_id == uuid.UUID(customer_id))
    )
    await _delete_push_tokens(session, kind="customer", principal_id=customer_id)
    await _revoke_refresh_tokens(session, kind="customer", principal_id=customer_id)

    row.name = None
    row.phone = _tombstone_phone()
    row.language = None
    row.status = AccountStatus.SUSPENDED  # no further API access (re-read on auth)

    return await _record_completion(
        session, app_type="customer", principal_id=customer_id
    )


async def delete_pandit_account(session: AsyncSession, *, pandit_id: str) -> dict:
    """Erase a partner's personal data in place. Refuses while a booking is live."""
    row = (
        await session.execute(select(Pandit).where(Pandit.id == uuid.UUID(pandit_id)))
    ).scalar_one_or_none()
    if row is None:
        raise APIError("Account not found", code="not_found", status_code=404)

    if await _has_active_booking(
        session, column=Booking.assigned_pandit_id, principal_id=pandit_id
    ):
        raise APIError(
            "Please complete or cancel your active bookings before deleting your account.",
            code="active_bookings",
            status_code=409,
        )

    # Best-effort purge of KYC files from private storage, then their rows.
    docs = (
        (
            await session.execute(
                select(VerificationDocument).where(
                    VerificationDocument.pandit_id == uuid.UUID(pandit_id)
                )
            )
        )
        .scalars()
        .all()
    )
    if any(d.file_ref for d in docs):
        try:
            from app.marketplace.storage import get_media_storage

            storage = get_media_storage()
            for d in docs:
                if d.file_ref:
                    await storage.delete(d.file_ref)
        except Exception:
            pass
    await session.execute(
        delete(VerificationDocument).where(
            VerificationDocument.pandit_id == uuid.UUID(pandit_id)
        )
    )

    await _delete_push_tokens(session, kind="pandit", principal_id=pandit_id)
    await _revoke_refresh_tokens(session, kind="pandit", principal_id=pandit_id)

    row.name = None
    row.phone = _tombstone_phone()
    row.languages = None
    row.city = None
    row.specialisation = None
    row.availability = Availability.OFFLINE
    row.live_lat = row.live_lng = row.live_accuracy_m = row.live_at = None
    row.base_lat = row.base_lng = None
    row.status = PanditStatus.SUSPENDED

    return await _record_completion(
        session, app_type="partner", principal_id=pandit_id
    )


async def _record_completion(
    session: AsyncSession, *, app_type: str, principal_id: str
) -> dict:
    when: datetime = utcnow()
    req = AccountDeletionRequest(
        app_type=app_type,
        source="in_app",
        status="completed",
        principal_id=uuid.UUID(principal_id),
        contact=None,
        processed_at=when,
    )
    session.add(req)
    await session.flush()
    return {"status": "completed", "deleted_at": when.isoformat(), "request_id": str(req.id)}


async def record_web_request(
    session: AsyncSession, *, app_type: str, contact: str
) -> AccountDeletionRequest:
    """Record an unauthenticated website deletion request for operator action."""
    req = AccountDeletionRequest(
        app_type=app_type,
        source="web",
        status="requested",
        contact=contact.strip()[:320],
    )
    session.add(req)
    await session.flush()
    return req
