"""Public, unauthenticated read API + booking enquiry submission.

Only PUBLISHED content is ever returned here; drafts and unpublished items are
invisible to the public and absent from the sitemap.
"""

from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import OperationalError, ProgrammingError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only

from app.api.deps import client_ip
from app.api.serializers import category_ref, service_public
from app.api.serializers import thumbnail as _thumb
from app.core.config import settings
from app.core.constants import ContentStatus
from app.core.errors import APIError, NotFoundError
from app.core.ratelimit import rate_limit
from app.db.session import get_session
from app.marketplace.storage import StorageError, get_media_storage
from app.models.enquiry import BookingEnquiry
from app.models.media import MediaAsset
from app.models.release import AppRelease
from app.models.service import Service
from app.repositories.category import CategoryRepository
from app.repositories.content import (
    FaqRepository,
    HomepageSectionRepository,
    PageRepository,
    RedirectRepository,
    SettingRepository,
    TestimonialRepository,
)
from app.repositories.location import LocationRepository
from app.repositories.service import ServiceRepository
from app.schemas.app_config import AppConfig
from app.schemas.common import MessageResponse
from app.schemas.enquiry import EnquiryCreate
from app.schemas.public import (
    CategoryDetailPublic,
    CategoryPublic,
    FaqGroup,
    FaqPublic,
    HomepageSectionPublic,
    LocationDetailPublic,
    LocationListItem,
    PagePublic,
    RedirectOut,
    SeoResolved,
    ServiceCardPublic,
    ServiceDetailPublic,
    SitemapEntry,
    TestimonialPublic,
)
from app.schemas.release import AppReleasePublic, UpdatePolicy
from app.schemas.service import ServicePublicListItem
from app.services import app_update
from app.services.money import paise_to_rupees, price_display

router = APIRouter(prefix="/api/v1/public", tags=["public"])

_PUBLISHED = ContentStatus.PUBLISHED

# Safe-ordering guard: the ``distribution`` channel column (migration
# ``c1d2e3f4a5b6``) may not yet be applied to a database the current code is
# deployed against (code-before-schema). Filtering on a missing column 500s, so
# we apply the ``website_apk`` filter only once the column is observed. Before
# the migration every row is implicitly a website APK (the Play/OTA channels
# cannot exist without the column), so skipping the filter is semantically safe.
# Latches True on first sighting and never regresses, so it self-heals the moment
# the migration lands without a redeploy.
_distribution_ready = False


# The public release/update-policy responses + the policy evaluator read these
# AppRelease columns — never ``distribution``. Loading only these keeps the
# ``distribution`` column out of the emitted SELECT, so an ORM entity query works
# whether or not migration c1d2e3f4a5b6 has been applied. (The ``distribution``
# WHERE filter is still applied, but only once the column is confirmed present.)
def _public_release_load():
    return load_only(
        AppRelease.app_type,
        AppRelease.platform,
        AppRelease.channel,
        AppRelease.version,
        AppRelease.build_number,
        AppRelease.download_url,
        AppRelease.checksum_sha256,
        AppRelease.release_notes,
        AppRelease.release_notes_hi,
        AppRelease.min_supported_version,
        AppRelease.min_android,
        AppRelease.size_bytes,
        AppRelease.play_store_url,
        AppRelease.app_store_url,
        AppRelease.release_date,
        AppRelease.is_active,
        AppRelease.is_mandatory,
        AppRelease.status,
        AppRelease.runtime_version,
    )


async def _distribution_filter_ready(session: AsyncSession) -> bool:
    """Whether the ``app_release.distribution`` column exists in this DB.

    Probes with a zero-row ``SELECT distribution`` — a pure-async query (no
    ``run_sync``/greenlet, which the serverless runtime does not support) that is
    dialect-agnostic (Postgres + SQLite). A missing column raises at execution;
    we roll back the aborted transaction and report the column absent. Latches
    True on first success so the cost is paid at most once per process.
    """
    global _distribution_ready
    if _distribution_ready:
        return True
    try:
        await session.execute(select(AppRelease.distribution).limit(0))
        _distribution_ready = True
    except (ProgrammingError, OperationalError):
        await session.rollback()
    return _distribution_ready


