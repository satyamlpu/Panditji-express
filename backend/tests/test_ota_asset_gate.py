"""Pre-activation asset-availability gate.

Publishing an OTA manifest must not make it live until its signed bundle is
actually downloadable. This catches the "published in the CRM while the GitHub
Release is still a draft" mistake, where the manifest's asset URLs 404 for real
clients. The probe is a read-only HEAD / 1-byte ranged GET (no credentials, no
streaming the bundle through the backend).
"""

from __future__ import annotations

import httpx

from app.core.config import settings
from app.services import ota_admin

# Reuse the signed-manifest helpers from the lifecycle suite. The two-cert
# ``ota_env`` fixture is provided by conftest.py (shared, no import needed).
from tests.test_ota_admin import _auth, _manifest, _register


# --------------------------------------------------------------------------- #
# The reachability helper itself (no network — httpx MockTransport)           #
# --------------------------------------------------------------------------- #
def _patch_httpx(monkeypatch, handler):
    orig = httpx.AsyncClient

    def factory(**kwargs):
        kwargs.pop("transport", None)
        return orig(transport=httpx.MockTransport(handler), **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", factory)


async def test_helper_ok_on_200(monkeypatch):
    _patch_httpx(monkeypatch, lambda req: httpx.Response(200))
    ok, detail = await ota_admin.launch_asset_reachable(_manifest(), timeout=2.0)
    assert ok is True
    assert detail == ""


async def test_helper_blocks_draft_release_404(monkeypatch):
    _patch_httpx(monkeypatch, lambda req: httpx.Response(404))
    ok, detail = await ota_admin.launch_asset_reachable(_manifest(), timeout=2.0)
    assert ok is False
    assert "404" in detail and "draft" in detail.lower()


async def test_helper_falls_back_to_ranged_get_when_head_rejected(monkeypatch):
    def handler(req):
        if req.method == "HEAD":
            return httpx.Response(405)
        assert req.headers.get("Range") == "bytes=0-0"
        return httpx.Response(206)

    _patch_httpx(monkeypatch, handler)
    ok, _ = await ota_admin.launch_asset_reachable(_manifest(), timeout=2.0)
    assert ok is True


async def test_helper_blocks_on_network_error(monkeypatch):
    def handler(req):
        raise httpx.ConnectError("boom")

    _patch_httpx(monkeypatch, handler)
    ok, detail = await ota_admin.launch_asset_reachable(_manifest(), timeout=2.0)
    assert ok is False
    assert "unreachable" in detail.lower()


async def test_helper_blocks_manifest_without_launch_asset():
    ok, detail = await ota_admin.launch_asset_reachable('{"assets":[]}', timeout=2.0)
    assert ok is False
    assert "launchAsset" in detail


# --------------------------------------------------------------------------- #
# The publish endpoint enforces the gate                                      #
# --------------------------------------------------------------------------- #
async def test_publish_blocked_when_assets_unreachable(client, admin_token, ota_env, monkeypatch):
    monkeypatch.setattr(settings, "ota_owner_emails", "")  # preview: no owner gate
    monkeypatch.setattr(settings, "ota_verify_asset_availability", True)

    async def _unreachable(_body, *, timeout):
        return False, "launch asset is not public: HTTP 404 (is the GitHub Release still a draft?)"

    monkeypatch.setattr("app.api.routers.admin_ota.launch_asset_reachable", _unreachable)

    r = await _register(client, admin_token, ota_env["customer"], channel="preview")
    rid = r.json()["id"]
    pub = await client.post(f"/api/v1/admin/ota-updates/{rid}/publish", headers=_auth(admin_token))
    assert pub.status_code == 409, pub.text
    assert pub.json()["error"]["code"] == "assets_unreachable"

    # The update must remain NOT live — a failed probe never activates or archives.
    listing = await client.get("/api/v1/admin/ota-updates?status=draft", headers=_auth(admin_token))
    assert any(u["id"] == rid and not u["is_active"] for u in listing.json())


async def test_publish_succeeds_when_assets_reachable(client, admin_token, ota_env, monkeypatch):
    monkeypatch.setattr(settings, "ota_owner_emails", "")
    monkeypatch.setattr(settings, "ota_verify_asset_availability", True)

    async def _reachable(_body, *, timeout):
        return True, ""

    monkeypatch.setattr("app.api.routers.admin_ota.launch_asset_reachable", _reachable)

    r = await _register(client, admin_token, ota_env["customer"], channel="preview")
    rid = r.json()["id"]
    pub = await client.post(f"/api/v1/admin/ota-updates/{rid}/publish", headers=_auth(admin_token))
    assert pub.status_code == 200, pub.text
    assert pub.json()["is_active"] is True


async def test_rollback_directive_publish_skips_asset_probe(
    client, admin_token, ota_env, monkeypatch
):
    """A rollback directive has no launch asset; the probe must not run (and so
    cannot block an emergency rollback publish)."""
    monkeypatch.setattr(settings, "ota_owner_emails", "")
    monkeypatch.setattr(settings, "ota_verify_asset_availability", True)

    async def _boom(_body, *, timeout):  # would fail if ever called
        raise AssertionError("asset probe must not run for a non-manifest kind")

    monkeypatch.setattr("app.api.routers.admin_ota.launch_asset_reachable", _boom)

    r = await _register(
        client, admin_token, ota_env["customer"], channel="preview", kind="rollback"
    )
    rid = r.json()["id"]
    pub = await client.post(f"/api/v1/admin/ota-updates/{rid}/publish", headers=_auth(admin_token))
    assert pub.status_code == 200, pub.text
    assert pub.json()["is_active"] is True
