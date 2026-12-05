"""Request dependencies: resolve the current admin and enforce access.

The role/status is ALWAYS re-resolved from the database here — never trusted
from the JWT (which carries only the user id) or from the client.
"""

from __future__ import annotations

import hmac
import uuid
from dataclasses import dataclass

from fastapi import Depends, Header, Request
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.constants import AdminStatus, Role
from app.core.errors import ForbiddenError, UnauthorizedError
from app.core.security import ACCESS, decode_token
from app.db.session import get_session
from app.models.admin_user import AdminUser

# auto_error=False so we raise our own standard-envelope 401s.
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login", auto_error=False)


@dataclass
class CurrentAdmin:
    id: str
    email: str
    full_name: str | None
    role: str
    status: str


async def get_current_admin(
    request: Request,
    token: str | None = Depends(oauth2_scheme),
    session: AsyncSession = Depends(get_session),
) -> CurrentAdmin:
    if not token:
        raise UnauthorizedError()

    claims = decode_token(token, expected_type=ACCESS)
    if not claims or "sub" not in claims:
        raise UnauthorizedError("Invalid or expired token")

    try:
        admin_id = uuid.UUID(str(claims["sub"]))
    except (ValueError, TypeError):
        raise UnauthorizedError("Invalid token subject") from None

    admin = (
        await session.execute(select(AdminUser).where(AdminUser.id == admin_id))
    ).scalar_one_or_none()
    if admin is None:
        raise UnauthorizedError("Account not found")
    if admin.status != AdminStatus.ACTIVE:
        raise ForbiddenError(f"Account is {admin.status}")

    return CurrentAdmin(
        id=str(admin.id),
        email=admin.email,
        full_name=admin.full_name,
        role=admin.role,
        status=admin.status,
    )


def require_admin(admin: CurrentAdmin = Depends(get_current_admin)) -> CurrentAdmin:
    """Deny-by-default: only an active admin may reach protected routes."""
    if admin.role != Role.ADMIN:
        raise ForbiddenError()
    return admin


@dataclass
class ReleaseRegistrant:
    """Who registered a CI build: a full admin, or the scoped CI release token."""

    actor_id: str | None
    actor_email: str
    via: str  # "admin" | "release_token"


async def require_release_registrant(
    request: Request,
    x_release_token: str | None = Header(default=None),
    token: str | None = Depends(oauth2_scheme),
    session: AsyncSession = Depends(get_session),
) -> ReleaseRegistrant:
    """Authorize the CI release-registration hook (draft builds only).

    Accepts EITHER a scoped, revocable release token (the ``X-Release-Token``
    header, compared in constant time against ``RELEASE_REGISTRATION_TOKEN``) OR
    a full admin JWT. The token is the preferred CI credential: it is narrowly
    scoped to this one draft-only endpoint and is revoked by rotating the env
    var, so CI never needs a personal, expiring admin session token. When
    ``RELEASE_REGISTRATION_TOKEN`` is unset the token path is disabled and only
    an admin JWT works — identical to today's behaviour (no regression)."""
    secret = settings.release_registration_token
    if x_release_token and secret and hmac.compare_digest(x_release_token, secret):
        return ReleaseRegistrant(
            actor_id=None,
            actor_email="ci-release-bot@panditjiexpress.in",
            via="release_token",
        )
    admin = await get_current_admin(request, token=token, session=session)
    if admin.role != Role.ADMIN:
        raise ForbiddenError()
    return ReleaseRegistrant(actor_id=admin.id, actor_email=admin.email, via="admin")


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"
