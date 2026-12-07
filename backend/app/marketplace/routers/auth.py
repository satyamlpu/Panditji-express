"""Phone + OTP authentication for customers and pandits."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import APIError, UnauthorizedError
from app.core.ratelimit import rate_limit
from app.db.session import get_session
from app.marketplace.auth_service import (
    issue_principal_tokens,
    revoke_principal_refresh_token,
    rotate_principal_refresh_token,
)
from app.marketplace.constants import MpAudit, PanditStatus, Principal
from app.marketplace.models import Customer, Pandit
from app.marketplace.otp_providers import get_otp_provider
from app.marketplace.principals import client_ip
from app.marketplace.schemas import (
    LogoutIn,
    OtpRequest,
    OtpRequestOut,
    OtpResend,
    OtpVerify,
    RefreshIn,
    TokenOut,
)
from app.services.audit import audit

router = APIRouter(prefix="/api/v1/mp/auth", tags=["mp:auth"])

# Request/resend budget: 5 per 10 minutes per (ip, phone).
_OTP_REQUEST_LIMIT = 5
_OTP_REQUEST_WINDOW = 600


async def _rate_limit_otp(ip: str, phone: str) -> None:
    if not await rate_limit(
        f"mp_otp:{ip}:{phone}", _OTP_REQUEST_LIMIT, window_seconds=_OTP_REQUEST_WINDOW
    ):
        raise APIError(
            "Too many OTP requests. Please wait a few minutes.",
            code="rate_limited",
            status_code=429,
        )


async def _issue_and_audit(
    session: AsyncSession, phone: str, kind: str, ip: str, action: str
) -> OtpRequestOut:
    """Provider-agnostic issue + audit shared by request and resend."""
    provider = get_otp_provider()
    result = await provider.send(session, phone, kind)
    await audit(
        session,
        action=action,
        entity=kind,
        entity_id=phone,
        ip=ip,
        meta={"provider": result.channel, "sms_sent": result.sent},
    )
    return OtpRequestOut(
        message="OTP sent.", dev_code=result.dev_code, provider=result.channel
    )


@router.post("/otp/request", response_model=OtpRequestOut)
async def otp_request(
    payload: OtpRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> OtpRequestOut:
    ip = client_ip(request)
    phone = payload.phone.strip()
    await _rate_limit_otp(ip, phone)
    return await _issue_and_audit(
        session, phone, payload.kind, ip, MpAudit.OTP_REQUEST
    )


@router.post("/otp/resend", response_model=OtpRequestOut)
async def otp_resend(
    payload: OtpResend,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> OtpRequestOut:
    ip = client_ip(request)
    phone = payload.phone.strip()
    await _rate_limit_otp(ip, phone)
    return await _issue_and_audit(
        session, phone, payload.kind, ip, MpAudit.OTP_REQUEST
    )


@router.post("/otp/verify", response_model=TokenOut)
async def otp_verify(
    payload: OtpVerify,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> TokenOut:
    phone = payload.phone.strip()
    provider = get_otp_provider()
    ok = await provider.verify(session, phone, payload.kind, payload.code.strip())
    if not ok:
        # Persist the attempt increment BEFORE raising: the 401 makes the request
        # session roll back, which would otherwise discard the bumped `attempts`
        # and defeat the verification-attempt cap. Commit it in its own
        # transaction so the counter survives the error.
        await session.commit()
        raise UnauthorizedError("Invalid or expired OTP")

    if payload.kind == Principal.CUSTOMER:
        row = (
            await session.execute(select(Customer).where(Customer.phone == phone))
        ).scalar_one_or_none()
        if row is None:
            row = Customer(phone=phone, name=payload.name)
            session.add(row)
            await session.flush()
        elif payload.name and not row.name:
            row.name = payload.name
    else:  # pandit
        row = (
            await session.execute(select(Pandit).where(Pandit.phone == phone))
        ).scalar_one_or_none()
        if row is None:
            row = Pandit(phone=phone, name=payload.name, status=PanditStatus.DRAFT)
            session.add(row)
            await session.flush()
        elif payload.name and not row.name:
            row.name = payload.name

    await audit(
        session,
        action=MpAudit.LOGIN,
        actor_id=str(row.id),
        entity=payload.kind,
        entity_id=phone,
        ip=client_ip(request),
    )
    access, refresh = await issue_principal_tokens(session, str(row.id), payload.kind)
    return TokenOut(
        access_token=access, refresh_token=refresh, kind=payload.kind, id=str(row.id)
    )


@router.post("/refresh", response_model=TokenOut)
async def refresh(
    payload: RefreshIn,
    session: AsyncSession = Depends(get_session),
) -> TokenOut:
    """Rotate a refresh token for a fresh (access, refresh) pair.

    The presented refresh token is revoked and replaced; the principal is
    re-validated (a suspended/removed account cannot refresh). Lets the mobile
    apps renew the short-lived access token silently instead of logging out.
    """
    access, new_refresh, kind, principal_id = await rotate_principal_refresh_token(
        session, payload.refresh_token.strip()
    )
    return TokenOut(
        access_token=access, refresh_token=new_refresh, kind=kind, id=principal_id
    )


@router.post("/logout", status_code=204)
async def logout(
    payload: LogoutIn,
    session: AsyncSession = Depends(get_session),
) -> None:
    """Revoke a refresh token on explicit sign-out (best-effort, idempotent)."""
    await revoke_principal_refresh_token(session, payload.refresh_token.strip())
