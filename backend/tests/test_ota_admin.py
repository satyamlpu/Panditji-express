"""CRM OTA management — lifecycle, owner-approval gate and signature checks.

Hermetic: a per-test temp cert dir holds two DISTINCT app certificates whose
private keys the test controls, so signing/verification is exercised for real
(including cross-app isolation) without the production private key.
"""

from __future__ import annotations

import json
import uuid

import pytest_asyncio

from app.core.config import settings
from app.services import ota_admin
from app.services.ota_signing import generate_keypair, sign_string
from tests.conftest import ADMIN_EMAIL

OTHER_OWNER = "someone-else@panditjiexpress.in"


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _manifest(runtime: str = "1.0.1") -> str:
    return json.dumps(
        {
            "id": str(uuid.uuid4()),
            "createdAt": "2026-12-07T00:00:00.000Z",
            "runtimeVersion": runtime,
            "launchAsset": {
                "key": "bundle",
                "contentType": "application/javascript",
                "url": "https://github.com/satyamlpu/Panditji-express/releases/download/ota-1/bundle.js",
                "hash": "abc",
            },
            "assets": [],
            "metadata": {},
            "extra": {},
        },
        separators=(",", ":"),
    )


def _directive(kind: str) -> str:
    t = "rollBackToEmbedded" if kind == "rollback" else "noUpdateAvailable"
    return json.dumps({"type": t}, separators=(",", ":"))


@pytest_asyncio.fixture
async def ota_env(tmp_path, monkeypatch):
    """Two distinct app certs + their private keys; backend points at them."""
    priv_c, cert_c = generate_keypair("customer")
    priv_p, cert_p = generate_keypair("partner")
    (tmp_path / "customer.pem").write_bytes(cert_c)
    (tmp_path / "partner.pem").write_bytes(cert_p)
    monkeypatch.setattr(settings, "ota_cert_dir", str(tmp_path))
    ota_admin._read_cert.cache_clear()
    yield {"customer": priv_c, "partner": priv_p}
    ota_admin._read_cert.cache_clear()


async def _register(
    client,
    token,
    priv,
    *,
    app_type="customer",
    platform="android",
    channel="production",
    runtime="1.0.1",
    kind="manifest",
    rollout=100,
    sign_priv=None,
):
    body = _manifest(runtime) if kind == "manifest" else _directive(kind)
    sig = sign_string(body, sign_priv if sign_priv is not None else priv)
    payload = {
        "app_type": app_type,
        "platform": platform,
        "channel": channel,
        "runtime_version": runtime,
        "update_id": str(uuid.uuid4()),
        "kind": kind,
        "rollout_percent": rollout,
    }
    if kind == "manifest":
        payload["manifest_body"] = body
        payload["manifest_signature"] = sig
    else:
        payload["directive_body"] = body
        payload["directive_signature"] = sig
    return await client.post(
        "/api/v1/admin/ota-updates/register", json=payload, headers=_auth(token)
    )


# --------------------------------------------------------------------------- #
# Ingest + signature verification                                             #
# --------------------------------------------------------------------------- #
async def test_register_rejects_signature_from_wrong_app_key(client, admin_token, ota_env):
    # Sign a customer manifest with the PARTNER key → must not verify.
    r = await _register(
        client,
        admin_token,
        ota_env["customer"],
        app_type="customer",
        sign_priv=ota_env["partner"],
    )
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "bad_signature"


async def test_register_creates_draft_and_verifies(client, admin_token, ota_env):
    r = await _register(client, admin_token, ota_env["customer"], channel="preview")
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "draft"
    assert body["is_active"] is False
    assert body["signature_valid"] is True


async def test_duplicate_update_id_rejected(client, admin_token, ota_env):
    body = _manifest()
    sig = sign_string(body, ota_env["customer"])
    uid = str(uuid.uuid4())
    payload = {
        "app_type": "customer",
        "platform": "android",
        "channel": "preview",
        "runtime_version": "1.0.1",
        "update_id": uid,
        "kind": "manifest",
        "manifest_body": body,
        "manifest_signature": sig,
    }
    r1 = await client.post(
        "/api/v1/admin/ota-updates/register", json=payload, headers=_auth(admin_token)
    )
    assert r1.status_code == 201
    r2 = await client.post(
        "/api/v1/admin/ota-updates/register", json=payload, headers=_auth(admin_token)
    )
    assert r2.status_code == 409
    assert r2.json()["error"]["code"] == "duplicate_update_id"


