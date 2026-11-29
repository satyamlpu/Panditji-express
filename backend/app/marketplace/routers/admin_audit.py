"""Audit-log viewer + Roles & Permissions matrix (governance).

Super-admin-only, read-only windows onto the platform's accountability surface:
- A searchable, filterable, paginated view of the existing append-only
  ``audit_log`` (actor, action, entity, before/after ``meta``, IP, time).
- A static **permissions matrix** that documents which staff role may reach which
  CRM module. It is derived from — and must mirror — the enforced ``require_staff``
  gates in the routers; it does not grant access, it reports it.

Reads here are intentionally **not** themselves audited (a viewer that writes an
audit row on every page would drown the log); only state-changing actions are.
"""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentAdmin
from app.core.pagination import PageParams, page_params
from app.db.session import get_session
from app.marketplace.principals import require_staff
from app.marketplace.repositories import AuditLogRepository
from app.marketplace.schemas import (
    AuditLogList,
    AuditLogRow,
    AuditMetaOut,
    PermissionMatrixOut,
    PermissionRow,
)

router = APIRouter(prefix="/api/v1/mp/admin/audit", tags=["mp:admin-audit"])

# Super-admin only (no extra roles → allowed == {admin}). Sensitive data.
_admin = Depends(require_staff())

# The authorization model, mirroring the enforced require_staff gates across the
# CRM routers. Roles: ops, verification, finance, support, marketing, admin
# (super-admin is implicitly allowed everywhere). Keep in sync with the routers.
_PERMISSIONS: list[tuple[str, tuple[str, ...], str]] = [
    ("Operations dashboard", ("ops",), "Live metrics and operational KPIs."),
    ("Live Operations", ("ops",), "Real-time queues, dispatch health, live map."),
    ("Customers", ("ops", "support"), "Directory, 360 profile, suspend; export super-admin only."),
    ("Partners", ("ops", "verification"), "Directory, 360 profile, earnings (read)."),
    ("KYC & Verification", ("verification",), "Documents, decisions, private file access."),
    ("Bookings & dispatch", ("ops",), "Booking detail, manual reassignment."),
    ("Finance", ("finance",), "Payments, ledger, refunds, payouts."),
    ("Reviews moderation", ("support",), "Hide/unhide reviews."),
    ("Support", ("support",), "Ticket queue, assignment, replies, resolution."),
    ("Audit log", ("admin",), "This viewer — super-admin only."),
    ("Staff & Roles", ("admin",), "Manage staff accounts and role assignment."),
]
_ROLE_ORDER = ("ops", "verification", "finance", "support", "marketing", "admin")


@router.get("", response_model=AuditLogList)
async def list_audit(
    _: CurrentAdmin = _admin,
    session: AsyncSession = Depends(get_session),
    action: str | None = Query(default=None),
    entity: str | None = Query(default=None),
    actor: str | None = Query(default=None),
    q: str | None = Query(default=None, max_length=160),
    date_from: datetime | None = Query(default=None),
    date_to: datetime | None = Query(default=None),
    params: PageParams = Depends(page_params(default_size=50, max_size=200)),
) -> AuditLogList:
    repo = AuditLogRepository(session)
    stmt = repo.search_query(
        action=action,
        entity=entity,
        actor=actor,
        q=q,
        date_from=date_from,
        date_to=date_to,
    )
    rows, total = await repo.paginate(stmt, params)

    return AuditLogList(
        items=[
            AuditLogRow(
                id=str(r.id), action=r.action, actor_email=r.actor_email,
                entity=r.entity, entity_id=r.entity_id, ip=r.ip, meta=r.meta,
                created_at=r.created_at,
            )
            for r in rows
        ],
        total=total, page=params.page, page_size=params.page_size,
    )


@router.get("/meta", response_model=AuditMetaOut)
async def audit_meta(
    _: CurrentAdmin = _admin, session: AsyncSession = Depends(get_session)
) -> AuditMetaOut:
    repo = AuditLogRepository(session)
    return AuditMetaOut(
        actions=await repo.distinct_actions(),
        entities=await repo.distinct_entities(),
    )


@router.get("/permissions", response_model=PermissionMatrixOut)
async def permissions(_: CurrentAdmin = _admin) -> PermissionMatrixOut:
    return PermissionMatrixOut(
        roles=list(_ROLE_ORDER),
        modules=[
            PermissionRow(module=m, roles=list(roles), description=desc)
            for (m, roles, desc) in _PERMISSIONS
        ],
    )
