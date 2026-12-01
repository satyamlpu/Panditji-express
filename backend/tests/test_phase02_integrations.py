"""Phase 02: gated geo endpoints + guarded Expo push scaffold + config warnings.

No network: the Google Maps and Expo HTTP clients are replaced with fakes.
"""

from __future__ import annotations

import uuid

from httpx import AsyncClient
from sqlalchemy import func, select

from app.core import config
from app.marketplace import geo_maps, notify, push_send
from app.marketplace.models import (
    Customer,
    NotificationDeliveryAttempt,
    PushToken,
)
from tests.conftest import TestSession
from tests.test_marketplace import _auth, _token


# ── Fake httpx client ─────────────────────────────────────────────────────────
class _FakeResp:
    def __init__(self, status_code=200, payload=None):
        self.status_code = status_code
        self._payload = payload if payload is not None else {}

    def json(self):
        return self._payload


class _FakeClient:
    """Async-context fake supporting .get/.post, returning a fixed response."""

    def __init__(self, resp: _FakeResp, record: list | None = None):
        self._resp = resp
        self._record = record if record is not None else []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def get(self, url, **kw):
        self._record.append(("GET", url, kw))
        return self._resp

    async def post(self, url, **kw):
        self._record.append(("POST", url, kw))
        return self._resp


def _patch_client(monkeypatch, module, resp: _FakeResp) -> list:
    record: list = []
    monkeypatch.setattr(
        module.httpx, "AsyncClient", lambda *a, **k: _FakeClient(resp, record)
    )
    return record


# ── Geo endpoints ─────────────────────────────────────────────────────────────
async def test_geocode_requires_auth(client: AsyncClient):
    assert (await client.get("/api/v1/mp/geo/geocode", params={"q": "Kanpur"})).status_code == 401


async def test_geocode_disabled_without_key(client: AsyncClient, monkeypatch):
    monkeypatch.setattr(config.settings, "google_maps_server_key", "", raising=False)
    tok = await _token(client, "+919999960001", "customer")
    res = await client.get(
        "/api/v1/mp/geo/geocode", params={"q": "Kanpur"}, headers=_auth(tok)
    )
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "provider_disabled"


