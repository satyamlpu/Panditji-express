"""Dual-provider OTP: selection, dev-provider security, MSG91 paths, and the
production fail-closed rules.

The suite runs with OTP_PROVIDER=dev + a wildcard allowlist (conftest). Tests
that need a different posture monkeypatch ``settings`` (auto-restored) or build a
fresh ``Settings`` for the pure config-validation checks.
"""

from __future__ import annotations

import json

import httpx
import pytest
from httpx import AsyncClient

from app.core.config import Settings, settings
from app.marketplace import sms
from app.marketplace.otp_providers import (
    DevOtpProvider,
    HybridOtpProvider,
    Msg91OtpProvider,
    OtpConfigError,
    get_otp_provider,
)

CUST = "customer"


# ── Provider selection ────────────────────────────────────────────────────────
def test_select_dev_provider(monkeypatch):
    monkeypatch.setattr(settings, "otp_provider", "dev")
    monkeypatch.setattr(settings, "app_env", "development")
    assert isinstance(get_otp_provider(), DevOtpProvider)


def test_select_msg91_provider(monkeypatch):
    monkeypatch.setattr(settings, "otp_provider", "msg91")
    assert isinstance(get_otp_provider(), Msg91OtpProvider)


def test_select_unknown_provider_raises(monkeypatch):
    monkeypatch.setattr(settings, "otp_provider", "carrier-pigeon")
    with pytest.raises(OtpConfigError):
        get_otp_provider()


def test_select_dev_forbidden_in_production(monkeypatch):
    monkeypatch.setattr(settings, "otp_provider", "dev")
    monkeypatch.setattr(settings, "app_env", "production")
    with pytest.raises(OtpConfigError):
        get_otp_provider()


# ── DEV provider security ───────────────────────────────────────────────────
async def test_dev_happy_path_echoes_code(client: AsyncClient):
    res = await client.post(
        "/api/v1/mp/auth/otp/request",
        json={"phone": "+919000000001", "kind": CUST},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["provider"] == "dev"
    assert body["dev_code"] == "000000"


async def test_dev_echo_can_be_disabled(client: AsyncClient, monkeypatch):
    monkeypatch.setattr(settings, "dev_otp_echo", False)
    res = await client.post(
        "/api/v1/mp/auth/otp/request",
        json={"phone": "+919000000001", "kind": CUST},
    )
    assert res.status_code == 200
    assert res.json()["dev_code"] is None


async def test_dev_allowlist_rejects_unlisted_number(client: AsyncClient, monkeypatch):
    # Explicit allowlist (not the wildcard) — an unlisted number is refused.
    monkeypatch.setattr(settings, "dev_otp_allowed_numbers", "+919111111111")
    res = await client.post(
        "/api/v1/mp/auth/otp/request",
        json={"phone": "+919222222222", "kind": CUST},
    )
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "otp_not_allowed"


async def test_dev_allowlist_allows_listed_number(client: AsyncClient, monkeypatch):
    monkeypatch.setattr(settings, "dev_otp_allowed_numbers", "+919111111111")
    res = await client.post(
        "/api/v1/mp/auth/otp/request",
        json={"phone": "+919111111111", "kind": CUST},
    )
    assert res.status_code == 200


async def test_dev_missing_code_disables_provider(client: AsyncClient, monkeypatch):
    monkeypatch.setattr(settings, "dev_otp_code", "")
    res = await client.post(
        "/api/v1/mp/auth/otp/request",
        json={"phone": "+919000000001", "kind": CUST},
    )
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "otp_unavailable"


async def test_dev_verify_issues_real_jwt(client: AsyncClient):
    phone = "+919000000050"
    await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": phone, "kind": CUST}
    )
    res = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": phone, "kind": CUST, "code": "000000"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["access_token"]
    assert body["kind"] == CUST
    # The JWT is real: it authenticates a protected endpoint.
    me = await client.get(
        "/api/v1/mp/customer/profile",
        headers={"Authorization": f"Bearer {body['access_token']}"},
    )
    assert me.status_code == 200


async def test_dev_single_use(client: AsyncClient):
    phone = "+919000000051"
    await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": phone, "kind": CUST}
    )
    first = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": phone, "kind": CUST, "code": "000000"},
    )
    assert first.status_code == 200
    # Replaying the same (now consumed) code fails.
    second = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": phone, "kind": CUST, "code": "000000"},
    )
    assert second.status_code == 401