# --------------------------------------------------------------------------- #
# Owner-approval gate (production)                                            #
# --------------------------------------------------------------------------- #
async def test_preview_publish_by_admin_needs_no_owner(client, admin_token, ota_env, monkeypatch):
    monkeypatch.setattr(settings, "ota_owner_emails", "")  # no owners at all
    r = await _register(client, admin_token, ota_env["customer"], channel="preview")
    rid = r.json()["id"]
    pub = await client.post(f"/api/v1/admin/ota-updates/{rid}/publish", headers=_auth(admin_token))
    assert pub.status_code == 200, pub.text
    assert pub.json()["is_active"] is True


async def test_production_publish_fail_closed_without_owner_config(
    client, admin_token, ota_env, monkeypatch
):
    monkeypatch.setattr(settings, "ota_owner_emails", "")
    r = await _register(client, admin_token, ota_env["customer"], channel="production")
    rid = r.json()["id"]
    pub = await client.post(f"/api/v1/admin/ota-updates/{rid}/publish", headers=_auth(admin_token))
    assert pub.status_code == 409
    assert pub.json()["error"]["code"] == "no_owner_configured"


async def test_non_owner_admin_cannot_approve_production(client, admin_token, ota_env, monkeypatch):
    monkeypatch.setattr(settings, "ota_owner_emails", OTHER_OWNER)  # tester is NOT owner
    r = await _register(client, admin_token, ota_env["customer"], channel="production")
    rid = r.json()["id"]
    appr = await client.post(f"/api/v1/admin/ota-updates/{rid}/approve", headers=_auth(admin_token))
    assert appr.status_code == 403
    assert appr.json()["error"]["code"] == "owner_required"


async def test_production_publish_requires_prior_approval(
    client, admin_token, ota_env, monkeypatch
):
    monkeypatch.setattr(settings, "ota_owner_emails", ADMIN_EMAIL)  # tester IS owner
    r = await _register(client, admin_token, ota_env["customer"], channel="production")
    rid = r.json()["id"]
    # Publish before approval → blocked.
    pub = await client.post(f"/api/v1/admin/ota-updates/{rid}/publish", headers=_auth(admin_token))
    assert pub.status_code == 409
    assert pub.json()["error"]["code"] == "approval_required"
    # Approve (owner) then publish → live.
    appr = await client.post(f"/api/v1/admin/ota-updates/{rid}/approve", headers=_auth(admin_token))
    assert appr.status_code == 200, appr.text
    assert appr.json()["approved_by_email"] == ADMIN_EMAIL
    pub2 = await client.post(f"/api/v1/admin/ota-updates/{rid}/publish", headers=_auth(admin_token))
    assert pub2.status_code == 200, pub2.text
    assert pub2.json()["is_active"] is True


# --------------------------------------------------------------------------- #
# Draft-registration token has NO publication privilege                       #
# --------------------------------------------------------------------------- #
async def test_release_token_can_register_but_never_publish(client, ota_env, monkeypatch):
    monkeypatch.setattr(settings, "release_registration_token", "ci-secret-token")
    body = _manifest()
    sig = sign_string(body, ota_env["customer"])
    uid = str(uuid.uuid4())
    payload = {
        "app_type": "customer",
        "platform": "android",
        "channel": "production",
        "runtime_version": "1.0.1",
        "update_id": uid,
        "kind": "manifest",
        "manifest_body": body,
        "manifest_signature": sig,
    }
    # Register with ONLY the CI token (no admin Bearer) → draft created.
    reg = await client.post(
        "/api/v1/admin/ota-updates/register",
        json=payload,
        headers={"X-Release-Token": "ci-secret-token"},
    )
    assert reg.status_code == 201, reg.text
    rid = reg.json()["id"]
    assert reg.json()["status"] == "draft"
    # The token cannot reach publish/approve (they require an admin JWT).
    for path in ("publish", "approve"):
        resp = await client.post(
            f"/api/v1/admin/ota-updates/{rid}/{path}",
            headers={"X-Release-Token": "ci-secret-token"},
        )
        assert resp.status_code == 401, (path, resp.text)


