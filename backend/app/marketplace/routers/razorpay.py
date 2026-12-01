"""Razorpay payment routes (env-gated behind PAYMENT_PROVIDER=razorpay).

* ``POST /api/v1/mp/payments/razorpay/order`` — a customer creates a payment
  order for their own booking; the amount is computed server-side from the
  booking and Razorpay's order id is persisted on ``mp_payment``.
* ``POST /api/v1/mp/webhooks/razorpay`` — the provider → platform callback. The
  RAW body is HMAC-verified, the event is deduped, and the ledger is posted via
  the existing idempotent ``finance.record_paid``.

With Razorpay keys unset these return a clear feature-disabled error; the
default mock gateway in ``routers/payments.py`` is untouched.
"""

from __future__ import annotations

import json
import uuid

from fastapi import APIRouter, Depends, Header, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import APIError, NotFoundError
from app.db.session import get_session
from app.marketplace import payment_razorpay
from app.marketplace.constants import BookingStatus
from app.marketplace.models import Booking
from app.marketplace.principals import CurrentCustomer, get_current_customer
from app.marketplace.schemas import OrderOut
from app.services.money import price_display

router = APIRouter(prefix="/api/v1/mp", tags=["mp:razorpay"])

# A booking is payable once a partner is committed (or the job is done).
_PAYABLE = (*BookingStatus.ASSIGNED, BookingStatus.COMPLETED)


@router.post("/payments/razorpay/order", response_model=OrderOut)
async def create_razorpay_order(
    body: dict,
    me: CurrentCustomer = Depends(get_current_customer),
    session: AsyncSession = Depends(get_session),
) -> OrderOut:
    """Create a Razorpay order for the caller's own booking. Amount is derived
    server-side from the booking price; the client never sets it."""
    bid = str(body.get("booking_id") or "")
    try:
        booking = (
            await session.execute(
                select(Booking).where(
                    Booking.id == uuid.UUID(bid),
                    Booking.customer_id == uuid.UUID(me.id),
                )
            )
        ).scalar_one_or_none()
    except ValueError:
        raise NotFoundError("Booking not found") from None
    if booking is None:
        raise NotFoundError("Booking not found")
    if booking.status not in _PAYABLE:
        raise APIError(
            "This booking isn't ready for payment yet.",
            code="not_payable",
            status_code=409,
        )

    payment = await payment_razorpay.create_order(session, booking)
    return OrderOut(
        payment_id=str(payment.id),
        provider_order_id=payment.provider_order_id,
        amount_paise=payment.amount_paise,
        amount_display=price_display(payment.amount_paise),
        status=payment.status,
        note="Complete payment with Razorpay; confirmation arrives via webhook.",
    )


@router.post("/webhooks/razorpay")
async def razorpay_webhook(
    request: Request,
    x_razorpay_signature: str | None = Header(default=None),
    x_razorpay_event_id: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Provider → platform callback. Signature-verified on the RAW body,
    deduped, then recorded idempotently."""
    raw = await request.body()
    try:
        data = json.loads(raw) if raw else {}
    except ValueError:
        raise APIError(
            "Invalid payload", code="validation_error", status_code=422
        ) from None
    if not isinstance(data, dict):
        raise APIError("Invalid payload", code="validation_error", status_code=422)

    return await payment_razorpay.handle_webhook(
        session,
        body=raw,
        signature=x_razorpay_signature,
        event_id=x_razorpay_event_id,
        data=data,
    )
