"""Admin: mobile remote-config, feature flags and maintenance mode.

Reuses the existing ``setting`` key/value table (no duplicate infrastructure)
under namespaced keys managed by ``app.services.app_update``. Every write is
staff-gated and audited. These toggle *visibility/config* only — never
authorization, which stays server-authoritative on each feature's own endpoint.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentAdmin, client_ip, require_admin
from app.core.constants import Audit
from app.core.errors import NotFoundError
from app.db.session import get_session
from app.models.setting import Setting
from app.schemas.app_config import (
    AppConfig,
    AppConfigUpdate,
    FeatureFlag,
    MaintenanceState,
)
from app.schemas.common import MessageResponse
from app.services import app_update
from app.services.audit import audit

router = APIRouter(
    prefix="/api/v1/admin",
    tags=["admin:app-config"],
    dependencies=[Depends(require_admin)],
)

_APP_TYPES = ("customer", "partner")


async def _upsert(session: AsyncSession, key: str, value) -> None:
    row = (await session.execute(select(Setting).where(Setting.key == key))).scalar_one_or_none()
    if row is None:
        session.add(Setting(key=key, value=value))
    else:
        row.value = value
    await session.flush()


def _check_app_type(app_type: str) -> None:
    if app_type not in _APP_TYPES:
        raise NotFoundError("Unknown app_type")


# ------------------------------- remote config ----------------------------- #


@router.get("/app-config/{app_type}", response_model=AppConfig)
async def get_app_config(
    app_type: str,
    session: AsyncSession = Depends(get_session),
) -> AppConfig:
    _check_app_type(app_type)
    return await app_update.load_app_config(session, app_type)


@router.put("/app-config/{app_type}", response_model=AppConfig)
async def put_app_config(
    app_type: str,
    payload: AppConfigUpdate,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> AppConfig:
    _check_app_type(app_type)
    current = await app_update.load_app_config(session, app_type)
    patch = payload.model_dump(exclude_unset=True)
    merged = current.model_copy(update=patch)
    merged.config_version = current.config_version + 1
    await _upsert(session, app_update.CONFIG_KEY.format(app_type=app_type), merged.model_dump())
    await audit(
        session,
        action=Audit.UPDATE,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="app_config",
        entity_id=app_type,
        ip=client_ip(request),
        meta={"config_version": merged.config_version},
    )
    return merged


# ------------------------------ maintenance -------------------------------- #


@router.get("/app-maintenance/{app_type}", response_model=MaintenanceState)
async def get_maintenance(
    app_type: str,
    session: AsyncSession = Depends(get_session),
) -> MaintenanceState:
    _check_app_type(app_type)
    return await app_update.load_maintenance(session, app_type)


@router.put("/app-maintenance/{app_type}", response_model=MaintenanceState)
async def put_maintenance(
    app_type: str,
    payload: MaintenanceState,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> MaintenanceState:
    _check_app_type(app_type)
    await _upsert(
        session,
        app_update.MAINTENANCE_KEY.format(app_type=app_type),
        payload.model_dump(),
    )
    await audit(
        session,
        action=Audit.UPDATE,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="app_maintenance",
        entity_id=app_type,
        ip=client_ip(request),
        meta={"active": payload.active},
    )
    return payload


# ----------------------------- feature flags ------------------------------- #


@router.get("/feature-flags")
async def list_flags(session: AsyncSession = Depends(get_session)) -> dict:
    flags = await app_update.load_flags(session)
    return {name: f.model_dump() for name, f in flags.items()}


@router.put("/feature-flags/{name}", response_model=FeatureFlag)
async def put_flag(
    name: str,
    payload: FeatureFlag,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> FeatureFlag:
    flags = await app_update.load_flags(session)
    flags[name] = payload
    await _upsert(session, app_update.FLAGS_KEY, {k: v.model_dump() for k, v in flags.items()})
    await audit(
        session,
        action=Audit.UPDATE,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="feature_flag",
        entity_id=name,
        ip=client_ip(request),
        meta={"enabled": payload.enabled, "kill": payload.kill},
    )
    return payload


@router.delete("/feature-flags/{name}", response_model=MessageResponse)
async def delete_flag(
    name: str,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> MessageResponse:
    flags = await app_update.load_flags(session)
    if name not in flags:
        raise NotFoundError("Flag not found")
    del flags[name]
    await _upsert(session, app_update.FLAGS_KEY, {k: v.model_dump() for k, v in flags.items()})
    await audit(
        session,
        action=Audit.DELETE,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="feature_flag",
        entity_id=name,
        ip=client_ip(request),
    )
    return MessageResponse(message="Flag deleted")
