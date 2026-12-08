"""Self-hosted OTA server — protocol + security tests.

These exercise the serving tier end-to-end over the ASGI app: a pre-signed
manifest/directive is stored, the client fetches it, and we assert the protocol
shape AND that the signature cryptographically verifies against the embedded
certificate (which is exactly what a real expo-updates client checks). Negative
cases prove an incompatible or tampered update is never accepted.

Note: validating against a live expo-updates *client runtime* on a device is a
separate acceptance item (Phase 04 part 9); here we validate the protocol bytes
and the signature math the client performs.
"""

from __future__ import annotations

import json
import uuid

from app.models.ota_update import OtaUpdate
from app.services.ota_signing import (
    asset_hash,
    generate_keypair,
    parse_signature_header,
    sign_string,
    verify_string,
)
from tests.conftest import TestSession

# One keypair + self-signed cert for the whole module (CI holds the real key;
# the backend only ever sees pre-signed bytes, mirrored here).
PRIVATE_PEM, CERT_PEM = generate_keypair("Panditji OTA Test")


def _manifest_json(runtime: str = "1.0.1", asset_bytes: bytes = b"bundle-contents") -> str:
    """A minimal protocol-shaped manifest with one asset carrying its hash."""
    return json.dumps(
        {
            "id": str(uuid.uuid4()),
            "createdAt": "2026-12-07T00:00:00.000Z",
            "runtimeVersion": runtime,
            "launchAsset": {
                "key": "bundle",
                "contentType": "application/javascript",
                "url": "https://github.com/satyamlpu/Panditji-express/releases/download/ota-1/bundle.js",
                "hash": asset_hash(asset_bytes),
            },
            "assets": [],
            "metadata": {},
            "extra": {},
        },
        separators=(",", ":"),
    )


async def _seed(
    *,
    app_type: str = "customer",
    platform: str = "android",
    channel: str = "production",
    runtime: str = "1.0.1",
    kind: str = "manifest",
    rollout: int = 100,
    body: str | None = None,
    status: str = "published",
    is_active: bool = True,
) -> tuple[str, str]:
    """Insert a pre-signed update; return (update_id, signed_body)."""
    if body is None:
        body = _manifest_json(runtime) if kind == "manifest" else json.dumps(
            {"type": "rollBackToEmbedded" if kind == "rollback" else "noUpdateAvailable"},
            separators=(",", ":"),
        )
    sig = sign_string(body, PRIVATE_PEM)
    uid = str(uuid.uuid4())
    row = OtaUpdate(
        app_type=app_type,
        platform=platform,
        channel=channel,
        runtime_version=runtime,
        update_id=uid,
        kind=kind,
        status=status,
        is_active=is_active,
        rollout_percent=rollout,
    )
    if kind == "manifest":
        row.manifest_body = body
        row.manifest_signature = sig
    else:
        row.directive_body = body
        row.directive_signature = sig
    async with TestSession() as s:
        s.add(row)
        await s.commit()
    return uid, body


def _headers(**over) -> dict[str, str]:
    h = {
        "expo-protocol-version": "1",
        "expo-platform": "android",
        "expo-runtime-version": "1.0.1",
        "expo-channel-name": "production",
        "expo-expect-signature": "true",
        "accept": "multipart/mixed",
    }
    h.update(over)
    return h


def _parse_multipart(content: bytes, content_type: str) -> tuple[dict[str, str], str]:
    """Return (part_headers, part_body) for the single part."""
    boundary = content_type.split("boundary=", 1)[1].strip()
    raw = content.decode("utf-8")
    # The part lives between the first boundary and the closing boundary.
    segment = raw.split(f"--{boundary}", 2)[1]
    head, _, body = segment.partition("\r\n\r\n")
    headers: dict[str, str] = {}
    for line in head.strip().splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()
    return headers, body[: body.rfind("\r\n")] if body.endswith("\r\n") else body.rstrip("\r\n")


# --------------------------------------------------------------------------- #
# Happy path                                                                  #
# --------------------------------------------------------------------------- #
async def test_valid_signed_manifest_served_and_verifies(client):
    _, body = await _seed()
    r = await client.get("/api/v1/updates/customer/manifest", headers=_headers())
    assert r.status_code == 200
    assert r.headers["expo-protocol-version"] == "1"
    assert r.headers["expo-sfv-version"] == "0"
    assert r.headers["cache-control"] == "private, max-age=0"
    ct = r.headers["content-type"]
    assert ct.startswith("multipart/mixed; boundary=")

    part_headers, part_body = _parse_multipart(r.content, ct)
    assert part_headers["content-type"].startswith("application/json")
    assert 'name="manifest"' in part_headers["content-disposition"]
    assert part_body == body  # served verbatim

    parsed = parse_signature_header(part_headers["expo-signature"])
    assert parsed["keyid"] == "main"
    assert parsed["alg"] == "rsa-v1_5-sha256"
    # The signature a real client would verify, verifies against the embedded cert.
    assert verify_string(part_body, parsed["sig"], CERT_PEM) is True


# --------------------------------------------------------------------------- #
# Security / isolation                                                        #
# --------------------------------------------------------------------------- #
async def test_invalid_signature_is_rejected_by_client_verification(client):
    await _seed()
    r = await client.get("/api/v1/updates/customer/manifest", headers=_headers())
    ct = r.headers["content-type"]
    part_headers, part_body = _parse_multipart(r.content, ct)
    parsed = parse_signature_header(part_headers["expo-signature"])
    # Flip one char of the signature → client verification must fail.
    tampered = ("A" if parsed["sig"][0] != "A" else "B") + parsed["sig"][1:]
    assert verify_string(part_body, tampered, CERT_PEM) is False