@router.get("/app-releases", response_model=list[AppReleasePublic])
async def public_app_releases(
    session: AsyncSession = Depends(get_session),
) -> list[AppReleasePublic]:
    """Active mobile releases for the website /download page.

    Only ``is_active`` rows and only safe fields; a null ``download_url`` means
    the build is not yet available and the page shows a 'coming soon' state.
    """
    conds = [AppRelease.is_active.is_(True)]
    if await _distribution_filter_ready(session):
        # Only website APKs are offered for direct download; Play AABs and OTA
        # records are controlled and never public here.
        conds.append(AppRelease.distribution == "website_apk")
    rows = (
        (
            await session.execute(
                select(AppRelease)
                .options(_public_release_load())
                .where(*conds)
                .order_by(AppRelease.app_type, AppRelease.platform, AppRelease.channel)
            )
        )
        .scalars()
        .all()
    )
    return [
        AppReleasePublic(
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
            min_android=r.min_android,
            size_bytes=r.size_bytes,
            play_store_url=r.play_store_url,
            app_store_url=r.app_store_url,
            release_date=r.release_date,
        )
        for r in rows
    ]


@router.get("/app-update-policy", response_model=UpdatePolicy)
async def public_app_update_policy(
    app_type: str = Query(..., pattern="^(customer|partner)$"),
    platform: str = Query(..., pattern="^(android|ios)$"),
    version: str | None = Query(default=None, max_length=40),
    build: int | None = Query(default=None, ge=0),
    session: AsyncSession = Depends(get_session),
) -> UpdatePolicy:
    """Tells a running app whether it must/should update, or is in maintenance.

    Governs NATIVE binary updates + maintenance only; OTA (JS) delivery is
    handled by expo-updates against the release channel, not this endpoint.
    """
    conds = [
        AppRelease.is_active.is_(True),
        AppRelease.app_type == app_type,
        AppRelease.platform == platform,
    ]
    if await _distribution_filter_ready(session):
        # Native update policy tracks website-APK builds only; a Play install
        # updates through the Store, not this endpoint.
        conds.append(AppRelease.distribution == "website_apk")
    rows = (
        (
            await session.execute(
                select(AppRelease).options(_public_release_load()).where(*conds)
            )
        )
        .scalars()
        .all()
    )
    maintenance = await app_update.load_maintenance(session, app_type)
    return app_update.evaluate_update_policy(
        list(rows),
        app_type=app_type,
        platform=platform,
        current_version=version,
        current_build=build,
        maintenance=maintenance,
    )


@router.get("/app-config", response_model=AppConfig)
async def public_app_config(
    request: Request,
    response: Response,
    app_type: str = Query(..., pattern="^(customer|partner)$"),
    session: AsyncSession = Depends(get_session),
) -> AppConfig | Response:
    """Remote config for the app (banners, support, announcements, visibility).

    Conditional via ETag: an unchanged config returns 304 so the app refreshes
    cheaply on foreground without re-downloading the body.
    """
    config = await app_update.load_app_config(session, app_type)
    payload = config.model_dump()
    etag = app_update.etag_for(payload)
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "public, max-age=60"
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag})
    return config