# --------------------------------------------------------------------------- #
# Conflict / lifecycle                                                        #
# --------------------------------------------------------------------------- #
async def test_publish_archives_prior_active_same_target(client, admin_token, ota_env, monkeypatch):
    monkeypatch.setattr(settings, "ota_owner_emails", ADMIN_EMAIL)
    rids = []
    for _ in range(2):
        r = await _register(client, admin_token, ota_env["customer"], channel="production")
        rid = r.json()["id"]
        await client.post(f"/api/v1/admin/ota-updates/{rid}/approve", headers=_auth(admin_token))
        pub = await client.post(
            f"/api/v1/admin/ota-updates/{rid}/publish", headers=_auth(admin_token)
        )
        assert pub.status_code == 200, pub.text
        rids.append(rid)
    health = (
        await client.get("/api/v1/admin/ota-updates/health", headers=_auth(admin_token))
    ).json()
    assert health["conflicts"] == {}  # exactly one active per target
    assert health["active_targets"] == 1


async def test_rollback_deactivates_manifest_and_activates_directive(
    client, admin_token, ota_env, monkeypatch
):
    monkeypatch.setattr(settings, "ota_owner_emails", "")
    # A live preview manifest.
    rm = await _register(client, admin_token, ota_env["customer"], channel="preview")
    mid = rm.json()["id"]
    await client.post(f"/api/v1/admin/ota-updates/{mid}/publish", headers=_auth(admin_token))
    # A pre-signed rollback directive for the same target (draft).
    await _register(client, admin_token, ota_env["customer"], channel="preview", kind="rollback")
    # Roll back.
    rb = await client.post(f"/api/v1/admin/ota-updates/{mid}/rollback", headers=_auth(admin_token))
    assert rb.status_code == 200
    assert rb.json()["is_active"] is False
    # The serve endpoint now hands the client the rollback directive.
    serve = await client.get(
        "/api/v1/updates/customer/manifest",
        headers={
            "expo-platform": "android",
            "expo-runtime-version": "1.0.1",
            "expo-channel-name": "preview",
            "accept": "multipart/mixed",
        },
    )
    assert serve.status_code == 200
    assert "rollBackToEmbedded" in serve.text


async def test_unpublish_takes_update_offline(client, admin_token, ota_env, monkeypatch):
    monkeypatch.setattr(settings, "ota_owner_emails", "")
    r = await _register(client, admin_token, ota_env["customer"], channel="preview")
    rid = r.json()["id"]
    await client.post(f"/api/v1/admin/ota-updates/{rid}/publish", headers=_auth(admin_token))
    un = await client.post(f"/api/v1/admin/ota-updates/{rid}/unpublish", headers=_auth(admin_token))
    assert un.status_code == 200
    assert un.json()["is_active"] is False


# --------------------------------------------------------------------------- #
# Audit history + filters                                                     #
# --------------------------------------------------------------------------- #
async def test_history_records_full_trail(client, admin_token, ota_env, monkeypatch):
    monkeypatch.setattr(settings, "ota_owner_emails", ADMIN_EMAIL)
    r = await _register(client, admin_token, ota_env["customer"], channel="production")
    rid = r.json()["id"]
    await client.post(f"/api/v1/admin/ota-updates/{rid}/approve", headers=_auth(admin_token))
    await client.post(f"/api/v1/admin/ota-updates/{rid}/publish", headers=_auth(admin_token))
    hist = await client.get(f"/api/v1/admin/ota-updates/{rid}/history", headers=_auth(admin_token))
    assert hist.status_code == 200
    actions = [e["action"] for e in hist.json()]
    assert actions == ["ota.register", "ota.approve", "ota.publish"]


async def test_list_filters_by_channel(client, admin_token, ota_env):
    await _register(client, admin_token, ota_env["customer"], channel="preview")
    await _register(client, admin_token, ota_env["customer"], channel="production")
    rows = (
        await client.get("/api/v1/admin/ota-updates?channel=preview", headers=_auth(admin_token))
    ).json()
    assert len(rows) == 1
    assert rows[0]["channel"] == "preview"


