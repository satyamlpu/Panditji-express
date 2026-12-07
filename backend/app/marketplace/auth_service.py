"""Refresh-token rotation for marketplace principals (customer / pandit).

Mirrors the admin ``auth_service`` but for the two phone+OTP principal kinds.
The access token is short-lived (``access_token_expire_minutes``, 15m); the
refresh token lets the mobile apps renew it silently instead of logging the user
out. Refresh tokens are persisted by ``jti`` so they can be rotated and revoked:
a presented refresh token is valid only if its jti exists, is not revoked, and
has not expired, and the principal it names still exists and is not suspended.
On use the presented token is revoked and a fresh pair is issued (rotation); a
reused revoked token is rejected.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import UnauthorizedError
from app.core.security import REFRESH, create_refresh_token, decode_token, new_jti
from app.marketplace.constants import AccountStatus, PanditStatus, Principal
from app.marketplace.models import Customer, MpRefreshToken, Pandit
from app.marketplace.principals import create_principal_token


async def _principal_is_usable(
    session: AsyncSession, principal_id: uuid.UUID, kind: str
) -> bool:
    """Re-validate the principal on every rotation, so a suspended/removed
    account cannot keep minting access tokens from an old refresh token."""
    if kind == Principal.CUSTOMER:
        row = (
            await session.execute(select(Customer).where(Customer.id == principal_id))
        ).scalar_one_or_none()
        return row is not None and row.status == AccountStatus.ACTIVE
    if kind == Principal.PANDIT:
        row = (
            await session.execute(select(Pandit).where(Pandit.id == principal_id))
        ).scalar_one_or_none()
        # A suspended pandit loses access (mirrors get_current_pandit); any other
        # status (draft/pending/approved) may still refresh.
        return row is not None and row.status != PanditStatus.SUSPENDED
    return False


async def issue_principal_tokens(
    session: AsyncSession, principal_id: str, kind: str
) -> tuple[str, str]:
    """Issue a fresh (access, refresh) pair and persist the refresh jti."""
    jti = new_jti()
    refresh, expires = create_refresh_token(str(principal_id), jti)
    session.add(
        MpRefreshToken(
            jti=jti,
            principal_id=uuid.UUID(str(principal_id)),
            principal_kind=kind,
            expires_at=expires,
        )
    )
    await session.flush()
    access = create_principal_token(str(principal_id), kind)
    return access, refresh


async def rotate_principal_refresh_token(
    session: AsyncSession, token: str
) -> tuple[str, str, str, str]:
    """Validate + rotate a refresh token. Returns (access, refresh, kind, id)."""
    claims = decode_token(token, expected_type=REFRESH)
    if not claims or "jti" not in claims or "sub" not in claims:
        raise UnauthorizedError("Invalid refresh token")

    row = (
        await session.execute(
            select(MpRefreshToken).where(MpRefreshToken.jti == claims["jti"])
        )
    ).scalar_one_or_none()

    if row is None or row.revoked:
        raise UnauthorizedError("Refresh token is no longer valid")
    # SQLite (dev/test) returns tz-naive datetimes; treat a naive value as UTC so
    # the comparison is valid on both SQLite and (tz-aware) PostgreSQL.
    expires_at = row.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    if expires_at <= datetime.now(UTC):
        raise UnauthorizedError("Refresh token expired")
    # The token's subject must match the row it was issued for (defence in depth).
    if str(row.principal_id) != str(claims["sub"]):
        raise UnauthorizedError("Refresh token is no longer valid")

    principal_id, principal_kind = row.principal_id, row.principal_kind

    if not await _principal_is_usable(session, principal_id, principal_kind):
        # Revoke so a later retry fails fast too (best-effort; no race concern).
        await session.execute(
            update(MpRefreshToken)
            .where(MpRefreshToken.jti == claims["jti"])
            .values(revoked=True)
            .execution_options(synchronize_session=False)
        )
        await session.flush()
        raise UnauthorizedError("Account unavailable")

    # Rotate atomically: flip revoked False->True as a single conditional UPDATE.
    # Only the transaction that actually performs the flip (rowcount == 1) may
    # issue a fresh pair. Under concurrent refreshes of the SAME token, the
    # second transaction re-reads the now-revoked row (READ COMMITTED on
    # PostgreSQL / serialized writes on SQLite), matches zero rows, and is
    # rejected — so one presented token can never mint two live sessions.
    result = await session.execute(
        update(MpRefreshToken)
        .where(MpRefreshToken.jti == claims["jti"], MpRefreshToken.revoked.is_(False))
        .values(revoked=True)
        .execution_options(synchronize_session=False)
    )
    await session.flush()
    if result.rowcount != 1:
        raise UnauthorizedError("Refresh token is no longer valid")

    access, refresh = await issue_principal_tokens(
        session, str(principal_id), principal_kind
    )
    return access, refresh, principal_kind, str(principal_id)


async def revoke_principal_refresh_token(session: AsyncSession, token: str) -> None:
    """Best-effort revoke (sign-out). Never raises on an unknown/garbage token."""
    claims = decode_token(token, expected_type=REFRESH)
    if not claims or "jti" not in claims:
        return
    row = (
        await session.execute(
            select(MpRefreshToken).where(MpRefreshToken.jti == claims["jti"])
        )
    ).scalar_one_or_none()
    if row is not None and not row.revoked:
        row.revoked = True
        await session.flush()