async def test_geocode_enabled(client: AsyncClient, monkeypatch):
    monkeypatch.setattr(config.settings, "google_maps_server_key", "k", raising=False)
    _patch_client(
        monkeypatch,
        geo_maps,
        _FakeResp(
            200,
            {
                "status": "OK",
                "results": [
                    {
                        "formatted_address": "Kanpur, UP, India",
                        "place_id": "abc",
                        "geometry": {"location": {"lat": 26.45, "lng": 80.33}},
                    }
                ],
            },
        ),
    )
    tok = await _token(client, "+919999960002", "customer")
    res = await client.get(
        "/api/v1/mp/geo/geocode", params={"q": "Kanpur"}, headers=_auth(tok)
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["found"] is True
    assert body["result"]["lat"] == 26.45


async def test_route_returns_road_distance_only(client: AsyncClient, monkeypatch):
    monkeypatch.setattr(config.settings, "google_maps_server_key", "k", raising=False)
    _patch_client(
        monkeypatch,
        geo_maps,
        _FakeResp(
            200,
            {
                "status": "OK",
                "rows": [
                    {
                        "elements": [
                            {
                                "status": "OK",
                                "distance": {"value": 5200, "text": "5.2 km"},
                                "duration": {"value": 900, "text": "15 mins"},
                            }
                        ]
                    }
                ],
            },
        ),
    )
    tok = await _token(client, "+919999960003", "pandit")
    res = await client.get(
        "/api/v1/mp/geo/route",
        params={
            "origin_lat": 26.45,
            "origin_lng": 80.33,
            "dest_lat": 26.50,
            "dest_lng": 80.40,
        },
        headers=_auth(tok),
    )
    assert res.status_code == 200, res.text
    route = res.json()["route"]
    assert route["distance_m"] == 5200
    assert route["source"] == "google_distance_matrix"


# ── Push scaffold ──────────────────────────────────────────────────────────────
async def _make_customer() -> uuid.UUID:
    async with TestSession() as s:
        c = Customer(phone="+919999961000", name="Push Tester")
        s.add(c)
        await s.commit()
        return c.id


async def test_push_noop_when_disabled(db_session, monkeypatch):
    # Default PUSH_PROVIDER=none: notifications persist but nothing is sent and
    # no delivery-attempt rows are written.
    monkeypatch.setattr(config.settings, "push_provider", "none", raising=False)
    cid = await _make_customer()
    await notify.notify_customer(
        db_session, cid, kind="test", title="Hi", body="there"
    )
    rows = (
        await db_session.execute(
            select(func.count()).select_from(NotificationDeliveryAttempt)
        )
    ).scalar_one()
    assert rows == 0


async def test_push_expo_sent_and_logged(db_session, monkeypatch):
    monkeypatch.setattr(config.settings, "push_provider", "expo", raising=False)
    cid = await _make_customer()
    db_session.add(
        PushToken(
            token="ExponentPushToken[ok1]",
            principal_kind="customer",
            principal_id=cid,
            platform="ios",
        )
    )
    await db_session.flush()
    _patch_client(monkeypatch, push_send, _FakeResp(200, {"data": [{"status": "ok"}]}))

    await notify.notify_customer(db_session, cid, kind="test", title="Hi", body="there")

    attempt = (
        await db_session.execute(select(NotificationDeliveryAttempt))
    ).scalars().first()
    assert attempt is not None
    assert attempt.channel == "push"
    assert attempt.status == "sent"


async def test_push_expo_cleans_up_dead_token(db_session, monkeypatch):
    monkeypatch.setattr(config.settings, "push_provider", "expo", raising=False)
    cid = await _make_customer()
    db_session.add(
        PushToken(
            token="ExponentPushToken[dead]",
            principal_kind="customer",
            principal_id=cid,
            platform="android",
        )
    )
    await db_session.flush()
    _patch_client(
        monkeypatch,
        push_send,
        _FakeResp(
            200,
            {"data": [{"status": "error", "details": {"error": "DeviceNotRegistered"}}]},
        ),
    )

    await notify.notify_customer(db_session, cid, kind="test", title="Hi", body="bye")

    remaining = (
        await db_session.execute(
            select(func.count())
            .select_from(PushToken)
            .where(PushToken.token == "ExponentPushToken[dead]")
        )
    ).scalar_one()
    assert remaining == 0  # invalid token removed


# ── Config ─────────────────────────────────────────────────────────────────────
def test_new_integration_settings_have_empty_defaults():
    s = config.Settings(_env_file=None)
    assert s.razorpay_webhook_secret == ""
    assert s.google_maps_server_key == ""
    assert s.expo_access_token == ""
    assert s.push_provider == "none"
    # Defaults preserve current behaviour.
    assert s.payment_provider == "mock"


def test_validate_runtime_warns_not_raises_on_missing_optional_creds(monkeypatch, caplog):
    import logging

    s = config.Settings(_env_file=None)
    # A production config with all REQUIRED secrets set but optional integration
    # creds missing must WARN, never raise.
    monkeypatch.setattr(s, "app_env", "production", raising=False)
    monkeypatch.setattr(s, "jwt_secret", "a-real-unique-secret", raising=False)
    monkeypatch.setattr(s, "payment_webhook_secret", "a-real-webhook-secret", raising=False)
    monkeypatch.setattr(s, "revalidate_secret", "a-real-revalidate-secret", raising=False)
    monkeypatch.setattr(s, "otp_provider", "msg91", raising=False)
    monkeypatch.setattr(s, "msg91_auth_key", "x", raising=False)
    monkeypatch.setattr(s, "msg91_sender_id", "x", raising=False)
    monkeypatch.setattr(s, "msg91_dlt_template_id", "x", raising=False)
    monkeypatch.setattr(s, "payment_provider", "razorpay", raising=False)  # keys unset
    with caplog.at_level(logging.WARNING, logger="panditji.config"):
        s.validate_runtime()  # must not raise
    text = " ".join(r.message for r in caplog.records)
    assert "RAZORPAY" in text
    assert "GOOGLE_MAPS_SERVER_KEY" in text