async def test_requires_admin_auth(client, ota_env):
    r = await client.get("/api/v1/admin/ota-updates")
    assert r.status_code == 401


# --------------------------------------------------------------------------- #
# Approval binding — a material edit invalidates approval                      #
# --------------------------------------------------------------------------- #
async def test_editing_rollout_after_approval_requires_reapproval(
    client, admin_token, ota_env, monkeypatch
):
    monkeypatch.setattr(settings, "ota_owner_emails", ADMIN_EMAIL)
    r = await _register(client, admin_token, ota_env["customer"], channel="production")
    rid = r.json()["id"]
    appr = await client.post(f"/api/v1/admin/ota-updates/{rid}/approve", headers=_auth(admin_token))
    assert appr.status_code == 200
    # Change the rollout — part of the approved content → approval cleared.
    patch = await client.patch(
        f"/api/v1/admin/ota-updates/{rid}",
        json={"rollout_percent": 25},
        headers=_auth(admin_token),
    )
    assert patch.status_code == 200
    assert patch.json()["approved_at"] is None
    # Publish now blocked until re-approval.
    pub = await client.post(f"/api/v1/admin/ota-updates/{rid}/publish", headers=_auth(admin_token))
    assert pub.status_code == 409
    assert pub.json()["error"]["code"] == "approval_required"
    # Re-approve → publish succeeds at the new rollout.
    await client.post(f"/api/v1/admin/ota-updates/{rid}/approve", headers=_auth(admin_token))
    pub2 = await client.post(f"/api/v1/admin/ota-updates/{rid}/publish", headers=_auth(admin_token))
    assert pub2.status_code == 200
    assert pub2.json()["rollout_percent"] == 25


async def test_stale_approval_digest_blocks_publish(client, admin_token, ota_env, monkeypatch):
    """If approved content changes by any path that didn't clear approval, the
    digest no longer matches and publish is refused (defense in depth)."""
    import uuid as _uuid

    from sqlalchemy import select

    from app.models.ota_update import OtaUpdate
    from tests.conftest import TestSession

    monkeypatch.setattr(settings, "ota_owner_emails", ADMIN_EMAIL)
    r = await _register(client, admin_token, ota_env["customer"], channel="production")
    rid = r.json()["id"]
    await client.post(f"/api/v1/admin/ota-updates/{rid}/approve", headers=_auth(admin_token))
    # Mutate the row's rollout directly (bypassing the patch that would clear
    # approval), keeping approval fields and the still-valid signature.
    async with TestSession() as s:
        row = (
            await s.execute(select(OtaUpdate).where(OtaUpdate.id == _uuid.UUID(rid)))
        ).scalar_one()
        row.rollout_percent = 7  # not reflected in approved_digest
        await s.commit()
    pub = await client.post(f"/api/v1/admin/ota-updates/{rid}/publish", headers=_auth(admin_token))
    assert pub.status_code == 409
    assert pub.json()["error"]["code"] == "approval_stale"


async def test_release_token_cannot_patch(client, ota_env, monkeypatch):
    monkeypatch.setattr(settings, "release_registration_token", "ci-secret-token")
    body = _manifest()
    sig = sign_string(body, ota_env["customer"])
    payload = {
        "app_type": "customer",
        "platform": "android",
        "channel": "preview",
        "runtime_version": "1.0.1",
        "update_id": str(uuid.uuid4()),
        "kind": "manifest",
        "manifest_body": body,
        "manifest_signature": sig,
    }
    reg = await client.post(
        "/api/v1/admin/ota-updates/register",
        json=payload,
        headers={"X-Release-Token": "ci-secret-token"},
    )
    rid = reg.json()["id"]
    # The CI token cannot edit (patch requires an admin JWT).
    patch = await client.patch(
        f"/api/v1/admin/ota-updates/{rid}",
        json={"rollout_percent": 10},
        headers={"X-Release-Token": "ci-secret-token"},
    )
    assert patch.status_code == 401


