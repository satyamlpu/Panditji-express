"""App-update policy, remote config and feature-flag system.

Covers the public app-facing endpoints and the admin publish/rollback/register
lifecycle, plus the pure version-comparison and policy-evaluation logic.
"""

from __future__ import annotations

import pytest
from httpx import AsyncClient

from app.services.app_update import compare_versions, parse_version


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


async def _make(client: AsyncClient, token: str, **fields) -> dict:
    body = {"app_type": "customer", "platform": "android", "version": "1.0.0"}
    body.update(fields)
    r = await client.post("/api/v1/admin/app-releases", headers=_auth(token), json=body)
    assert r.status_code == 201, r.text
    return r.json()


# ------------------------------- unit: semver ------------------------------ #


@pytest.mark.parametrize(
    "a,b,expected",
    [
        ("1.0.0", "1.0.0", 0),
        ("1.2.0", "1.2", 0),  # trailing-zero equivalence
        ("1.2.0", "1.1.9", 1),
        ("0.9.0", "1.0.0", -1),
        ("2.0.0", "1.9.9", 1),
        (None, "1.0.0", -1),  # unknown client sorts lowest
        ("1.0.1", "1.0.0", 1),
    ],
)
def test_compare_versions(a, b, expected):
    assert compare_versions(a, b) == expected


def test_parse_version_lenient():
    assert parse_version("v1.2.3-beta.1") == (1, 2, 3)
    assert parse_version("") == ()
    assert parse_version("garbage") == ()


# --------------------------- public update policy -------------------------- #


async def test_policy_no_release(client: AsyncClient):
    r = await client.get(
        "/api/v1/public/app-update-policy",
        params={"app_type": "customer", "platform": "android", "version": "1.0.0"},
    )
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["latest_version"] is None
    assert d["update_required"] is False and d["update_available"] is False


async def test_policy_optional_required_and_mandatory(client: AsyncClient, admin_token):
    await _make(
        client,
        admin_token,
        version="1.2.0",
        build_number=12,
        min_supported_version="1.0.0",
        download_url="https://x/customer-1.2.0.apk",
        is_active=True,
    )

    async def policy(version):
        r = await client.get(
            "/api/v1/public/app-update-policy",
            params={"app_type": "customer", "platform": "android", "version": version},
        )
        assert r.status_code == 200, r.text
        return r.json()

    # Newer available, not forced.
    p = await policy("1.1.0")
    assert p["update_available"] is True and p["update_required"] is False
    assert p["latest_version"] == "1.2.0" and p["download_url"].endswith(".apk")

    # Below min-supported → required.
    p = await policy("0.9.0")
    assert p["update_required"] is True

    # Current == latest → nothing.
    p = await policy("1.2.0")
    assert p["update_available"] is False and p["update_required"] is False


async def test_policy_mandatory_release_forces_update(client: AsyncClient, admin_token):
    await _make(
        client,
        admin_token,
        version="1.3.0",
        download_url="https://x/c-1.3.0.apk",
        is_mandatory=True,
        is_active=True,
    )
    r = await client.get(
        "/api/v1/public/app-update-policy",
        params={"app_type": "customer", "platform": "android", "version": "1.2.0"},
    )
    assert r.json()["update_required"] is True


async def test_policy_maintenance(client: AsyncClient, admin_token):
    up = await client.put(
        "/api/v1/admin/app-maintenance/customer",
        headers=_auth(admin_token),
        json={"active": True, "message_en": "Back soon", "message_hi": "जल्द वापस"},
    )
    assert up.status_code == 200, up.text
    r = await client.get(
        "/api/v1/public/app-update-policy",
        params={"app_type": "customer", "platform": "android", "version": "1.0.0"},
    )
    d = r.json()
    assert d["maintenance"] is True and d["maintenance_message"] == "Back soon"


# ------------------------------- app config -------------------------------- #


async def test_app_config_defaults_and_etag_304(client: AsyncClient, admin_token):
    r = await client.get("/api/v1/public/app-config", params={"app_type": "customer"})
    assert r.status_code == 200, r.text
    etag = r.headers.get("ETag")
    assert etag and r.json()["payment_visible"] is True

    r2 = await client.get(
        "/api/v1/public/app-config",
        params={"app_type": "customer"},
        headers={"If-None-Match": etag},
    )
    assert r2.status_code == 304

    # Admin edit bumps version and changes the ETag.
    up = await client.put(
        "/api/v1/admin/app-config/customer",
        headers=_auth(admin_token),
        json={"notice_en": "Festival offer live", "payment_visible": False},
    )
    assert up.status_code == 200 and up.json()["payment_visible"] is False
    r3 = await client.get("/api/v1/public/app-config", params={"app_type": "customer"})
    assert r3.json()["notice_en"] == "Festival offer live"
    assert r3.headers.get("ETag") != etag


# ------------------------------ feature flags ------------------------------ #


async def test_feature_flag_targeting(client: AsyncClient, admin_token):
    up = await client.put(
        "/api/v1/admin/feature-flags/new_tracking_ui",
        headers=_auth(admin_token),
        json={"enabled": True, "platforms": ["android"], "min_version": "1.1.0"},
    )
    assert up.status_code == 200, up.text

    async def flags(platform, version):
        r = await client.get(
            "/api/v1/public/feature-flags",
            params={"app_type": "customer", "platform": platform, "version": version},
        )
        assert r.status_code == 200
        return r.json()["flags"]

    assert (await flags("android", "1.2.0"))["new_tracking_ui"] is True
    assert (await flags("ios", "1.2.0"))["new_tracking_ui"] is False  # platform gate
    assert (await flags("android", "1.0.0"))["new_tracking_ui"] is False  # min_version

    # Kill switch forces OFF even when enabled.
    await client.put(
        "/api/v1/admin/feature-flags/new_tracking_ui",
        headers=_auth(admin_token),
        json={"enabled": True, "kill": True},
    )
    assert (await flags("android", "1.2.0"))["new_tracking_ui"] is False


