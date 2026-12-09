"""Admin CRUD for mobile app releases (the website /download feed source).

Staff-gated (reuses the admin auth dependency) and fully audited. Never fabricates
download links — a release with no build simply has a null download_url.
"""

from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request
from sqlalchemy import select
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
from app.models.release import AppRelease
from app.schemas.common import MessageResponse
from app.schemas.release import (
    AppReleaseCreate,
    AppReleaseOut,
    AppReleaseUpdate,
    BuildRegister,
)
from app.services import asset_probe
from app.services.app_update import compare_versions
from app.services.audit import audit
from app.services.revalidate import revalidate_tags

# Public download pages (`/download*`) + the in-app policy read the "releases"
# cache tag; invalidate it on every state change so a CRM publish/rollback shows
# on the site immediately, with no redeploy.
_RELEASE_TAGS = ["releases"]

# No router-level auth dependency: every human route below declares
# ``Depends(require_admin)`` explicitly, while ``register-build`` uses the
# narrower ``require_release_registrant`` (admin JWT OR the scoped CI token).
router = APIRouter(
    prefix="/api/v1/admin/app-releases",
    tags=["admin:releases"],
)


def _out(r: AppRelease) -> AppReleaseOut:
    return AppReleaseOut(
        id=str(r.id),
        app_type=r.app_type,
        platform=r.platform,
        channel=r.channel,
        version=r.version,
        build_number=r.build_number,
        download_url=r.download_url,
        checksum_sha256=r.checksum_sha256,
        release_notes=r.release_notes,
        release_notes_hi=r.release_notes_hi,
        min_supported_version=r.min_supported_version,
        is_active=r.is_active,
        status=r.status,
        distribution=r.distribution,
        is_mandatory=r.is_mandatory,
        runtime_version=r.runtime_version,
        min_android=r.min_android,
        size_bytes=r.size_bytes,
        play_store_url=r.play_store_url,
        app_store_url=r.app_store_url,
        artifact_storage_path=r.artifact_storage_path,
        release_date=r.release_date,
        created_at=r.created_at,
    )