@router.get("/feature-flags")
async def public_feature_flags(
    request: Request,
    response: Response,
    app_type: str = Query(..., pattern="^(customer|partner)$"),
    platform: str = Query(..., pattern="^(android|ios)$"),
    version: str | None = Query(default=None, max_length=40),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Resolved feature flags for this client context (visibility only).

    Flags never grant authorization — the backend still enforces every
    security-sensitive action on its own endpoint.
    """
    flags = await app_update.load_flags(session)
    resolved = app_update.evaluate_flags(
        flags, app_type=app_type, platform=platform, version=version
    )
    etag = app_update.etag_for(resolved)
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "public, max-age=60"
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag})
    return {"flags": resolved}


@router.get("/media/{media_id}")
async def public_media(media_id: str, session: AsyncSession = Depends(get_session)) -> Response:
    """Serve a Media Library image's bytes through the backend.

    Stable, cache-friendly proxy for website images: works on ephemeral/
    serverless filesystems (and can sit behind a CDN) without exposing the raw
    storage key. Unknown ids and missing objects both look like a 404.
    """
    try:
        mid = uuid.UUID(media_id)
    except (ValueError, TypeError):
        raise NotFoundError("Media not found") from None

    row = (
        await session.execute(select(MediaAsset).where(MediaAsset.id == mid))
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Media not found")

    try:
        data = await get_media_storage().fetch(row.storage_key)
    except StorageError:
        raise NotFoundError("Media not found") from None

    return Response(
        content=data,
        media_type=row.content_type or "application/octet-stream",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


def _truncate(text: str | None, length: int) -> str | None:
    if not text:
        return None
    clean = " ".join(text.split())
    return clean if len(clean) <= length else clean[: length - 1].rstrip() + "…"


def _service_card(service: Service) -> ServiceCardPublic:
    return ServiceCardPublic(
        slug=service.slug,
        title=service.title,
        title_hi=service.title_hi,
        summary=service.summary,
        price_display=price_display(service.price_paise),
        duration_label=service.duration_label,
        thumbnail=_thumb(service),
    )


def _page_seo(
    *, seo_title: str | None, title: str, description: str | None, canonical: str
) -> SeoResolved:
    return SeoResolved(
        title=seo_title or title,
        description=description,
        og_title=seo_title or title,
        og_description=description,
        canonical_path=canonical,
    )


@router.get("/services", response_model=list[ServicePublicListItem])
async def public_services(
    session: AsyncSession = Depends(get_session),
    category: str | None = Query(default=None),
    featured: bool | None = Query(default=None),
    q: str | None = Query(default=None),
) -> list[ServicePublicListItem]:
    services_repo = ServiceRepository(session)
    categories_repo = CategoryRepository(session)

    category_id = None
    if category:
        category_id = await categories_repo.published_id_by_slug(category)

    services = await services_repo.list_published(
        category_id=category_id,
        category_filtered=bool(category),
        featured=featured,
        q=q,
    )
    # One query for every referenced published category, instead of one per
    # service (previously an N+1 across the catalogue).
    cat_map = await categories_repo.published_map([s.category_id for s in services])
    out = []
    for s in services:
        item = service_public(s, None)
        item.category = category_ref(cat_map.get(s.category_id))
        out.append(item)
    return out


@router.get("/services/{slug}", response_model=ServiceDetailPublic)
async def public_service_detail(
    slug: str, session: AsyncSession = Depends(get_session)
) -> ServiceDetailPublic:
    service = await ServiceRepository(session).get_published_by_slug(slug)
    if service is None:
        raise NotFoundError("Service not found")

    faqs = await FaqRepository(session).list_for_service(service.id)
    cat_map = await CategoryRepository(session).published_map([service.category_id])

    seo = SeoResolved(
        # Clean title; the frontend appends the brand suffix via its template.
        title=service.seo_title or service.title,
        description=service.seo_description
        or _truncate(service.summary or service.description, 160),
        og_title=service.og_title or service.seo_title or service.title,
        og_description=service.og_description
        or service.seo_description
        or _truncate(service.summary or service.description, 200),
        canonical_path=f"/puja-services/{service.slug}",
    )

    return ServiceDetailPublic(
        slug=service.slug,
        title=service.title,
        summary=service.summary,
        description=service.description,
        price_rupees=paise_to_rupees(service.price_paise),
        price_display=price_display(service.price_paise),
        duration_label=service.duration_label,
        inclusions=service.inclusions or [],
        samagri=service.samagri or [],
        is_featured=service.is_featured,
        category=category_ref(cat_map.get(service.category_id)),
        thumbnail=_thumb(service),
        title_hi=service.title_hi,
        faqs=[FaqPublic(question=f.question, answer=f.answer) for f in faqs],
        seo=seo,
    )


@router.get("/categories", response_model=list[CategoryPublic])
async def public_categories(
    session: AsyncSession = Depends(get_session),
) -> list[CategoryPublic]:
    categories_repo = CategoryRepository(session)
    cats = await categories_repo.list_published_ordered()
    counts = await categories_repo.service_counts([c.id for c in cats], published_only=True)
    return [
        CategoryPublic(
            slug=c.slug,
            name=c.name,
            description=c.description,
            service_count=counts.get(c.id, 0),
            thumbnail=_thumb(c),
        )
        for c in cats
    ]


class AccountDeletionRequestIn(BaseModel):
    """Public (unauthenticated) account-deletion request from the website."""

    app_type: Literal["customer", "partner"]
    contact: str = Field(min_length=3, max_length=320)
    # Honeypot: real users never fill this hidden field.
    website: str | None = None


@router.post("/account-deletion-request", response_model=MessageResponse, status_code=201)
async def submit_account_deletion_request(
    payload: AccountDeletionRequestIn,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> MessageResponse:
    """Record a genuine deletion request from the public website deletion page.

    This does NOT erase data (the requester is not authenticated); it creates a
    verified-by-operator request. Authenticated in-app deletion erases
    immediately via the app's own Delete-account action.
    """
    if payload.website:
        return MessageResponse(message="Your deletion request has been received.")
    ip = client_ip(request)
    if not await rate_limit(
        f"acct_del:{ip}", settings.rate_limit_enquiry_per_hour, window_seconds=3600
    ):
        raise APIError(
            "Too many requests from this device. Please try again later.",
            code="rate_limited",
            status_code=429,
        )
    from app.marketplace import account_deletion

    await account_deletion.record_web_request(
        session, app_type=payload.app_type, contact=payload.contact
    )
    return MessageResponse(
        message=(
            "Your deletion request has been received. We will verify your identity "
            "and delete your account and data within 30 days."
        )
    )


@router.post("/enquiries", response_model=MessageResponse, status_code=201)
async def submit_enquiry(
    payload: EnquiryCreate,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> MessageResponse:
    # Honeypot: real users never fill the hidden `website` field.
    if payload.website:
        return MessageResponse(message="Thank you. We'll be in touch shortly.")

    ip = client_ip(request)
    if not await rate_limit(
        f"enquiry:{ip}", settings.rate_limit_enquiry_per_hour, window_seconds=3600
    ):
        raise APIError(
            "Too many enquiries from this device. Please try again later.",
            code="rate_limited",
            status_code=429,
        )

    service_title = None
    service_id = None
    if payload.service_slug:
        svc = await ServiceRepository(session).get_published_by_slug(payload.service_slug)
        if svc is not None:
            service_id = svc.id
            service_title = svc.title

    session.add(
        BookingEnquiry(
            service_id=service_id,
            service_title_snapshot=service_title,
            name=payload.name.strip(),
            phone=payload.phone.strip(),
            email=str(payload.email) if payload.email else None,
            city=payload.city.strip() if payload.city else None,
            preferred_date=payload.preferred_date,
            message=payload.message.strip() if payload.message else None,
        )
    )
    await session.flush()
    return MessageResponse(message="Thank you. We'll be in touch shortly.")


@router.get("/categories/{slug}", response_model=CategoryDetailPublic)
async def public_category_detail(
    slug: str, session: AsyncSession = Depends(get_session)
) -> CategoryDetailPublic:
    cat = await CategoryRepository(session).get_published_by_slug(slug)
    if cat is None:
        raise NotFoundError("Category not found")

    services = await ServiceRepository(session).list_published_in_category(cat.id)

    return CategoryDetailPublic(
        slug=cat.slug,
        name=cat.name,
        description=cat.description,
        thumbnail=_thumb(cat),
        services=[_service_card(s) for s in services],
        seo=_page_seo(
            seo_title=cat.seo_title,
            title=f"{cat.name} Pujas",
            description=cat.seo_description or _truncate(cat.description, 160),
            canonical=f"/puja-categories/{cat.slug}",
        ),
    )


@router.get("/locations", response_model=list[LocationListItem])
async def public_locations(
    session: AsyncSession = Depends(get_session),
) -> list[LocationListItem]:
    locations_repo = LocationRepository(session)
    locations = await locations_repo.list_published_ordered()
    counts = await locations_repo.published_service_counts([loc.id for loc in locations])
    return [
        LocationListItem(
            slug=loc.slug,
            city=loc.city,
            region=loc.region,
            service_count=counts.get(loc.id, 0),
        )
        for loc in locations
    ]


@router.get("/locations/{slug}", response_model=LocationDetailPublic)
async def public_location_detail(
    slug: str, session: AsyncSession = Depends(get_session)
) -> LocationDetailPublic:
    loc = await LocationRepository(session).get_published_by_slug(slug)
    if loc is None:
        raise NotFoundError("Location not found")

    services = await ServiceRepository(session).list_published_in_location(loc.id)

    return LocationDetailPublic(
        slug=loc.slug,
        city=loc.city,
        region=loc.region,
        description=loc.description,
        services=[_service_card(s) for s in services],
        seo=_page_seo(
            seo_title=loc.seo_title,
            title=f"Puja Services in {loc.city}",
            description=loc.seo_description
            or _truncate(loc.description, 160)
            or f"Book Panditjis for authentic pujas in {loc.city}.",
            canonical=f"/locations/{loc.slug}",
        ),
    )


@router.get("/homepage", response_model=list[HomepageSectionPublic])
async def public_homepage(
    session: AsyncSession = Depends(get_session),
) -> list[HomepageSectionPublic]:
    """Published homepage sections (hero, feature, cta, …), ordered."""
    rows = await HomepageSectionRepository(session).list_published()
    return [
        HomepageSectionPublic(
            kind=b.kind,
            heading=b.heading,
            subheading=b.subheading,
            body=b.body,
            cta_label=b.cta_label,
            cta_href=b.cta_href,
            image_url=b.image_url,
            sort_order=b.sort_order,
        )
        for b in rows
    ]


@router.get("/testimonials", response_model=list[TestimonialPublic])
async def public_testimonials(
    session: AsyncSession = Depends(get_session),
) -> list[TestimonialPublic]:
    rows = await TestimonialRepository(session).list_published()
    return [
        TestimonialPublic(
            author_name=t.author_name,
            author_location=t.author_location,
            service_label=t.service_label,
            quote=t.quote,
            rating=t.rating,
        )
        for t in rows
    ]


@router.get("/faqs", response_model=list[FaqGroup])
async def public_faqs(session: AsyncSession = Depends(get_session)) -> list[FaqGroup]:
    """Global FAQs (not attached to a specific service), grouped by topic."""
    rows = await FaqRepository(session).list_global_published()
    groups: dict[str, list[FaqPublic]] = {}
    for f in rows:
        groups.setdefault(f.topic or "General", []).append(
            FaqPublic(question=f.question, answer=f.answer)
        )
    return [FaqGroup(topic=k, items=v) for k, v in groups.items()]


@router.get("/pages/{slug}", response_model=PagePublic)
async def public_page(slug: str, session: AsyncSession = Depends(get_session)) -> PagePublic:
    page = await PageRepository(session).get_published_by_slug(slug)
    if page is None:
        raise NotFoundError("Page not found")
    return PagePublic(
        slug=page.slug,
        title=page.title,
        body=page.body,
        seo=_page_seo(
            seo_title=page.seo_title,
            title=page.title,
            description=page.seo_description or _truncate(page.body, 160),
            canonical=f"/{page.slug}",
        ),
    )


_PUBLIC_SETTING_KEYS = (
    "site",
    "contact",
    "nav",
    "footer",
    "social",
    "seo_defaults",
    "seo",
)


@router.get("/settings")
async def public_settings(session: AsyncSession = Depends(get_session)) -> dict:
    """Site-wide settings the public layout needs (nav, footer, contact, SEO)."""
    return await SettingRepository(session).get_values(_PUBLIC_SETTING_KEYS)


@router.get("/sitemap", response_model=list[SitemapEntry])
async def sitemap_entries(
    session: AsyncSession = Depends(get_session),
) -> list[SitemapEntry]:
    """Published, canonical URLs for the frontend's sitemap.xml."""
    entries: list[SitemapEntry] = []

    for slug, updated in await ServiceRepository(session).published_slugs_with_updated():
        entries.append(SitemapEntry(path=f"/puja-services/{slug}", lastmod=updated))

    for slug, updated in await CategoryRepository(session).published_slugs_with_updated():
        entries.append(SitemapEntry(path=f"/puja-categories/{slug}", lastmod=updated))

    for slug, updated in await LocationRepository(session).published_slugs_with_updated():
        entries.append(SitemapEntry(path=f"/locations/{slug}", lastmod=updated))

    return entries


@router.get("/redirects", response_model=RedirectOut | None)
async def resolve_redirect(
    path: str = Query(...), session: AsyncSession = Depends(get_session)
) -> RedirectOut | None:
    row = await RedirectRepository(session).get_by_from_path(path)
    if row is None:
        return None
    return RedirectOut(to_path=row.to_path, status_code=row.status_code)