async def test_dev_expiry(client: AsyncClient):
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import select

    from app.marketplace.models import OtpCode
    from tests.conftest import TestSession

    phone = "+919000000052"
    await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": phone, "kind": CUST}
    )
    # Force the persisted OTP into the past, then confirm verification refuses it.
    async with TestSession() as s:
        row = (
            await s.execute(select(OtpCode).where(OtpCode.phone == phone))
        ).scalars().first()
        row.expires_at = datetime.now(UTC) - timedelta(minutes=1)
        await s.commit()
    res = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": phone, "kind": CUST, "code": "000000"},
    )
    assert res.status_code == 401


async def test_dev_attempt_limit(client: AsyncClient, monkeypatch):
    monkeypatch.setattr(settings, "otp_max_verify_attempts", 2)
    phone = "+919000000053"
    await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": phone, "kind": CUST}
    )
    for _ in range(2):
        bad = await client.post(
            "/api/v1/mp/auth/otp/verify",
            json={"phone": phone, "kind": CUST, "code": "999999"},
        )
        assert bad.status_code == 401
    # Cap reached: even the correct code is now refused.
    good = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": phone, "kind": CUST, "code": "000000"},
    )
    assert good.status_code == 401


async def test_dev_rate_limit(client: AsyncClient):
    phone = "+919000000054"
    for _ in range(5):
        ok = await client.post(
            "/api/v1/mp/auth/otp/request", json={"phone": phone, "kind": CUST}
        )
        assert ok.status_code == 200
    blocked = await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": phone, "kind": CUST}
    )
    assert blocked.status_code == 429


async def test_dev_resend(client: AsyncClient):
    phone = "+919000000055"
    res = await client.post(
        "/api/v1/mp/auth/otp/resend", json={"phone": phone, "kind": CUST}
    )
    assert res.status_code == 200
    assert res.json()["dev_code"] == "000000"


# ── MSG91 provider (HTTP mocked) ──────────────────────────────────────────────
class _Msg91Mock:
    """Routes app.marketplace.sms's httpx client to an in-memory handler and
    captures the OTP code MSG91 would have delivered."""

    def __init__(self, monkeypatch, *, body: dict, status_code: int = 200):
        self.captured_codes: list[str] = []
        self._body = body
        self._status = status_code

        def handler(request: httpx.Request) -> httpx.Response:
            payload = json.loads(request.content)
            self.captured_codes.append(payload["recipients"][0]["otp"])
            return httpx.Response(self._status, json=self._body)

        transport = httpx.MockTransport(handler)
        real_client = httpx.AsyncClient

        def factory(*args, **kwargs):
            kwargs["transport"] = transport
            return real_client(*args, **kwargs)

        monkeypatch.setattr(sms.httpx, "AsyncClient", factory)


def _use_msg91(monkeypatch):
    monkeypatch.setattr(settings, "otp_provider", "msg91")
    monkeypatch.setattr(settings, "sms_provider", "msg91")
    monkeypatch.setattr(settings, "msg91_auth_key", "test-authkey")
    monkeypatch.setattr(settings, "msg91_sender_id", "PJEXPR")
    monkeypatch.setattr(settings, "msg91_dlt_template_id", "tmpl-123")


async def test_msg91_request_delivers_and_hides_code(client: AsyncClient, monkeypatch):
    _use_msg91(monkeypatch)
    mock = _Msg91Mock(monkeypatch, body={"type": "success", "message": "ok"})
    res = await client.post(
        "/api/v1/mp/auth/otp/request",
        json={"phone": "+919333333301", "kind": CUST},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["provider"] == "msg91"
    assert body["dev_code"] is None  # never echoed in prod provider
    assert len(mock.captured_codes) == 1  # actually dispatched


async def test_msg91_verify_full_flow(client: AsyncClient, monkeypatch):
    _use_msg91(monkeypatch)
    mock = _Msg91Mock(monkeypatch, body={"type": "success"})
    phone = "+919333333302"
    await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": phone, "kind": CUST}
    )
    code = mock.captured_codes[-1]
    res = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": phone, "kind": CUST, "code": code},
    )
    assert res.status_code == 200
    assert res.json()["access_token"]


