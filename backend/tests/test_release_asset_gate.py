"""Pre-activation asset-availability gate for native app-release listings.

Publishing/activating an app_release must not go live until its ``download_url``
is actually, publicly downloadable. This is the root-cause guard against
premature CRM activation: a record whose GitHub Release is still a draft (asset
404s for anonymous requests) must not become the active build the /download
pages and update policy hand out. The probe is a read-only HEAD / 1-byte ranged
GET (no credentials, body never streamed through the backend).
"""

from __future__ import annotations

import httpx
from httpx import AsyncClient

from app.core.config import settings
from app.services import asset_probe


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _patch_httpx(monkeypatch, handler):
    orig = httpx.AsyncClient

    def factory(**kwargs):
        kwargs.pop("transport", None)
        return orig(transport=httpx.MockTransport(handler), **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", factory)


_URL = "https://github.com/acme/app/releases/download/customer-v1.0.1+4/app.apk"


# --------------------------------------------------------------------------- #
# The reachability helper itself (no network — httpx MockTransport)           #
# --------------------------------------------------------------------------- #
async def test_helper_ok_on_200(monkeypatch):
    _patch_httpx(monkeypatch, lambda req: httpx.Response(200))
    ok, detail = await asset_probe.url_publicly_reachable(_URL, timeout=2.0)
    assert ok is True and detail == ""


async def test_helper_blocks_draft_release_404(monkeypatch):
    _patch_httpx(monkeypatch, lambda req: httpx.Response(404))
    ok, detail = await asset_probe.url_publicly_reachable(_URL, timeout=2.0)
    assert ok is False
    assert "404" in detail and "draft" in detail.lower()


async def test_helper_falls_back_to_ranged_get_when_head_rejected(monkeypatch):
    def handler(req):
        if req.method == "HEAD":
            return httpx.Response(405)
        assert req.headers.get("Range") == "bytes=0-0"
        return httpx.Response(206)

    _patch_httpx(monkeypatch, handler)
    ok, _ = await asset_probe.url_publicly_reachable(_URL, timeout=2.0)
    assert ok is True


async def test_helper_blocks_missing_url():
    ok, detail = await asset_probe.url_publicly_reachable(None, timeout=2.0)
    assert ok is False and "download_url" in detail


async def test_helper_blocks_host_unreachable(monkeypatch):
    def handler(req):
        raise httpx.ConnectError("boom")

    _patch_httpx(monkeypatch, handler)
    ok, detail = await asset_probe.url_publicly_reachable(_URL, timeout=2.0)
    assert ok is False and "unreachable" in detail


# --------------------------------------------------------------------------- #
# The publish/activate gate on the endpoint                                   #
# --------------------------------------------------------------------------- #
async def _make_draft(client: AsyncClient, admin_token: str) -> str:
    r = await client.post(
        "/api/v1/admin/app-releases",
        headers=_auth(admin_token),
        json={
            "app_type": "customer",
            "platform": "android",
            "channel": "production",
            "version": "1.0.1",
            "build_number": 4,
            "download_url": _URL,
            "checksum_sha256": "deadbeef",
            "is_active": False,
        },
    )
    assert r.status_code == 201, r.text
    assert r.json()["is_active"] is False
    return r.json()["id"]


async def test_publish_blocked_when_asset_unreachable(client, admin_token, monkeypatch):
    rid = await _make_draft(client, admin_token)
    monkeypatch.setattr(settings, "release_verify_asset_availability", True)
    _patch_httpx(monkeypatch, lambda req: httpx.Response(404))

    r = await client.post(f"/api/v1/admin/app-releases/{rid}/publish", headers=_auth(admin_token))
    assert r.status_code == 409, r.text
    assert r.json()["error"]["code"] == "assets_unreachable"

    # unchanged: still draft, still not public
    lst = await client.get("/api/v1/public/app-releases?app_type=customer&platform=android")
    assert all(x["version"] != "1.0.1" or x["build_number"] != 4 for x in lst.json())


async def test_publish_succeeds_when_asset_reachable(client, admin_token, monkeypatch):
    rid = await _make_draft(client, admin_token)
    monkeypatch.setattr(settings, "release_verify_asset_availability", True)
    _patch_httpx(monkeypatch, lambda req: httpx.Response(200))

    r = await client.post(f"/api/v1/admin/app-releases/{rid}/publish", headers=_auth(admin_token))
    assert r.status_code == 200, r.text
    assert r.json()["is_active"] is True and r.json()["status"] == "published"


async def test_patch_activation_blocked_when_asset_unreachable(client, admin_token, monkeypatch):
    rid = await _make_draft(client, admin_token)
    monkeypatch.setattr(settings, "release_verify_asset_availability", True)
    _patch_httpx(monkeypatch, lambda req: httpx.Response(404))

    r = await client.patch(
        f"/api/v1/admin/app-releases/{rid}",
        headers=_auth(admin_token),
        json={"is_active": True},
    )
    assert r.status_code == 409, r.text
    assert r.json()["error"]["code"] == "assets_unreachable"


async def test_gate_disabled_allows_publish_without_probe(client, admin_token, monkeypatch):
    # Default test env has the flag off; publish must not require network.
    rid = await _make_draft(client, admin_token)

    def explode(req):  # pragma: no cover - must never be called when flag is off
        raise AssertionError("probe ran while gate disabled")

    _patch_httpx(monkeypatch, explode)
    r = await client.post(f"/api/v1/admin/app-releases/{rid}/publish", headers=_auth(admin_token))
    assert r.status_code == 200, r.text
    assert r.json()["is_active"] is True
