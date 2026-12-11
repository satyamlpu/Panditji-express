"""Dual-provider OTP architecture.

ONE :class:`OtpProvider` interface (request/send, verify, resend) with the
concrete provider chosen by ``OTP_PROVIDER`` at startup:

* :class:`DevOtpProvider`  — internal testing only. A server-configured secret
  code (``DEV_OTP_CODE``) is accepted for an explicit allowlist of numbers
  (``DEV_OTP_ALLOWED_NUMBERS``). It issues REAL JWTs with REAL DB persistence,
  enforces expiry / attempt-limits / single-use, and is categorically REFUSED
  in production (:func:`get_otp_provider` + ``settings.validate_runtime``).
* :class:`Msg91OtpProvider` — real SMS OTP via MSG91's DLT flow API.

Both apps and the auth routes talk only to this interface, so switching provider
is a backend env change — no mobile rebuild. The factory NEVER silently falls
back from one provider to another: a misconfigured provider raises
:class:`OtpConfigError` (surfaced as 503) rather than degrading to a backdoor.
"""

from __future__ import annotations

import abc
from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.errors import APIError
from app.marketplace.otp import issue_otp, verify_otp
from app.marketplace.sms import send_otp_sms


class OtpConfigError(APIError):
    """The selected provider is misconfigured (missing creds/secret).

    Surfaced as HTTP 503 so a broken deployment fails closed and visibly,
    instead of silently accepting or bypassing OTP.
    """

    def __init__(self, message: str = "OTP service is not configured") -> None:
        super().__init__(message, code="otp_unavailable", status_code=503)


class OtpNotAllowedError(APIError):
    """The number is not authorised for the dev provider's allowlist."""

    def __init__(self, message: str = "This number is not authorised for OTP login") -> None:
        super().__init__(message, code="otp_not_allowed", status_code=403)


@dataclass
class OtpSendResult:
    """Outcome of a send/resend. ``dev_code`` is populated ONLY by the dev
    provider when echo is enabled (never in production, never by MSG91)."""

    sent: bool          # handed to a real delivery channel
    channel: str        # provider name: "dev" | "msg91"
    dev_code: str | None = None


class OtpProvider(abc.ABC):
    """Provider-agnostic OTP contract used by the auth routes."""

    name: str

    @abc.abstractmethod
    async def send(self, session: AsyncSession, phone: str, kind: str) -> OtpSendResult:
        """Issue and deliver an OTP for ``phone``/``kind``."""

    @abc.abstractmethod
    async def resend(self, session: AsyncSession, phone: str, kind: str) -> OtpSendResult:
        """Re-issue and re-deliver an OTP (same persistence + limits)."""

    async def verify(
        self, session: AsyncSession, phone: str, kind: str, code: str
    ) -> bool:
        """Verify a submitted code. Shared across providers: expiry, attempt
        cap and single-use are enforced on the persisted OTP row."""
        return await verify_otp(session, phone, kind, code)


class DevOtpProvider(OtpProvider):
    """Internal-testing provider. Accepts the configured secret code for an
    explicit number allowlist. Refuses to operate without both, and must never
    be selected in production."""

    name = "dev"

    def _guard(self, phone: str) -> None:
        if not settings.dev_otp_allowed_here:
            # Production without the explicit pre-launch gate. Defence in depth;
            # startup validation already blocks this.
            raise OtpConfigError("Dev OTP provider is disabled in production")
        if not settings.dev_otp_code.strip():
            raise OtpConfigError("DEV_OTP_CODE is not set; dev OTP disabled")
        if not settings.dev_otp_allowlist:
            raise OtpConfigError(
                "DEV_OTP_ALLOWED_NUMBERS is empty; no number is authorised"
            )
        if not settings.dev_otp_allows(phone):
            raise OtpNotAllowedError()

    async def send(self, session: AsyncSession, phone: str, kind: str) -> OtpSendResult:
        self._guard(phone)
        # Persist a real OTP row using the configured secret as the code, so
        # expiry / attempt-limit / single-use all apply exactly as in prod.
        code = await issue_otp(session, phone, kind, code=settings.dev_otp_code.strip())
        # Never echo the code in production, even in a pre-launch window.
        echo = settings.dev_otp_echo and not settings.is_production
        return OtpSendResult(
            sent=False,
            channel=self.name,
            dev_code=code if echo else None,
        )

    async def resend(self, session: AsyncSession, phone: str, kind: str) -> OtpSendResult:
        return await self.send(session, phone, kind)