async def test_msg91_resend_new_code_verifies(client: AsyncClient, monkeypatch):
    _use_msg91(monkeypatch)
    mock = _Msg91Mock(monkeypatch, body={"type": "success"})
    phone = "+919333333303"
    await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": phone, "kind": CUST}
    )
    await client.post(
        "/api/v1/mp/auth/otp/resend", json={"phone": phone, "kind": CUST}
    )
    assert len(mock.captured_codes) == 2
    latest = mock.captured_codes[-1]
    res = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": phone, "kind": CUST, "code": latest},
    )
    assert res.status_code == 200


async def test_msg91_logical_error_fails_closed(client: AsyncClient, monkeypatch):
    _use_msg91(monkeypatch)
    # MSG91 returns HTTP 200 with a logical error body — must NOT be "delivered".
    _Msg91Mock(monkeypatch, body={"type": "error", "message": "invalid template"})
    res = await client.post(
        "/api/v1/mp/auth/otp/request",
        json={"phone": "+919333333304", "kind": CUST},
    )
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "otp_unavailable"


async def test_msg91_http_error_fails_closed(client: AsyncClient, monkeypatch):
    _use_msg91(monkeypatch)
    _Msg91Mock(monkeypatch, body={"message": "server error"}, status_code=500)
    res = await client.post(
        "/api/v1/mp/auth/otp/request",
        json={"phone": "+919333333305", "kind": CUST},
    )
    assert res.status_code == 503


async def test_msg91_missing_creds_fails_closed(client: AsyncClient, monkeypatch):
    monkeypatch.setattr(settings, "otp_provider", "msg91")
    monkeypatch.setattr(settings, "msg91_auth_key", "")
    monkeypatch.setattr(settings, "msg91_dlt_template_id", "")
    res = await client.post(
        "/api/v1/mp/auth/otp/request",
        json={"phone": "+919333333306", "kind": CUST},
    )
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "otp_unavailable"


# ── Hybrid provider: live SMS + fixed code for the reviewer allowlist ─────────
# A finite DEV_OTP_ALLOWED_NUMBERS allowlist receives the fixed DEV_OTP_CODE
# (Google Play reviewers); every other number is served a real random code via
# MSG91. Not a universal bypass; fails closed if either path is unconfigured.
def _use_hybrid(monkeypatch, *, allow="+919000012345", code="Rev13wr8"):
    monkeypatch.setattr(settings, "otp_provider", "hybrid")
    monkeypatch.setattr(settings, "sms_provider", "msg91")
    monkeypatch.setattr(settings, "dev_otp_code", code)
    monkeypatch.setattr(settings, "dev_otp_allowed_numbers", allow)
    monkeypatch.setattr(settings, "msg91_auth_key", "test-authkey")
    monkeypatch.setattr(settings, "msg91_sender_id", "PJEXPR")
    monkeypatch.setattr(settings, "msg91_dlt_template_id", "tmpl-123")


def test_select_hybrid_provider(monkeypatch):
    _use_hybrid(monkeypatch)
    assert isinstance(get_otp_provider(), HybridOtpProvider)


def test_select_hybrid_allowed_in_production(monkeypatch):
    # Hybrid is a legitimate production mode (public path is real SMS).
    _use_hybrid(monkeypatch)
    monkeypatch.setattr(settings, "app_env", "production")
    assert isinstance(get_otp_provider(), HybridOtpProvider)


async def test_hybrid_allowlisted_number_gets_fixed_code(client: AsyncClient, monkeypatch):
    _use_hybrid(monkeypatch, allow="+919000012345", code="Rev13wr8")
    phone = "+919000012345"
    r = await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": phone, "kind": CUST}
    )
    assert r.status_code == 200
    assert r.json()["provider"] == "dev"  # routed to the fixed-code path
    # The fixed code verifies end to end (issues a real JWT).
    v = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": phone, "kind": CUST, "code": "Rev13wr8"},
    )
    assert v.status_code == 200 and v.json()["access_token"]


