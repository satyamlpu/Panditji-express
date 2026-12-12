"""Razorpay payment adapter (env-gated).

This is the real-provider counterpart to the mock gateway in
``routers/payments.py``. It only differs from the mock in *how an order is
created* (a call to Razorpay) and *how the callback is authenticated* (an HMAC
over the raw webhook body). The trust boundary, idempotency and the ledger are
unchanged: a payment is ``paid`` only after a signature-verified webhook is
recorded via :func:`app.marketplace.finance.record_paid`.

Everything is gated on ``settings.payment_provider == "razorpay"`` plus the
relevant keys. With keys unset the public entrypoints raise a clear, non-crashing
feature-disabled error, so the default ``mock`` deployment is unaffected.
"""

from __future__ import annotations

import logging
import secrets

import httpx
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.errors import APIError, NotFoundError, UnauthorizedError
from app.db.base import utcnow
from app.marketplace import finance
from app.marketplace.constants import MpAudit, PaymentStatus
from app.marketplace.models import (
    Booking,
    Customer,
    IntegrationAuditLog,
    Payment,
    PaymentWebhookEvent,
)
from app.marketplace.payment_providers import verify_razorpay_webhook_signature
from app.services.audit import audit

log = logging.getLogger("panditji.razorpay")

_PROVIDER = "razorpay"
# Razorpay captures the amount in paise and only acts on these events.
_PAID_EVENTS = ("payment.captured", "order.paid")


def order_creation_enabled() -> bool:
    """Whether a real Razorpay order can be created (provider + API keys set)."""
    return (
        settings.payment_provider.strip().lower() == _PROVIDER
        and bool(settings.razorpay_key_id.strip())
        and bool(settings.razorpay_key_secret.strip())
    )


def webhook_enabled() -> bool:
    """Whether the Razorpay webhook can be verified (webhook secret set)."""
    return (
        settings.payment_provider.strip().lower() == _PROVIDER
        and bool(settings.razorpay_webhook_secret.strip())
    )


def _disabled(what: str) -> APIError:
    return APIError(
        f"Razorpay {what} is not configured.",
        code="provider_disabled",
        status_code=503,
    )


async def _create_remote_order(amount_paise: int, receipt: str) -> dict:
    """Create an order on Razorpay. Never logs or returns secret material."""
    url = f"{settings.razorpay_base_url.rstrip('/')}/orders"
    payload = {"amount": amount_paise, "currency": "INR", "receipt": receipt}
    try:
        async with httpx.AsyncClient(timeout=10.0) as http:
            resp = await http.post(
                url,
                json=payload,
                auth=(settings.razorpay_key_id, settings.razorpay_key_secret),
            )
    except Exception as exc:  # network / timeout
        log.error("Razorpay order create error", exc_info=True)
        raise APIError(
            "Could not reach the payment gateway. Please try again.",
            code="gateway_unavailable",
            status_code=502,
        ) from exc
    if resp.status_code >= 400:
        log.error("Razorpay order create failed (HTTP %s)", resp.status_code)
        raise APIError(
            "The payment gateway rejected the order.",
            code="gateway_error",
            status_code=502,
        )
    data = resp.json()
    if not isinstance(data, dict) or not data.get("id"):
        raise APIError(
            "The payment gateway returned an unexpected response.",
            code="gateway_error",
            status_code=502,
        )
    return data