# --------------------------------------------------------------------------- #
# Single-active-release invariant — enforced at the DATABASE level            #
# (partial unique index uq_ota_update_active_target). The application-level    #
# _deactivate_conflicts check can race under concurrent publication; the index #
# is the authoritative backstop that guarantees exactly one live update.       #
# --------------------------------------------------------------------------- #
async def _activate_like_publish(update_id: str) -> None:
    """Replay the publish activation path in its own independent session.

    Mirrors the server: lock+archive existing active peers for the target, then
    activate this row. Two of these racing on the same target must not both
    commit — the partial unique index makes the loser fail.
    """
    import asyncio

    from sqlalchemy import select

    from app.models.ota_update import OtaUpdate
    from tests.conftest import TestSession

    async with TestSession() as s:
        row = (
            await s.execute(select(OtaUpdate).where(OtaUpdate.update_id == update_id))
        ).scalar_one()
        peers = (
            (
                await s.execute(
                    select(OtaUpdate)
                    .where(
                        OtaUpdate.app_type == row.app_type,
                        OtaUpdate.platform == row.platform,
                        OtaUpdate.channel == row.channel,
                        OtaUpdate.runtime_version == row.runtime_version,
                        OtaUpdate.kind == "manifest",
                        OtaUpdate.id != row.id,
                        OtaUpdate.is_active.is_(True),
                    )
                    .with_for_update()
                )
            )
            .scalars()
            .all()
        )
        for p in peers:
            p.is_active = False
            p.status = "archived"
        # Tiny yield so both coroutines interleave before either commits.
        await asyncio.sleep(0)
        row.is_active = True
        row.status = "published"
        await s.commit()


async def test_db_rejects_second_active_row_same_target(client, admin_token, ota_env):
    """Direct proof: the DB refuses a second active manifest for one target."""
    from sqlalchemy import select
    from sqlalchemy.exc import IntegrityError

    from app.models.ota_update import OtaUpdate
    from tests.conftest import TestSession

    r1 = await _register(client, admin_token, ota_env["customer"], channel="preview")
    r2 = await _register(client, admin_token, ota_env["customer"], channel="preview")
    u1, u2 = r1.json()["update_id"], r2.json()["update_id"]

    await _activate_like_publish(u1)  # first one goes live

    # Second activation for the SAME target must be rejected by the index.
    raised = False
    try:
        async with TestSession() as s:
            row = (await s.execute(select(OtaUpdate).where(OtaUpdate.update_id == u2))).scalar_one()
            row.is_active = True
            row.status = "published"
            await s.commit()
    except IntegrityError:
        raised = True
    assert raised, "partial unique index did not reject a second active row"


async def test_concurrent_publish_yields_single_active(client, admin_token, ota_env):
    """Under concurrent publication of two drafts to one target, exactly one wins."""
    import asyncio

    from sqlalchemy import func, select
    from sqlalchemy.exc import IntegrityError

    from app.models.ota_update import OtaUpdate
    from tests.conftest import TestSession

    r1 = await _register(client, admin_token, ota_env["customer"], channel="preview")
    r2 = await _register(client, admin_token, ota_env["customer"], channel="preview")
    u1, u2 = r1.json()["update_id"], r2.json()["update_id"]

    results = await asyncio.gather(
        _activate_like_publish(u1),
        _activate_like_publish(u2),
        return_exceptions=True,
    )
    # The single-active invariant holds regardless of interleaving: either the
    # two truly interleaved and the DB rejected the loser with a unique
    # violation, or they serialized and the second deactivated the first before
    # activating. Both paths are valid; only "two active rows" is forbidden.
    # Any raised exception must be the expected IntegrityError, never silent data
    # corruption or an unrelated error.
    for e in results:
        if isinstance(e, Exception):
            assert isinstance(e, IntegrityError), f"unexpected error: {e!r}"

    async with TestSession() as s:
        active = (
            await s.execute(
                select(func.count())
                .select_from(OtaUpdate)
                .where(
                    OtaUpdate.channel == "preview",
                    OtaUpdate.kind == "manifest",
                    OtaUpdate.is_active.is_(True),
                )
            )
        ).scalar_one()
    assert active == 1, f"expected exactly one active update, found {active}"