async def test_hybrid_non_allowlisted_number_goes_to_msg91(client: AsyncClient, monkeypatch):
    _use_hybrid(monkeypatch, allow="+919000012345")
    mock = _Msg91Mock(monkeypatch, body={"type": "success"})
    phone = "+919444444401"  # NOT on the allowlist → real SMS
    r = await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": phone, "kind": CUST}
    )
    assert r.status_code == 200
    assert r.json()["provider"] == "msg91"
    assert r.json()["dev_code"] is None  # never the fixed code
    assert len(mock.captured_codes) == 1  # a real random code was dispatched
    # The fixed reviewer code must NOT work for a non-allowlisted number.
    bad = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": phone, "kind": CUST, "code": "Rev13wr8"},
    )
    assert bad.status_code == 401
    # The actually-delivered random code does verify.
    good = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": phone, "kind": CUST, "code": mock.captured_codes[-1]},
    )
    assert good.status_code == 200


async def test_hybrid_fails_closed_without_msg91(client: AsyncClient, monkeypatch):
    # Public path not configured → provider refuses (no silent fixed-code-only).
    _use_hybrid(monkeypatch)
    monkeypatch.setattr(settings, "msg91_auth_key", "")
    monkeypatch.setattr(settings, "msg91_dlt_template_id", "")
    r = await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": "+919000012345", "kind": CUST}
    )
    assert r.status_code == 503
    assert r.json()["error"]["code"] == "otp_unavailable"


async def test_hybrid_fails_closed_without_allowlist(client: AsyncClient, monkeypatch):
    _use_hybrid(monkeypatch)
    monkeypatch.setattr(settings, "dev_otp_allowed_numbers", "")
    r = await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": "+919000012345", "kind": CUST}
    )
    assert r.status_code == 503


def test_prod_hybrid_boots_when_configured():
    _settings(
        otp_provider="hybrid",
        dev_otp_code="Rev13wr8",
        dev_otp_allowed_numbers="+919000012345,+919000012346",
        msg91_auth_key="k",
        msg91_sender_id="s",
        msg91_dlt_template_id="t",
    ).validate_runtime()


def test_prod_hybrid_requires_msg91_creds():
    with pytest.raises(RuntimeError, match="MSG91 credentials missing"):
        _settings(
            otp_provider="hybrid",
            dev_otp_code="Rev13wr8",
            dev_otp_allowed_numbers="+919000012345",
            msg91_auth_key="",
            msg91_sender_id="",
            msg91_dlt_template_id="",
        ).validate_runtime()


def test_prod_hybrid_requires_strong_code_and_allowlist():
    with pytest.raises(RuntimeError, match=r"DEV_OTP_CODE|DEV_OTP_ALLOWED_NUMBERS"):
        _settings(
            otp_provider="hybrid",
            dev_otp_code="123",
            dev_otp_allowed_numbers="",
            msg91_auth_key="k",
            msg91_sender_id="s",
            msg91_dlt_template_id="t",
        ).validate_runtime()


def test_prod_hybrid_rejects_wildcard():
    with pytest.raises(RuntimeError, match="must not contain"):
        _settings(
            otp_provider="hybrid",
            dev_otp_code="Rev13wr8",
            dev_otp_allowed_numbers="*",
            msg91_auth_key="k",
            msg91_sender_id="s",
            msg91_dlt_template_id="t",
        ).validate_runtime()


# ── Production fail-closed config validation ──────────────────────────────────
def _settings(**overrides) -> Settings:
    base = dict(
        app_env="production",
        jwt_secret="a-real-unique-secret-value-32chars-long",
        payment_webhook_secret="a-real-webhook-secret",
        revalidate_secret="a-real-revalidate-secret",
    )
    base.update(overrides)
    return Settings(**base)


def test_prod_rejects_dev_provider():
    with pytest.raises(RuntimeError, match="dev is forbidden in production"):
        _settings(otp_provider="dev").validate_runtime()


def test_prod_msg91_missing_creds_fails_startup():
    with pytest.raises(RuntimeError, match="credentials are missing"):
        _settings(
            otp_provider="msg91",
            msg91_auth_key="",
            msg91_sender_id="",
            msg91_dlt_template_id="",
        ).validate_runtime()


def test_prod_msg91_with_creds_boots():
    # Fully configured prod OTP should not raise on the OTP checks.
    _settings(
        otp_provider="msg91",
        msg91_auth_key="k",
        msg91_sender_id="s",
        msg91_dlt_template_id="t",
    ).validate_runtime()