class Msg91OtpProvider(OtpProvider):
    """Production provider. Issues a random code, persists it, and delivers it
    via MSG91's DLT flow API. The code is never returned to the client."""

    name = "msg91"

    def _guard(self) -> None:
        missing = [
            n
            for n, v in (
                ("MSG91_AUTH_KEY", settings.msg91_auth_key),
                ("MSG91_SENDER_ID", settings.msg91_sender_id),
                ("MSG91_DLT_TEMPLATE_ID", settings.msg91_dlt_template_id),
            )
            if not v.strip()
        ]
        if missing:
            raise OtpConfigError(
                "MSG91 is not configured (missing: " + ", ".join(missing) + ")"
            )

    async def send(self, session: AsyncSession, phone: str, kind: str) -> OtpSendResult:
        self._guard()
        code = await issue_otp(session, phone, kind)
        sent = await send_otp_sms(phone, code)
        if not sent:
            # Delivery failed — fail closed. Do NOT echo the code. The persisted
            # OTP simply expires unused; the client sees a clear provider error.
            raise OtpConfigError("Could not deliver OTP via SMS. Please try again.")
        return OtpSendResult(sent=True, channel=self.name, dev_code=None)

    async def resend(self, session: AsyncSession, phone: str, kind: str) -> OtpSendResult:
        return await self.send(session, phone, kind)


class HybridOtpProvider(OtpProvider):
    """Live SMS for the public + a fixed code for a finite reviewer allowlist.

    A number on the explicit ``DEV_OTP_ALLOWED_NUMBERS`` allowlist is served the
    server-held ``DEV_OTP_CODE`` (so a Google Play reviewer can sign in without a
    real SIM); EVERY other number is served a real random code via MSG91. This is
    the post-launch mode that keeps reviewer access working alongside live SMS.

    It is NOT a universal bypass: only the finite allowlist gets the fixed code,
    the code is a server secret (never shipped in a bundle, never echoed in
    production), and the provider refuses to operate unless BOTH paths are
    configured — so it fails closed, never silently degrading to a backdoor.
    """

    name = "hybrid"

    def __init__(self) -> None:
        self._msg91 = Msg91OtpProvider()

    def _guard(self) -> None:
        if not settings.dev_otp_code.strip():
            raise OtpConfigError("DEV_OTP_CODE is not set; hybrid OTP disabled")
        if not settings.dev_otp_allowlist:
            raise OtpConfigError(
                "DEV_OTP_ALLOWED_NUMBERS is empty; no reviewer number is authorised"
            )
        # The public path must be a working real-SMS channel — fail closed.
        self._msg91._guard()

    async def send(self, session: AsyncSession, phone: str, kind: str) -> OtpSendResult:
        self._guard()
        if settings.dev_otp_allows(phone):
            # Reviewer allowlist → fixed server code, persisted as a real OTP row
            # (expiry / attempt-limit / single-use all apply). Never echoed in prod.
            code = await issue_otp(
                session, phone, kind, code=settings.dev_otp_code.strip()
            )
            echo = settings.dev_otp_echo and not settings.is_production
            return OtpSendResult(
                sent=False, channel="dev", dev_code=code if echo else None
            )
        # Everyone else → real random code over MSG91.
        return await self._msg91.send(session, phone, kind)

    async def resend(self, session: AsyncSession, phone: str, kind: str) -> OtpSendResult:
        return await self.send(session, phone, kind)


def get_otp_provider() -> OtpProvider:
    """Resolve the configured provider. Raises on an unknown/forbidden value —
    never falls back to a different provider."""
    name = (settings.otp_provider or "").strip().lower()
    if name == "dev":
        if settings.is_production and not settings.prelaunch_dev_otp_enabled:
            raise OtpConfigError("OTP_PROVIDER=dev is forbidden in production")
        return DevOtpProvider()
    if name == "msg91":
        return Msg91OtpProvider()
    if name == "hybrid":
        # Allowed in production: the public path is real MSG91 SMS and only the
        # explicit allowlist receives the fixed code. Safety (strong code,
        # non-empty allowlist, no wildcard, MSG91 creds) is enforced at startup
        # by settings.validate_runtime() and per-request by HybridOtpProvider.
        return HybridOtpProvider()
    raise OtpConfigError(f"Unknown OTP_PROVIDER={settings.otp_provider!r}")
