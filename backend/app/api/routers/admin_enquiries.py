"""Admin: view and manage booking enquiries."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentAdmin, client_ip, require_admin
from app.api.serializers import enquiry_out
from app.core.constants import Audit
from app.core.pagination import PageParams, page_params
from app.db.session import get_session
from app.repositories.enquiry import EnquiryRepository
from app.schemas.common import Page
from app.schemas.enquiry import EnquiryOut, EnquiryUpdate
from app.services.audit import audit

router = APIRouter(
    prefix="/api/v1/admin/enquiries",
    tags=["admin:enquiries"],
    dependencies=[Depends(require_admin)],
)


@router.get("", response_model=Page[EnquiryOut])
async def list_enquiries(
    session: AsyncSession = Depends(get_session),
    status: str | None = Query(default=None),
    params: PageParams = Depends(page_params(default_size=20, max_size=100)),
) -> Page[EnquiryOut]:
    enquiries_repo = EnquiryRepository(session)
    stmt = enquiries_repo.list_query(status=status)
    rows, total = await enquiries_repo.paginate(stmt, params)
    return Page[EnquiryOut](
        items=[enquiry_out(r) for r in rows],
        total=total,
        page=params.page,
        page_size=params.page_size,
    )


@router.patch("/{enquiry_id}", response_model=EnquiryOut)
async def update_enquiry(
    enquiry_id: str,
    payload: EnquiryUpdate,
    request: Request,
    admin: CurrentAdmin = Depends(require_admin),
    session: AsyncSession = Depends(get_session),
) -> EnquiryOut:
    row = await EnquiryRepository(session).get_or_404(
        enquiry_id, message="Enquiry not found"
    )

    data = payload.model_dump(exclude_unset=True)
    for field in ("status", "admin_notes"):
        if field in data:
            setattr(row, field, data[field])
    await session.flush()
    await audit(
        session,
        action=Audit.ENQUIRY_UPDATE,
        actor_id=admin.id,
        actor_email=admin.email,
        entity="enquiry",
        entity_id=str(row.id),
        ip=client_ip(request),
        meta={"status": row.status},
    )
    return enquiry_out(row)