def test_invalid_provider_value_fails_startup():
    with pytest.raises(RuntimeError, match="OTP_PROVIDER"):
        _settings(otp_provider="nope").validate_runtime()


def test_dev_provider_ok_in_development():
    # No raise in development with a configured dev provider.
    Settings(
        app_env="development",
        otp_provider="dev",
        dev_otp_code="123456",
        dev_otp_allowed_numbers="+919000000001",
    ).validate_runtime()


def test_beta_env_allows_dev_provider():
    # "beta"/"staging" are non-production, so the internal beta backend may run
    # the dev provider. It must NOT be treated as production (no boot refusal).
    s = Settings(
        app_env="beta",
        otp_provider="dev",
        dev_otp_code="123456",
        dev_otp_allowed_numbers="+919000000001",
    )
    assert s.is_production is False
    s.validate_runtime()  # does not raise


# ── Pre-launch mode: authorized DEV OTP on a PRODUCTION backend ──────────────
# The dev provider is normally refused in production. PRELAUNCH_DEV_OTP=enabled
# is an explicit, allowlist-gated opt-in. Default/unset stays fail-closed.
def _prod_prelaunch(monkeypatch, *, allow="+919000012345", code="Prl4Nch8"):
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "otp_provider", "dev")
    monkeypatch.setattr(settings, "prelaunch_dev_otp", "enabled")
    monkeypatch.setattr(settings, "dev_otp_allowed_numbers", allow)
    monkeypatch.setattr(settings, "dev_otp_code", code)


def test_prelaunch_selects_dev_in_production(monkeypatch):
    _prod_prelaunch(monkeypatch)
    assert isinstance(get_otp_provider(), DevOtpProvider)


async def test_prelaunch_allowlisted_number_authenticates(client: AsyncClient, monkeypatch):
    _prod_prelaunch(monkeypatch, allow="+919000012345")
    phone = "+919000012345"
    r = await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": phone, "kind": CUST}
    )
    assert r.status_code == 200
    assert r.json()["provider"] == "dev"
    # Never echo the code in production, even in pre-launch.
    assert r.json()["dev_code"] is None
    v = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": phone, "kind": CUST, "code": "Prl4Nch8"},
    )
    assert v.status_code == 200 and v.json()["access_token"]


async def test_prelaunch_rejects_non_allowlisted_number(client: AsyncClient, monkeypatch):
    # (a) a number outside the allowlist cannot authenticate.
    _prod_prelaunch(monkeypatch, allow="+919000012345")
    r = await client.post(
        "/api/v1/mp/auth/otp/request",
        json={"phone": "+919999999999", "kind": CUST},
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "otp_not_allowed"


async def test_prelaunch_dev_token_cannot_reach_staff_area(client: AsyncClient, monkeypatch):
    # (b) a DEV-OTP session is a customer/pandit principal only — it can never
    # access the staff/admin CMS (which requires an AdminUser login).
    _prod_prelaunch(monkeypatch, allow="+919000012345")
    await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": "+919000012345", "kind": CUST}
    )
    v = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": "+919000012345", "kind": CUST, "code": "Prl4Nch8"},
    )
    token = v.json()["access_token"]
    denied = await client.get(
        "/api/v1/admin/services", headers={"Authorization": f"Bearer {token}"}
    )
    assert denied.status_code == 401


async def test_commercial_mode_rejects_dev(client: AsyncClient, monkeypatch):
    # (c) with OTP_PROVIDER=msg91 the dev provider is not used even if the
    # pre-launch gate happens to be set — the provider is msg91.
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "otp_provider", "msg91")
    monkeypatch.setattr(settings, "prelaunch_dev_otp", "enabled")
    monkeypatch.setattr(settings, "msg91_auth_key", "k")
    monkeypatch.setattr(settings, "msg91_sender_id", "s")
    monkeypatch.setattr(settings, "msg91_dlt_template_id", "t")
    assert isinstance(get_otp_provider(), Msg91OtpProvider)


