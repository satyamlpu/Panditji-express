"""Push delivery transport (Expo), layered on the ``mp_push_token`` registry.

Called from the Notification-creation path. Strictly best-effort and guarded:

* With ``PUSH_PROVIDER=none`` (default) it logs and no-ops — no network, no DB
  rows — so existing behaviour is unchanged.
* With ``PUSH_PROVIDER=expo`` it sends to every registered token for the
  recipient, records one ``mp_notification_delivery_attempt`` row (sent/failed),
  and cleans up tokens Expo reports as ``DeviceNotRegistered``.

A delivery failure NEVER propagates: a push problem must not roll back a saved
booking/notification, so every error is caught and logged.
"""

from __future__ import annotations

import logging

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.marketplace.models import (
    NotificationDeliveryAttempt,
    PushToken,
)

log = logging.getLogger("panditji.push")

_CHANNEL = "push"


def enabled() -> bool:
    return settings.push_provider.strip().lower() == "expo"


async def deliver(
    session: AsyncSession,
    *,
    notification_id,
    recipient_kind: str,
    recipient_id,
    title: str,
    body: str | None,
    data: dict | None = None,
) -> None:
    """Best-effort push for a freshly-created notification. Never raises."""
    if not enabled():
        log.debug("push_provider=none — skipping push for notification %s", notification_id)
        return
    try:
        await _deliver_expo(
            session,
            notification_id=notification_id,
            recipient_kind=recipient_kind,
            recipient_id=recipient_id,
            title=title,
            body=body,
            data=data or {},
        )
    except Exception:
        # Record the failure but never let it break the caller's transaction.
        log.error("push delivery error for notification %s", notification_id, exc_info=True)
        try:
            session.add(
                NotificationDeliveryAttempt(
                    notification_id=notification_id,
                    channel=_CHANNEL,
                    status="failed",
                    attempts=1,
                    last_error="unexpected push error",
                )
            )
            await session.flush()
        except Exception:
            log.error("could not record push delivery failure", exc_info=True)


async def _deliver_expo(
    session: AsyncSession,
    *,
    notification_id,
    recipient_kind: str,
    recipient_id,
    title: str,
    body: str | None,
    data: dict,
) -> None:
    tokens = (
        (
            await session.execute(
                select(PushToken).where(
                    PushToken.principal_kind == recipient_kind,
                    PushToken.principal_id == recipient_id,
                )
            )
        )
        .scalars()
        .all()
    )
    if not tokens:
        session.add(
            NotificationDeliveryAttempt(
                notification_id=notification_id,
                channel=_CHANNEL,
                status="skipped",
                attempts=0,
                last_error="no registered device token",
            )
        )
        await session.flush()
        return

    messages = [
        {"to": t.token, "title": title, "body": body or "", "data": data}
        for t in tokens
    ]
    headers = {"content-type": "application/json"}
    if settings.expo_access_token.strip():
        headers["authorization"] = f"Bearer {settings.expo_access_token.strip()}"

    async with httpx.AsyncClient(timeout=10.0) as http:
        resp = await http.post(settings.expo_push_url, json=messages, headers=headers)

    status = "sent"
    last_error: str | None = None
    if resp.status_code >= 400:
        status = "failed"
        last_error = f"HTTP {resp.status_code}"
        log.error("Expo push failed (HTTP %s)", resp.status_code)
    else:
        # Expo returns a ticket per message, in order. Clean up dead tokens.
        try:
            tickets = (resp.json() or {}).get("data") or []
        except ValueError:
            tickets = []
        errors = 0
        for token_row, ticket in zip(tokens, tickets, strict=False):
            if not isinstance(ticket, dict) or ticket.get("status") != "error":
                continue
            errors += 1
            details = ticket.get("details") or {}
            if details.get("error") == "DeviceNotRegistered":
                # Invalid-token cleanup: the device uninstalled / token rotated.
                await session.delete(token_row)
        if errors:
            status = "sent" if errors < len(tickets) else "failed"
            last_error = f"{errors}/{len(tickets)} tokens rejected"

    session.add(
        NotificationDeliveryAttempt(
            notification_id=notification_id,
            channel=_CHANNEL,
            status=status,
            attempts=1,
            last_error=last_error,
        )
    )
    await session.flush()