# --------------------------- publish / rollback ---------------------------- #


async def test_publish_requires_artifact_then_goes_live(client: AsyncClient, admin_token):
    draft = await _make(client, admin_token, version="1.0.0")  # no download_url
    assert draft["status"] == "draft" and draft["is_active"] is False

    bad = await client.post(
        f"/api/v1/admin/app-releases/{draft['id']}/publish", headers=_auth(admin_token)
    )
    assert bad.status_code == 409  # cannot publish without an artifact

    await client.patch(
        f"/api/v1/admin/app-releases/{draft['id']}",
        headers=_auth(admin_token),
        json={"download_url": "https://x/c-1.0.0.apk"},
    )
    ok = await client.post(
        f"/api/v1/admin/app-releases/{draft['id']}/publish", headers=_auth(admin_token)
    )
    assert ok.status_code == 200
    body = ok.json()
    assert body["status"] == "published" and body["is_active"] is True
    assert body["release_date"] is not None

    pub = await client.get("/api/v1/public/app-releases")
    assert any(x["version"] == "1.0.0" for x in pub.json())


async def test_rollback_deactivates_newer(client: AsyncClient, admin_token):
    old = await _make(
        client,
        admin_token,
        version="1.0.0",
        download_url="https://x/c-1.0.0.apk",
        is_active=True,
    )
    await _make(
        client,
        admin_token,
        version="2.0.0",
        download_url="https://x/c-2.0.0.apk",
        is_active=True,
    )
    # Both live → policy sees 2.0.0 as latest.
    p = await client.get(
        "/api/v1/public/app-update-policy",
        params={"app_type": "customer", "platform": "android", "version": "1.0.0"},
    )
    assert p.json()["latest_version"] == "2.0.0"

    rb = await client.post(
        f"/api/v1/admin/app-releases/{old['id']}/rollback", headers=_auth(admin_token)
    )
    assert rb.status_code == 200, rb.text

    p2 = await client.get(
        "/api/v1/public/app-update-policy",
        params={"app_type": "customer", "platform": "android", "version": "1.0.0"},
    )
    assert p2.json()["latest_version"] == "1.0.0"  # newer archived


async def test_register_build_creates_draft(client: AsyncClient, admin_token):
    r = await client.post(
        "/api/v1/admin/app-releases/register-build",
        headers=_auth(admin_token),
        json={
            "app_type": "partner",
            "platform": "android",
            "version": "1.4.0",
            "build_number": 14,
            "runtime_version": "1.4.0",
            "download_url": "https://storage/partner-1.4.0.apk",
            "checksum_sha256": "deadbeef",
            "size_bytes": 54000000,
        },
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "draft" and body["is_active"] is False
    assert body["size_bytes"] == 54000000
    # Not public until published.
    pub = await client.get("/api/v1/public/app-releases")
    assert all(x["version"] != "1.4.0" for x in pub.json())


async def test_publish_rejects_insecure_url(client: AsyncClient, admin_token):
    r = await _make(client, admin_token, version="1.0.0")
    await client.patch(
        f"/api/v1/admin/app-releases/{r['id']}",
        headers=_auth(admin_token),
        json={"download_url": "http://insecure/app.apk"},
    )
    bad = await client.post(
        f"/api/v1/admin/app-releases/{r['id']}/publish", headers=_auth(admin_token)
    )
    assert bad.status_code == 409  # HTTPS required


async def test_register_build_via_scoped_release_token(
    client: AsyncClient, monkeypatch
):
    """CI registers a DRAFT build with the scoped X-Release-Token and no admin
    JWT. A wrong token — or an unset server token — falls back to admin auth and
    is rejected (401). Admin-JWT success is covered by the test above, so this
    proves the scoped path without regressing the old one."""
    from app.core import config

    monkeypatch.setattr(
        config.settings, "release_registration_token", "rel-tok-abc", raising=False
    )
    body = {
        "app_type": "customer",
        "platform": "android",
        "version": "2.0.0",
        "build_number": 20,
        "runtime_version": "2.0.0",
        "download_url": (
            "https://github.com/x/y/releases/download/customer-v2.0.0+20/app.apk"
        ),
        "checksum_sha256": "cafebabe",
        "size_bytes": 60000000,
    }

    # Scoped token → authorized; DRAFT + inactive, so it can never auto-publish.
    r = await client.post(
        "/api/v1/admin/app-releases/register-build",
        headers={"X-Release-Token": "rel-tok-abc"},
        json=body,
    )
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "draft"
    assert r.json()["is_active"] is False

    # Wrong token + no admin JWT → admin fallback → 401.
    r2 = await client.post(
        "/api/v1/admin/app-releases/register-build",
        headers={"X-Release-Token": "nope"},
        json=body,
    )
    assert r2.status_code == 401, r2.text

    # Token unset server-side → token path disabled → still admin-only (401).
    monkeypatch.setattr(
        config.settings, "release_registration_token", "", raising=False
    )
    r3 = await client.post(
        "/api/v1/admin/app-releases/register-build",
        headers={"X-Release-Token": "rel-tok-abc"},
        json=body,
    )
    assert r3.status_code == 401, r3.text