async def test_modified_asset_body_breaks_signature(client):
    await _seed()
    r = await client.get("/api/v1/updates/customer/manifest", headers=_headers())
    ct = r.headers["content-type"]
    part_headers, part_body = _parse_multipart(r.content, ct)
    parsed = parse_signature_header(part_headers["expo-signature"])
    # A man-in-the-middle swaps the asset hash → the signature no longer matches.
    forged = part_body.replace("bundle.js", "evil.js")
    assert forged != part_body
    assert verify_string(forged, parsed["sig"], CERT_PEM) is False


async def test_wrong_runtime_version_gets_no_update(client):
    await _seed(runtime="1.0.1")
    r = await client.get(
        "/api/v1/updates/customer/manifest",
        headers=_headers(**{"expo-runtime-version": "1.0.0"}),
    )
    assert r.status_code == 204


async def test_cross_app_isolation(client):
    # A customer update must never be served to the partner app.
    await _seed(app_type="customer")
    r = await client.get("/api/v1/updates/partner/manifest", headers=_headers())
    assert r.status_code == 204


async def test_channel_isolation(client):
    await _seed(channel="preview")
    r = await client.get(
        "/api/v1/updates/customer/manifest",
        headers=_headers(**{"expo-channel-name": "production"}),
    )
    assert r.status_code == 204


async def test_platform_isolation(client):
    await _seed(platform="ios")
    r = await client.get("/api/v1/updates/customer/manifest", headers=_headers())
    assert r.status_code == 204


async def test_draft_update_not_served(client):
    await _seed(status="draft", is_active=False)
    r = await client.get("/api/v1/updates/customer/manifest", headers=_headers())
    assert r.status_code == 204


# --------------------------------------------------------------------------- #
# Directives                                                                  #
# --------------------------------------------------------------------------- #
async def test_no_update_directive_served_when_only_noop_exists(client):
    await _seed(kind="noUpdateAvailable")
    r = await client.get("/api/v1/updates/customer/manifest", headers=_headers())
    assert r.status_code == 200
    part_headers, body = _parse_multipart(r.content, r.headers["content-type"])
    assert 'name="directive"' in part_headers["content-disposition"]
    assert json.loads(body)["type"] == "noUpdateAvailable"


async def test_rollback_directive_overrides_manifest(client):
    await _seed(kind="manifest")
    await _seed(kind="rollback")
    r = await client.get("/api/v1/updates/customer/manifest", headers=_headers())
    assert r.status_code == 200
    part_headers, body = _parse_multipart(r.content, r.headers["content-type"])
    assert 'name="directive"' in part_headers["content-disposition"]
    assert json.loads(body)["type"] == "rollBackToEmbedded"


# --------------------------------------------------------------------------- #
# Staged rollout                                                              #
# --------------------------------------------------------------------------- #
async def test_zero_percent_rollout_excludes_install(client):
    await _seed(rollout=0)
    r = await client.get(
        "/api/v1/updates/customer/manifest",
        headers=_headers(**{"pje-install-id": "device-abc"}),
    )
    assert r.status_code == 204


async def test_full_rollout_included_without_install_id(client):
    await _seed(rollout=100)
    r = await client.get("/api/v1/updates/customer/manifest", headers=_headers())
    assert r.status_code == 200


# --------------------------------------------------------------------------- #
# Protocol violations                                                         #
# --------------------------------------------------------------------------- #
async def test_unknown_app_type_404(client):
    r = await client.get("/api/v1/updates/bogus/manifest", headers=_headers())
    assert r.status_code == 404


async def test_missing_platform_400(client):
    h = _headers()
    h.pop("expo-platform")
    r = await client.get("/api/v1/updates/customer/manifest", headers=h)
    assert r.status_code == 400


async def test_missing_runtime_400(client):
    h = _headers()
    h.pop("expo-runtime-version")
    r = await client.get("/api/v1/updates/customer/manifest", headers=h)
    assert r.status_code == 400


async def test_unsupported_protocol_version_400(client):
    r = await client.get(
        "/api/v1/updates/customer/manifest",
        headers=_headers(**{"expo-protocol-version": "2"}),
    )
    assert r.status_code == 400


async def test_unacceptable_accept_header_406(client):
    r = await client.get(
        "/api/v1/updates/customer/manifest",
        headers=_headers(accept="text/html"),
    )
    assert r.status_code == 406


async def test_unmigrated_backend_degrades_to_204(client):
    """When the ota_update table is absent (OTA migration not yet applied on an
    environment), the serve path must return 204 'no update' — NOT 500 — so a
    self-hosted client never breaks on an un-migrated backend. Mirrors the live
    gap found on prod before the OTA chain is applied."""
    from tests.conftest import engine

    # Drop ota_update to simulate the pre-migration state. The autouse _db
    # fixture recreates all tables before the next test, so this is isolated.
    async with engine.begin() as conn:
        await conn.run_sync(OtaUpdate.__table__.drop, checkfirst=True)

    r = await client.get("/api/v1/updates/customer/manifest", headers=_headers())
    assert r.status_code == 204, r.text
