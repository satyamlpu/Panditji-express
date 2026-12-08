"""CRM-side OTA release management helpers.

Server-side enforcement that lives independently of GitHub environment
protection:

  * ``verify_signature`` — a stored manifest/directive only goes live if its
    signature verifies against the PUBLIC certificate the app embeds (per
    app_type). The backend holds no private key; it checks the public cert.
  * ``is_owner`` / ``require_owner`` — production publication is gated on an
    owner allowlist (``settings.ota_owner_emails``), fail-closed when empty.
  * ``deployment_health`` — at-a-glance release-health counters for the CRM.
"""

from __future__ import annotations

import hashlib
import json
from functools import lru_cache
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.errors import APIError, ForbiddenError
from app.models.ota_update import OtaUpdate
from app.services.ota_signing import verify_string

# Certs bundled with the backend (public — no secret). Overridable via
# ``settings.ota_cert_dir`` (tests point this at a temp dir with matching keys).
_DEFAULT_CERT_DIR = Path(__file__).resolve().parent.parent / "ota_certs"


def _cert_dir() -> Path:
    return Path(settings.ota_cert_dir) if settings.ota_cert_dir else _DEFAULT_CERT_DIR


@lru_cache(maxsize=8)
def _read_cert(app_type: str, cert_dir: str) -> bytes:
    path = Path(cert_dir) / f"{app_type}.pem"
    if not path.is_file():
        raise APIError(
            f"No signing certificate bundled for app_type={app_type!r}",
            code="no_certificate",
            status_code=500,
        )
    return path.read_bytes()


def load_certificate(app_type: str) -> bytes:
    """Public certificate the given app embeds (customer.pem / partner.pem)."""
    return _read_cert(app_type, str(_cert_dir()))


def verify_signature(row: OtaUpdate) -> bool:
    """True iff the row's stored signed bytes verify against the app's embedded
    public certificate — exactly the check the client performs. A manifest row
    verifies its manifest part; a directive row verifies its directive part."""
    if row.kind == "manifest":
        body, sig = row.manifest_body, row.manifest_signature
    else:
        body, sig = row.directive_body, row.directive_signature
    if not body or not sig:
        return False
    try:
        cert = load_certificate(row.app_type)
    except APIError:
        return False
    return verify_string(body, sig, cert)


def require_verified_signature(row: OtaUpdate) -> None:
    if not verify_signature(row):
        raise APIError(
            "Manifest signature does not verify against the embedded certificate",
            code="bad_signature",
            status_code=409,
        )


def manifest_launch_asset_url(manifest_body: str | None) -> str | None:
    """The launchAsset URL from a stored manifest body, or None if absent."""
    if not manifest_body:
        return None
    try:
        manifest = json.loads(manifest_body)
    except (json.JSONDecodeError, TypeError, ValueError):
        return None
    launch = manifest.get("launchAsset") if isinstance(manifest, dict) else None
    if isinstance(launch, dict):
        url = launch.get("url")
        return url if isinstance(url, str) and url else None
    return None


async def launch_asset_reachable(manifest_body: str | None, *, timeout: float) -> tuple[bool, str]:
    """Confirm the manifest's launch asset is PUBLICLY downloadable before it goes
    live. Returns ``(ok, detail)``.

    Uses a HEAD (falling back to a 1-byte ranged GET for hosts that reject HEAD)
    and follows redirects — GitHub release-download URLs 302 to an object store.
    A *draft* GitHub Release returns 404 for anonymous requests, so this catches
    the "published in the CRM but the Release is still a draft" mistake. The probe
    sends no credentials and never streams the bundle body through the backend, so
    it honours the no-Vercel-egress and no-credential-exposure constraints.
    """
    import httpx

    url = manifest_launch_asset_url(manifest_body)
    if not url:
        return False, "manifest has no launchAsset.url to verify"
    try:
        async with httpx.AsyncClient(follow_redirects=True, timeout=timeout) as client:
            resp = await client.head(url)
            if resp.status_code in (403, 405, 501):
                # Some object stores reject HEAD; confirm with a 1-byte ranged GET
                # so the full bundle is never downloaded.
                resp = await client.get(url, headers={"Range": "bytes=0-0"})
    except httpx.HTTPError as exc:
        return False, f"asset host unreachable ({exc.__class__.__name__})"
    if resp.status_code in (200, 206):
        return True, ""
    hint = " (is the GitHub Release still a draft?)" if resp.status_code == 404 else ""
    return False, f"launch asset is not public: HTTP {resp.status_code}{hint}"


# Fields an owner approval is bound to. If ANY of these changes, the approval is
# stale: it must be cleared on edit, and a mismatch at publish time is refused.
def approval_digest(row: OtaUpdate) -> str:
    """Stable SHA-256 over the exact content an approval covers — signed bytes,
    target (app/platform/channel/runtime), kind and rollout. Binding approval to
    this digest means approval can never be reused for changed content."""
    payload = {
        "app_type": row.app_type,
        "platform": row.platform,
        "channel": row.channel,
        "runtime_version": row.runtime_version,
        "kind": row.kind,
        "rollout_percent": row.rollout_percent,
        "manifest_body": row.manifest_body or "",
        "manifest_signature": row.manifest_signature or "",
        "directive_body": row.directive_body or "",
        "directive_signature": row.directive_signature or "",
    }
    blob = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def approval_is_current(row: OtaUpdate) -> bool:
    """True iff the row carries an owner approval that still matches its content."""
    return bool(row.approved_at) and row.approved_digest == approval_digest(row)


def is_owner(email: str | None) -> bool:
    if not email:
        return False
    return email.strip().lower() in settings.ota_owner_email_set


def require_owner_for_production(channel: str, actor_email: str | None) -> None:
    """Production publication paths are owner-gated, server-side, fail-closed."""
    if channel != "production":
        return
    owners = settings.ota_owner_email_set
    if not owners:
        raise APIError(
            "Production OTA publication is disabled: no owner allowlist configured "
            "(set OTA_OWNER_EMAILS). Refusing to publish unverified-authority update.",
            code="no_owner_configured",
            status_code=409,
        )
    if not is_owner(actor_email):
        raise ForbiddenError("Production OTA publication requires an owner account")


async def deployment_health(session: AsyncSession) -> dict:
    """Release-health snapshot for the CRM dashboard."""
    rows = (await session.execute(select(OtaUpdate))).scalars().all()
    by_status: dict[str, int] = {}
    active_targets: dict[str, int] = {}
    pending_approval = 0
    for r in rows:
        by_status[r.status] = by_status.get(r.status, 0) + 1
        if r.is_active and r.status == "published":
            key = f"{r.app_type}/{r.platform}/{r.channel}/{r.runtime_version}"
            active_targets[key] = active_targets.get(key, 0) + 1
        if r.channel == "production" and r.status != "archived" and r.approved_at is None:
            pending_approval += 1
    conflicts = {k: n for k, n in active_targets.items() if n > 1}
    last_published = (
        await session.execute(
            select(func.max(OtaUpdate.published_at)).where(OtaUpdate.status == "published")
        )
    ).scalar_one_or_none()
    return {
        "total": len(rows),
        "by_status": by_status,
        "active_targets": len(active_targets),
        "conflicts": conflicts,
        "pending_production_approval": pending_approval,
        "last_published_at": last_published.isoformat() if last_published else None,
        "owner_gate_configured": bool(settings.ota_owner_email_set),
    }
