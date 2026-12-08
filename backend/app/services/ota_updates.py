"""OTA update selection — pick the pre-signed update a client should receive.

Pure selection over the ``ota_update`` table; no signing happens here (the
backend never holds a key). Matching is strict on
``(app_type, platform, channel, runtime_version)`` — a mismatch (wrong runtime,
wrong platform, wrong app, wrong channel) yields nothing, which is the whole
point: an update is NEVER served to an incompatible client.
"""

from __future__ import annotations

import hashlib
import logging
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.exc import OperationalError, ProgrammingError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ota_update import OtaUpdate

logger = logging.getLogger("panditji.ota")

VALID_APP_TYPES = frozenset({"customer", "partner"})
VALID_PLATFORMS = frozenset({"android", "ios"})
VALID_CHANNELS = frozenset({"preview", "production"})


def _is_undefined_ota_table(exc: Exception) -> bool:
    """True iff the error is 'ota_update table does not exist'.

    Lets the serve path degrade to '204 no update' (the client keeps its
    embedded/current bundle) when the OTA migration has not been applied yet,
    instead of surfacing a 500. Scoped narrowly to the missing-table case so
    genuine query errors still propagate.
      - PostgreSQL (psycopg): SQLSTATE 42P01 (undefined_table)
      - SQLite: OperationalError 'no such table'
    """
    orig = getattr(exc, "orig", None)
    if getattr(orig, "sqlstate", None) == "42P01":
        return True
    text = str(orig or exc).lower()
    return "ota_update" in text and ("does not exist" in text or "no such table" in text)


def rollout_bucket(update_id: str, install_id: str) -> int:
    """Deterministic 0–99 bucket for a given update + install (stable across
    checks, so an included install stays included)."""
    h = hashlib.sha256(f"{update_id}:{install_id}".encode()).hexdigest()
    return int(h[:8], 16) % 100


@dataclass(frozen=True)
class SelectedUpdate:
    kind: str  # "manifest" | "rollback" | "noUpdateAvailable"
    body: str  # exact pre-signed JSON string
    signature: str | None  # the `sig` base64 value
    keyid: str
    alg: str
    update_id: str

    @property
    def part_name(self) -> str:
        return "manifest" if self.kind == "manifest" else "directive"


def _newest(rows: list[OtaUpdate]) -> OtaUpdate | None:
    if not rows:
        return None
    return max(rows, key=lambda r: (r.published_at or r.created_at, r.created_at))


async def select_update(
    session: AsyncSession,
    *,
    app_type: str,
    platform: str,
    runtime_version: str,
    channel: str,
    install_id: str | None,
) -> SelectedUpdate | None:
    """Return the update for this client, or ``None`` (→ caller sends 204).

    Precedence: an active **rollback** (emergency revert) overrides a manifest;
    otherwise the newest **manifest** that the install's rollout bucket includes;
    otherwise a pre-signed **noUpdateAvailable** directive if one exists.
    """
    try:
        rows = (
            (
                await session.execute(
                    select(OtaUpdate).where(
                        OtaUpdate.app_type == app_type,
                        OtaUpdate.platform == platform,
                        OtaUpdate.channel == channel,
                        OtaUpdate.runtime_version == runtime_version,
                        OtaUpdate.is_active.is_(True),
                        OtaUpdate.status == "published",
                    )
                )
            )
            .scalars()
            .all()
        )
    except (ProgrammingError, OperationalError) as exc:
        if _is_undefined_ota_table(exc):
            # Migration not applied on this environment: behave as "no update"
            # rather than 500, so a client never breaks on an un-migrated backend.
            # Roll back the aborted transaction so the request can complete cleanly.
            await session.rollback()
            logger.warning(
                "ota_update table absent (migration unapplied) — serving 'no update'"
            )
            return None
        raise

    manifest = _newest([r for r in rows if r.kind == "manifest"])
    rollback = _newest([r for r in rows if r.kind == "rollback"])
    noop = _newest([r for r in rows if r.kind == "noUpdateAvailable"])

    def _ts(r: OtaUpdate):
        return (r.published_at or r.created_at, r.created_at)

    # An active rollback at or after the newest manifest wins (emergency revert).
    if rollback is not None and (manifest is None or _ts(rollback) >= _ts(manifest)):
        return SelectedUpdate(
            "rollback", rollback.directive_body or "", rollback.directive_signature,
            rollback.signature_keyid, rollback.signature_alg, rollback.update_id,
        )

    if manifest is not None:
        included = manifest.rollout_percent >= 100 or (
            install_id is not None
            and rollout_bucket(manifest.update_id, install_id) < manifest.rollout_percent
        )
        if included:
            return SelectedUpdate(
                "manifest", manifest.manifest_body or "", manifest.manifest_signature,
                manifest.signature_keyid, manifest.signature_alg, manifest.update_id,
            )

    # Excluded by rollout, or nothing newer: a pre-signed no-update directive,
    # else None (caller returns 204 and the client keeps its current bundle).
    if noop is not None:
        return SelectedUpdate(
            "noUpdateAvailable", noop.directive_body or "", noop.directive_signature,
            noop.signature_keyid, noop.signature_alg, noop.update_id,
        )
    return None