async def _load(session: AsyncSession, rid: str) -> AppRelease:
    row = (
        await session.execute(select(AppRelease).where(AppRelease.id == parse_uuid(rid, "Release")))
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Release not found")
    return row


@router.get("", response_model=list[AppReleaseOut])
async def list_releases(
    session: AsyncSession = Depends(get_session),
    app_type: str | None = Query(default=None),
    platform: str | None = Query(default=None),
    _admin: CurrentAdmin = Depends(require_admin),
) -> list[AppReleaseOut]:
    stmt = select(AppRelease)
    if app_type:
        stmt = stmt.where(AppRelease.app_type == app_type)
    if platform:
        stmt = stmt.where(AppRelease.platform == platform)
    stmt = stmt.order_by(AppRelease.created_at.desc())
    rows = (await session.execute(stmt)).scalars().all()
    return [_out(r) for r in rows]


@router.post("", response_model=AppReleaseOut, status_code=201)
async def create_release(
    payload: AppReleaseCreate,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> AppReleaseOut:
    row = AppRelease(**payload.model_dump())
    if row.is_active:
        await _require_reachable_asset(row)
    session.add(row)
    await session.flush()
    await audit(
        session,
        action=Audit.CREATE,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="app_release",
        entity_id=str(row.id),
        ip=client_ip(request),
        meta={"app_type": row.app_type, "platform": row.platform, "version": row.version},
    )
    return _out(row)


@router.patch("/{rid}", response_model=AppReleaseOut)
async def update_release(
    rid: str,
    payload: AppReleaseUpdate,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> AppReleaseOut:
    row = await _load(session, rid)
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(row, k, v)
    if row.is_active:
        await _require_reachable_asset(row)
    await session.flush()
    await audit(
        session,
        action=Audit.UPDATE,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="app_release",
        entity_id=str(row.id),
        ip=client_ip(request),
    )
    return _out(row)


@router.delete("/{rid}", response_model=MessageResponse)
async def delete_release(
    rid: str,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> MessageResponse:
    row = await _load(session, rid)
    await audit(
        session,
        action=Audit.DELETE,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="app_release",
        entity_id=str(row.id),
        ip=client_ip(request),
    )
    await session.delete(row)
    await session.flush()
    return MessageResponse(message="Release deleted")


def _require_trusted_url(row: AppRelease) -> None:
    """A release may only go live with a present, HTTPS download URL — the site
    and the update policy must never hand out a dead or insecure link."""
    if not row.download_url:
        raise APIError(
            "Cannot publish a release with no download_url",
            code="no_artifact",
            status_code=409,
        )
    if not row.download_url.lower().startswith("https://"):
        raise APIError(
            "download_url must be an HTTPS URL",
            code="insecure_url",
            status_code=409,
        )


async def _require_reachable_asset(row: AppRelease) -> None:
    """A release may only go live if its ``download_url`` is PUBLICLY downloadable.

    Root-cause guard against premature activation: without this, a record whose
    GitHub Release is still a draft (asset 404s anonymously) could be published
    and activated, so the /download pages and update policy would hand every
    visitor a dead link. Fail-closed; disable only in dev/test
    (``RELEASE_VERIFY_ASSET_AVAILABILITY=0``).
    """
    if not settings.release_verify_asset_availability:
        return
    ok, detail = await asset_probe.url_publicly_reachable(
        row.download_url, timeout=settings.release_asset_check_timeout_seconds
    )
    if not ok:
        raise APIError(
            f"Cannot activate a release whose artifact is not public: {detail}",
            code="assets_unreachable",
            status_code=409,
        )


async def _transition(
    session: AsyncSession,
    request: Request,
    admin: CurrentAdmin,
    rid: str,
    *,
    status: str,
    is_active: bool,
    action: str,
) -> AppReleaseOut:
    row = await _load(session, rid)
    row.status = status
    row.is_active = is_active
    if status == "published" and row.release_date is None:
        row.release_date = utcnow()
    await session.flush()
    await audit(
        session,
        action=action,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="app_release",
        entity_id=str(row.id),
        ip=client_ip(request),
        meta={"status": status, "version": row.version, "app_type": row.app_type},
    )
    return _out(row)


@router.post("/{rid}/publish", response_model=AppReleaseOut)
async def publish_release(
    rid: str,
    request: Request,
    bg: BackgroundTasks,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> AppReleaseOut:
    """Make a release live (status=published, is_active). A release with no
    ``download_url`` cannot be published — the site must never link a dead URL."""
    row = await _load(session, rid)
    _require_trusted_url(row)
    await _require_reachable_asset(row)
    out = await _transition(
        session,
        request,
        admin,
        rid,
        status="published",
        is_active=True,
        action=Audit.PUBLISH,
    )
    bg.add_task(revalidate_tags, _RELEASE_TAGS)
    return out


@router.post("/{rid}/unpublish", response_model=AppReleaseOut)
async def unpublish_release(
    rid: str,
    request: Request,
    bg: BackgroundTasks,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> AppReleaseOut:
    out = await _transition(
        session,
        request,
        admin,
        rid,
        status="draft",
        is_active=False,
        action=Audit.UNPUBLISH,
    )
    bg.add_task(revalidate_tags, _RELEASE_TAGS)
    return out


@router.post("/{rid}/archive", response_model=AppReleaseOut)
async def archive_release(
    rid: str,
    request: Request,
    bg: BackgroundTasks,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> AppReleaseOut:
    out = await _transition(
        session,
        request,
        admin,
        rid,
        status="archived",
        is_active=False,
        action=Audit.UNPUBLISH,
    )
    bg.add_task(revalidate_tags, _RELEASE_TAGS)
    return out


@router.post("/{rid}/rollback", response_model=AppReleaseOut)
async def rollback_release(
    rid: str,
    request: Request,
    bg: BackgroundTasks,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> AppReleaseOut:
    """Roll the public listing back to a previous compatible release.

    Re-activates the target and deactivates any strictly-newer live release of
    the same (app_type, platform, channel), so the download page + update policy
    resolve to the target as the current build.
    """
    target = await _load(session, rid)
    _require_trusted_url(target)
    await _require_reachable_asset(target)
    peers = (
        (
            await session.execute(
                select(AppRelease).where(
                    AppRelease.app_type == target.app_type,
                    AppRelease.platform == target.platform,
                    AppRelease.channel == target.channel,
                    AppRelease.id != target.id,
                    AppRelease.is_active.is_(True),
                )
            )
        )
        .scalars()
        .all()
    )
    deactivated = 0
    for p in peers:
        if compare_versions(p.version, target.version) > 0:
            p.is_active = False
            p.status = "archived"
            deactivated += 1
    target.is_active = True
    target.status = "published"
    await session.flush()
    await audit(
        session,
        action=Audit.PUBLISH,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="app_release",
        entity_id=str(target.id),
        ip=client_ip(request),
        meta={
            "rollback_to": target.version,
            "deactivated_newer": deactivated,
            "app_type": target.app_type,
            "platform": target.platform,
        },
    )
    bg.add_task(revalidate_tags, _RELEASE_TAGS)
    return _out(target)


@router.post("/register-build", response_model=AppReleaseOut, status_code=201)
async def register_build(
    payload: BuildRegister,
    request: Request,
    registrant: ReleaseRegistrant = Depends(require_release_registrant),
    session: AsyncSession = Depends(get_session),
) -> AppReleaseOut:
    """Register a verified native build as a DRAFT (used by the CI post-build hook).

    Authorized by ``require_release_registrant``: the scoped CI release token
    (preferred) or a full admin JWT. Expects already-verified artifact metadata
    (package id/signing/versionCode are checked in CI before this call). Stored
    as draft+inactive; a human still runs the publish gate. Never auto-publishes.
    """
    row = AppRelease(
        app_type=payload.app_type,
        platform=payload.platform,
        channel=payload.channel,
        distribution=payload.distribution,
        version=payload.version,
        build_number=payload.build_number,
        runtime_version=payload.runtime_version,
        download_url=payload.download_url,
        checksum_sha256=payload.checksum_sha256,
        size_bytes=payload.size_bytes,
        min_supported_version=payload.min_supported_version,
        min_android=payload.min_android,
        release_notes=payload.release_notes,
        release_notes_hi=payload.release_notes_hi,
        status="draft",
        is_active=False,
    )
    session.add(row)
    await session.flush()
    await audit(
        session,
        action=Audit.CREATE,
        actor_id=registrant.actor_id,
        actor_email=registrant.actor_email,
        entity="app_release",
        entity_id=str(row.id),
        ip=client_ip(request),
        meta={
            "source": "ci_build",
            "auth_via": registrant.via,
            "app_type": row.app_type,
            "platform": row.platform,
            "version": row.version,
            "build_number": row.build_number,
        },
    )
    return _out(row)
