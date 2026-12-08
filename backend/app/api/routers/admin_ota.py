"""CRM admin surface for self-hosted OTA updates.

Extends the release-management module with OTA-specific lifecycle, enforcing —
server-side, independently of GitHub environment protection — that:

  * a draft-registration token can NEVER publish (publish/approve require an
    admin JWT; the CI token only reaches ``/register``, which is draft-only);
  * every PRODUCTION publication path is owner-gated and requires a prior owner
    approval (fail-closed when no owner allowlist is configured);
  * nothing goes live unless its stored signature verifies against the public
    certificate embedded in the app;
  * only one manifest is active per (app_type, platform, channel, runtime), so
    publishing resolves simultaneous-publication conflicts.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.admin_util import parse_uuid
from app.api.deps import (
    CurrentAdmin,
    ReleaseRegistrant,
    client_ip,
    require_admin,
    require_release_registrant,
)
from app.core.config import settings
from app.core.constants import Audit
from app.core.errors import APIError, NotFoundError
from app.db.base import utcnow
from app.db.session import get_session
from app.models.audit import AuditLog
from app.models.ota_update import OtaUpdate
from app.schemas.common import MessageResponse
from app.schemas.ota import (
    OtaHealthOut,
    OtaUpdateCreate,
    OtaUpdateOut,
    OtaUpdatePatch,
)
from app.services.audit import audit
from app.services.ota_admin import (
    approval_digest,
    approval_is_current,
    deployment_health,
    is_owner,
    launch_asset_reachable,
    require_owner_for_production,
    require_verified_signature,
    verify_signature,
)

router = APIRouter(prefix="/api/v1/admin/ota-updates", tags=["admin:ota"])


def _out(r: OtaUpdate, *, with_sig: bool = False) -> OtaUpdateOut:
    return OtaUpdateOut(
        id=str(r.id),
        app_type=r.app_type,
        platform=r.platform,
        channel=r.channel,
        runtime_version=r.runtime_version,
        update_id=r.update_id,
        kind=r.kind,
        status=r.status,
        is_active=r.is_active,
        rollout_percent=r.rollout_percent,
        published_at=r.published_at,
        approved_by_email=r.approved_by_email,
        approved_at=r.approved_at,
        signature_keyid=r.signature_keyid,
        signature_alg=r.signature_alg,
        signature_valid=verify_signature(r) if with_sig else None,
        commit_sha=r.commit_sha,
        message=r.message,
        message_hi=r.message_hi,
        created_at=r.created_at,
    )


async def _load(session: AsyncSession, rid: str, *, for_update: bool = False) -> OtaUpdate:
    stmt = select(OtaUpdate).where(OtaUpdate.id == parse_uuid(rid, "OTA update"))
    if for_update:
        # Serialize concurrent publish/approve/rollback on the same row. No-op on
        # SQLite (dev/test); a real lock on PostgreSQL (prod).
        stmt = stmt.with_for_update()
    row = (await session.execute(stmt)).scalar_one_or_none()
    if row is None:
        raise NotFoundError("OTA update not found")
    return row


@router.get("", response_model=list[OtaUpdateOut])
async def list_updates(
    session: AsyncSession = Depends(get_session),
    app_type: str | None = Query(default=None),
    platform: str | None = Query(default=None),
    channel: str | None = Query(default=None),
    kind: str | None = Query(default=None),
    status: str | None = Query(default=None),
    _admin: CurrentAdmin = Depends(require_admin),
) -> list[OtaUpdateOut]:
    stmt = select(OtaUpdate)
    for col, val in (
        (OtaUpdate.app_type, app_type),
        (OtaUpdate.platform, platform),
        (OtaUpdate.channel, channel),
        (OtaUpdate.kind, kind),
        (OtaUpdate.status, status),
    ):
        if val:
            stmt = stmt.where(col == val)
    stmt = stmt.order_by(OtaUpdate.created_at.desc())
    rows = (await session.execute(stmt)).scalars().all()
    return [_out(r, with_sig=True) for r in rows]


@router.get("/health", response_model=OtaHealthOut)
async def ota_health(
    session: AsyncSession = Depends(get_session),
    _admin: CurrentAdmin = Depends(require_admin),
) -> OtaHealthOut:
    return OtaHealthOut(**await deployment_health(session))


@router.post("/register", response_model=OtaUpdateOut, status_code=201)
async def register_update(
    payload: OtaUpdateCreate,
    request: Request,
    registrant: ReleaseRegistrant = Depends(require_release_registrant),
    session: AsyncSession = Depends(get_session),
) -> OtaUpdateOut:
    """Ingest a pre-signed update as a DRAFT (CI post-build hook, or an admin).

    Authorized by the scoped CI release token OR an admin JWT. ALWAYS draft +
    inactive — this path can never publish. The signature is verified on ingest
    so malformed/incorrectly-signed bytes never even persist.
    """
    existing = (
        await session.execute(select(OtaUpdate).where(OtaUpdate.update_id == payload.update_id))
    ).scalar_one_or_none()
    if existing is not None:
        raise APIError(
            "An update with this update_id already exists (immutable id)",
            code="duplicate_update_id",
            status_code=409,
        )

    row = OtaUpdate(
        app_type=payload.app_type,
        platform=payload.platform,
        channel=payload.channel,
        runtime_version=payload.runtime_version,
        update_id=payload.update_id,
        kind=payload.kind,
        rollout_percent=payload.rollout_percent,
        manifest_body=payload.manifest_body,
        manifest_signature=payload.manifest_signature,
        directive_body=payload.directive_body,
        directive_signature=payload.directive_signature,
        signature_keyid=payload.signature_keyid,
        signature_alg=payload.signature_alg,
        commit_sha=payload.commit_sha,
        message=payload.message,
        message_hi=payload.message_hi,
        status="draft",
        is_active=False,
    )
    # Reject bytes that don't verify against the embedded public certificate.
    require_verified_signature(row)

    session.add(row)
    await session.flush()
    await audit(
        session,
        action=Audit.OTA_REGISTER,
        actor_id=registrant.actor_id,
        actor_email=registrant.actor_email,
        entity="ota_update",
        entity_id=str(row.id),
        ip=client_ip(request),
        meta={
            "auth_via": registrant.via,
            "app_type": row.app_type,
            "channel": row.channel,
            "runtime_version": row.runtime_version,
            "kind": row.kind,
            "update_id": row.update_id,
        },
    )
    return _out(row, with_sig=True)


@router.patch("/{rid}", response_model=OtaUpdateOut)
async def patch_update(
    rid: str,
    payload: OtaUpdatePatch,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> OtaUpdateOut:
    row = await _load(session, rid, for_update=True)
    data = payload.model_dump(exclude_unset=True)
    invalidated = False
    if "rollout_percent" in data and data["rollout_percent"] is not None:
        if data["rollout_percent"] != row.rollout_percent and row.approved_at is not None:
            # Rollout is part of the approved content — a change requires
            # renewed owner approval.
            row.approved_by_email = None
            row.approved_at = None
            row.approved_digest = None
            invalidated = True
        row.rollout_percent = data["rollout_percent"]
    if "message" in data:
        row.message = data["message"]
    if "message_hi" in data:
        row.message_hi = data["message_hi"]
    await session.flush()
    await audit(
        session,
        action=Audit.UPDATE,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="ota_update",
        entity_id=str(row.id),
        ip=client_ip(request),
        meta={"rollout_percent": row.rollout_percent, "approval_invalidated": invalidated},
    )
    return _out(row, with_sig=True)


@router.post("/{rid}/approve", response_model=OtaUpdateOut)
async def approve_update(
    rid: str,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> OtaUpdateOut:
    """Record owner approval for an update (required before production publish).

    Owner-gated for production updates; the signature must verify first so an
    owner can never approve bytes the client would reject.
    """
    row = await _load(session, rid, for_update=True)
    require_verified_signature(row)
    if row.channel == "production" and not is_owner(admin.email):
        raise APIError(
            "Only an owner may approve a production OTA update",
            code="owner_required",
            status_code=403,
        )
    row.approved_by_email = admin.email
    row.approved_at = utcnow()
    row.approved_digest = approval_digest(row)  # bind approval to this exact content
    await session.flush()
    await audit(
        session,
        action=Audit.OTA_APPROVE,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="ota_update",
        entity_id=str(row.id),
        ip=client_ip(request),
        meta={"channel": row.channel, "update_id": row.update_id},
    )
    return _out(row, with_sig=True)


async def _deactivate_conflicts(session: AsyncSession, row: OtaUpdate) -> int:
    """Ensure a single active manifest per (app_type, platform, channel, runtime)."""
    peers = (
        (
            await session.execute(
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
    if peers:
        # Flush the deactivation BEFORE the caller activates the new row, so the
        # partial unique index (uq_ota_update_active_target) never sees two active
        # rows for the target within a single transaction's flush. The index
        # remains the backstop for cross-transaction concurrent publishes.
        await session.flush()
    return len(peers)


@router.post("/{rid}/publish", response_model=OtaUpdateOut)
async def publish_update(
    rid: str,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> OtaUpdateOut:
    """Make an update live.

    PRODUCTION: owner-gated AND requires a prior owner approval (fail-closed if
    no owner allowlist). PREVIEW: an admin may publish. In all cases the stored
    signature must verify, and conflicting active manifests for the same target
    are archived so exactly one update is live.
    """
    row = await _load(session, rid, for_update=True)
    require_verified_signature(row)

    if row.channel == "production":
        require_owner_for_production(row.channel, admin.email)
        if row.approved_at is None or not is_owner(row.approved_by_email):
            raise APIError(
                "Production publication requires a prior owner approval",
                code="approval_required",
                status_code=409,
            )
        # Approval is bound to the exact approved content; a material edit after
        # approval makes it stale and requires re-approval.
        if not approval_is_current(row):
            raise APIError(
                "Approval is stale (content changed since approval); re-approve",
                code="approval_stale",
                status_code=409,
            )

    # Verify the signed bundle is actually downloadable BEFORE touching live state.
    # Guards against publishing a manifest whose GitHub Release is still a draft
    # (asset URLs 404) — which would serve clients an un-fetchable update. Checked
    # before _deactivate_conflicts so a failed probe never archives the update
    # that is currently live. Rollback directives carry no launch asset, so this
    # applies only to manifests.
    if row.kind == "manifest" and settings.ota_verify_asset_availability:
        ok, detail = await launch_asset_reachable(
            row.manifest_body, timeout=settings.ota_asset_check_timeout_seconds
        )
        if not ok:
            raise APIError(
                f"Update assets are not publicly available yet: {detail}",
                code="assets_unreachable",
                status_code=409,
            )

    deactivated = 0
    if row.kind == "manifest":
        deactivated = await _deactivate_conflicts(session, row)

    row.status = "published"
    row.is_active = True
    if row.published_at is None:
        row.published_at = utcnow()
    try:
        # The partial unique index uq_ota_update_active_target is the DB-level
        # single-active-release guard: if a concurrent publish won the race for
        # this target, this flush fails with a unique violation. Surface it as a
        # clean 409 rather than a 500; get_session rolls the transaction back.
        await session.flush()
    except IntegrityError as exc:
        raise APIError(
            "Another update is already live for this target; refresh and retry",
            code="active_conflict",
            status_code=409,
        ) from exc
    await audit(
        session,
        action=Audit.OTA_PUBLISH,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="ota_update",
        entity_id=str(row.id),
        ip=client_ip(request),
        meta={
            "channel": row.channel,
            "app_type": row.app_type,
            "runtime_version": row.runtime_version,
            "rollout_percent": row.rollout_percent,
            "deactivated_conflicts": deactivated,
            "update_id": row.update_id,
        },
    )
    return _out(row, with_sig=True)


@router.post("/{rid}/unpublish", response_model=OtaUpdateOut)
async def unpublish_update(
    rid: str,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> OtaUpdateOut:
    row = await _load(session, rid, for_update=True)
    row.is_active = False
    row.status = "draft"
    await session.flush()
    await audit(
        session,
        action=Audit.OTA_UNPUBLISH,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="ota_update",
        entity_id=str(row.id),
        ip=client_ip(request),
        meta={"channel": row.channel, "update_id": row.update_id},
    )
    return _out(row, with_sig=True)


@router.post("/{rid}/rollback", response_model=OtaUpdateOut)
async def rollback_update(
    rid: str,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> OtaUpdateOut:
    """Emergency rollback of a live update.

    Deactivates the target manifest so clients fall back, and activates a
    matching pre-signed ``rollBackToEmbedded`` directive if one exists for the
    same target (so already-updated installs revert to the embedded bundle).
    Reducing exposure, so an admin may act without the owner gate.
    """
    target = await _load(session, rid, for_update=True)
    target.is_active = False
    target.status = "archived"

    directive = (
        await session.execute(
            select(OtaUpdate).where(
                OtaUpdate.app_type == target.app_type,
                OtaUpdate.platform == target.platform,
                OtaUpdate.channel == target.channel,
                OtaUpdate.runtime_version == target.runtime_version,
                OtaUpdate.kind == "rollback",
            )
        )
    ).scalar_one_or_none()
    activated_directive = False
    if directive is not None and verify_signature(directive):
        directive.is_active = True
        directive.status = "published"
        if directive.published_at is None:
            directive.published_at = utcnow()
        activated_directive = True

    await session.flush()
    await audit(
        session,
        action=Audit.OTA_ROLLBACK,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="ota_update",
        entity_id=str(target.id),
        ip=client_ip(request),
        meta={
            "channel": target.channel,
            "app_type": target.app_type,
            "runtime_version": target.runtime_version,
            "activated_rollback_directive": activated_directive,
            "update_id": target.update_id,
        },
    )
    return _out(target, with_sig=True)


@router.delete("/{rid}", response_model=MessageResponse)
async def delete_update(
    rid: str,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> MessageResponse:
    row = await _load(session, rid, for_update=True)
    if row.is_active:
        raise APIError(
            "Cannot delete an active update; unpublish it first",
            code="active_update",
            status_code=409,
        )
    await audit(
        session,
        action=Audit.DELETE,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="ota_update",
        entity_id=str(row.id),
        ip=client_ip(request),
        meta={"update_id": row.update_id},
    )
    await session.delete(row)
    await session.flush()
    return MessageResponse(message="OTA update deleted")


@router.get("/{rid}/history")
async def update_history(
    rid: str,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentAdmin = Depends(require_admin),
) -> list[dict]:
    """Audit trail for one update (register → approve → publish → rollback …)."""
    row = await _load(session, rid)
    logs = (
        (
            await session.execute(
                select(AuditLog)
                .where(AuditLog.entity == "ota_update", AuditLog.entity_id == str(row.id))
                .order_by(AuditLog.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "action": log.action,
            "actor_email": log.actor_email,
            "at": log.created_at.isoformat() if log.created_at else None,
            "meta": log.meta,
            "ip": log.ip,
        }
        for log in logs
    ]