async def create_order(session: AsyncSession, booking: Booking) -> Payment:
    """Create (or idempotently reuse) a Razorpay-backed payment order.

    The amount is taken server-side from the booking; a client never sets it.
    Mirrors ``finance.create_order``'s idempotency (one open order per booking)
    but persists Razorpay's own order id as ``provider_order_id`` so the webhook
    can resolve the payment.
    """
    if not order_creation_enabled():
        raise _disabled("order creation")
    if booking.price_paise is None:
        raise APIError(
            "This booking has no fixed price to charge.",
            code="no_price",
            status_code=409,
        )
    existing = (
        (
            await session.execute(
                select(Payment).where(
                    Payment.booking_id == booking.id,
                    Payment.status.in_((PaymentStatus.CREATED, PaymentStatus.PAID)),
                )
            )
        )
        .scalars()
        .first()
    )
    if existing is not None:
        return existing  # idempotent: reuse the open/paid order

    # Google-Play reviewer booking: never touch the real Razorpay gateway. Mint
    # a simulated order id so the review payment flow completes end-to-end with
    # no real charge. (Dispatch guarantees a reviewer booking has a reviewer
    # customer; checking the customer flag is sufficient and cheapest.)
    is_reviewer = bool(
        (
            await session.execute(
                select(Customer.is_reviewer).where(Customer.id == booking.customer_id)
            )
        ).scalar_one_or_none()
    )
    if is_reviewer:
        rzp = {"id": "order_review_" + secrets.token_hex(8)}
    else:
        rzp = await _create_remote_order(booking.price_paise, receipt=booking.code)
    payment = Payment(
        booking_id=booking.id,
        amount_paise=booking.price_paise,
        status=PaymentStatus.CREATED,
        provider_order_id=rzp["id"],
    )
    session.add(payment)
    await session.flush()
    await audit(
        session,
        action=MpAudit.PAYMENT_ORDER,
        entity="payment",
        entity_id=str(payment.id),
        meta={"booking": str(booking.id), "provider": _PROVIDER},
    )
    session.add(
        IntegrationAuditLog(
            provider=_PROVIDER,
            action="order.created",
            ref=rzp["id"],
            meta={"booking": str(booking.id), "amount_paise": booking.price_paise},
        )
    )
    await session.flush()
    return payment


def _extract_ids(data: dict) -> tuple[str | None, str | None]:
    """Pull (order_id, payment_id) out of a Razorpay webhook payload."""
    payload = data.get("payload") or {}
    pay_entity = ((payload.get("payment") or {}).get("entity")) or {}
    order_entity = ((payload.get("order") or {}).get("entity")) or {}
    order_id = pay_entity.get("order_id") or order_entity.get("id")
    payment_id = pay_entity.get("id")
    return order_id, payment_id


async def handle_webhook(
    session: AsyncSession,
    *,
    body: bytes,
    signature: str | None,
    event_id: str | None,
    data: dict,
) -> dict:
    """Verify, dedupe and record a Razorpay webhook.

    Idempotent twice over: the provider event id is UNIQUE in
    ``mp_payment_webhook_event`` (duplicate delivery → no-op), and
    ``finance.record_paid`` is itself idempotent on the payment id, so even a
    racing duplicate posts the ledger exactly once.
    """
    if not webhook_enabled():
        raise _disabled("webhooks")
    if not verify_razorpay_webhook_signature(
        body, signature or "", settings.razorpay_webhook_secret
    ):
        raise UnauthorizedError("Invalid webhook signature")

    event = str(data.get("event") or "")
    # A stable dedup key: prefer Razorpay's event id header, else the payment id.
    order_id, payment_id = _extract_ids(data)
    dedup_key = event_id or payment_id or ""
    if not dedup_key:
        raise APIError("Missing event id", code="validation_error", status_code=422)

    # Durable dedup: a previously-seen event is a no-op.
    seen = (
        await session.execute(
            select(PaymentWebhookEvent).where(
                PaymentWebhookEvent.provider == _PROVIDER,
                PaymentWebhookEvent.event_id == dedup_key,
            )
        )
    ).scalar_one_or_none()
    if seen is not None:
        return {"ok": True, "deduped": True}

    evt = PaymentWebhookEvent(
        provider=_PROVIDER,
        event_id=dedup_key,
        payload=data,
        received_at=utcnow(),
    )
    session.add(evt)
    try:
        await session.flush()
    except IntegrityError:
        # A concurrent delivery inserted the same event first → no-op.
        await session.rollback()
        return {"ok": True, "deduped": True}

    result = {"ok": True, "deduped": False, "event": event}
    if event in _PAID_EVENTS and order_id and payment_id:
        try:
            payment = await finance.record_paid(session, order_id, payment_id)
            result["status"] = payment.status
        except NotFoundError:
            # Unknown order (e.g. created on another environment). Record the
            # event as processed and ignore rather than make the provider retry.
            log.warning("Razorpay webhook for unknown order_id")
            result["status"] = "ignored_unknown_order"
    else:
        result["status"] = "ignored_event"

    evt.processed_at = utcnow()
    await session.flush()
    return result