async def test_commercial_missing_creds_never_falls_back_to_dev(
    client: AsyncClient, monkeypatch
):
    # (d) msg91 selected + creds missing + pre-launch gate set → still fails
    # closed as msg91 (503), NEVER silently uses the dev provider.
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "otp_provider", "msg91")
    monkeypatch.setattr(settings, "prelaunch_dev_otp", "enabled")
    monkeypatch.setattr(settings, "dev_otp_allowed_numbers", "+919000012345")
    monkeypatch.setattr(settings, "dev_otp_code", "Prl4Nch8")
    monkeypatch.setattr(settings, "msg91_auth_key", "")
    monkeypatch.setattr(settings, "msg91_dlt_template_id", "")
    r = await client.post(
        "/api/v1/mp/auth/otp/request",
        json={"phone": "+919000012345", "kind": CUST},
    )
    assert r.status_code == 503
    assert r.json()["error"]["code"] == "otp_unavailable"


async def test_mode_switch_preserves_functionality(client: AsyncClient, monkeypatch):
    # (e) switching dev(prelaunch)→msg91 keeps the SAME flow working end to end.
    # dev prelaunch issues a real JWT:
    _prod_prelaunch(monkeypatch, allow="+919000012345")
    await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": "+919000012345", "kind": CUST}
    )
    v1 = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": "+919000012345", "kind": CUST, "code": "Prl4Nch8"},
    )
    assert v1.status_code == 200 and v1.json()["access_token"]
    # msg91 (mocked) issues a real JWT through the identical endpoints:
    monkeypatch.setattr(settings, "otp_provider", "msg91")
    monkeypatch.setattr(settings, "sms_provider", "msg91")
    monkeypatch.setattr(settings, "msg91_auth_key", "k")
    monkeypatch.setattr(settings, "msg91_sender_id", "s")
    monkeypatch.setattr(settings, "msg91_dlt_template_id", "t")
    mock = _Msg91Mock(monkeypatch, body={"type": "success"})
    phone = "+919000012346"
    await client.post(
        "/api/v1/mp/auth/otp/request", json={"phone": phone, "kind": CUST}
    )
    v2 = await client.post(
        "/api/v1/mp/auth/otp/verify",
        json={"phone": phone, "kind": CUST, "code": mock.captured_codes[-1]},
    )
    assert v2.status_code == 200 and v2.json()["access_token"]


# ── Pre-launch config validation (fresh Settings, production) ────────────────
def test_prod_prelaunch_enabled_boots():
    _settings(
        otp_provider="dev",
        prelaunch_dev_otp="enabled",
        dev_otp_code="Prl4Nch8",
        dev_otp_allowed_numbers="+919000012345,+919000012346",
    ).validate_runtime()


def test_prod_dev_without_gate_still_forbidden():
    with pytest.raises(RuntimeError, match="forbidden in production"):
        _settings(
            otp_provider="dev",
            dev_otp_code="Prl4Nch8",
            dev_otp_allowed_numbers="+919000012345",
        ).validate_runtime()


def test_prod_prelaunch_requires_strong_code():
    with pytest.raises(RuntimeError, match="6 to 8 characters"):
        _settings(
            otp_provider="dev",
            prelaunch_dev_otp="enabled",
            dev_otp_code="123",
            dev_otp_allowed_numbers="+919000012345",
        ).validate_runtime()


def test_prod_prelaunch_rejects_wildcard():
    with pytest.raises(RuntimeError, match="must not contain"):
        _settings(
            otp_provider="dev",
            prelaunch_dev_otp="enabled",
            dev_otp_code="Prl4Nch8",
            dev_otp_allowed_numbers="*",
        ).validate_runtime()


def test_prod_prelaunch_requires_allowlist():
    with pytest.raises(RuntimeError, match="empty"):
        _settings(
            otp_provider="dev",
            prelaunch_dev_otp="enabled",
            dev_otp_code="Prl4Nch8",
            dev_otp_allowed_numbers="",
        ).validate_runtime()


def test_beta_env_requires_explicit_allowlist_not_wildcard():
    # The wildcard "*" is a local/CI convenience; in a shared beta an explicit
    # allowlist must still gate access (no accidental "any number").
    s = Settings(
        app_env="beta",
        otp_provider="dev",
        dev_otp_code="123456",
        dev_otp_allowed_numbers="+919000000001",
    )
    assert s.dev_otp_allows("+919000000001") is True
    assert s.dev_otp_allows("+919999999999") is False
