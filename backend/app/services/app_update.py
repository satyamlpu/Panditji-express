"""App-update policy, remote-config and feature-flag evaluation.

Pure, well-tested logic kept out of the routers. Storage reuses the existing
``setting`` key/value table (no duplicate infrastructure) under namespaced keys:

    app_config:customer / app_config:partner   → AppConfig JSON
    app_maintenance:customer / :partner         → MaintenanceState JSON
    feature_flags                               → { name: FeatureFlag JSON }

Nothing here makes a security decision: feature flags only toggle *visibility*,
and config carries no executable content.
"""

from __future__ import annotations

import hashlib
import json
import re

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.release import AppRelease
from app.models.setting import Setting
from app.schemas.app_config import (
    AppConfig,
    FeatureFlag,
    MaintenanceState,
)
from app.schemas.release import UpdatePolicy

CONFIG_KEY = "app_config:{app_type}"
MAINTENANCE_KEY = "app_maintenance:{app_type}"
FLAGS_KEY = "feature_flags"

_NUM = re.compile(r"\d+")


def parse_version(v: str | None) -> tuple[int, ...]:
    """Lenient semver → comparable tuple. ``1.2.3`` → ``(1, 2, 3)``.

    Pre-release/build suffixes are ignored for ordering; non-numeric or empty
    inputs sort lowest (``()``), so an unknown client version never blocks.
    """
    if not v:
        return ()
    core = v.strip().split("+", 1)[0].split("-", 1)[0]
    out: list[int] = []
    for part in core.split("."):
        m = _NUM.search(part)
        out.append(int(m.group()) if m else 0)
    # Trim trailing zeros so 1.2.0 == 1.2.
    while out and out[-1] == 0:
        out.pop()
    return tuple(out)


def compare_versions(a: str | None, b: str | None) -> int:
    """-1 if a<b, 0 if equal, 1 if a>b (semantic, not lexical)."""
    ta, tb = parse_version(a), parse_version(b)
    return (ta > tb) - (ta < tb)


async def _get_setting(session: AsyncSession, key: str):
    row = (await session.execute(select(Setting).where(Setting.key == key))).scalar_one_or_none()
    return row.value if row else None


async def load_app_config(session: AsyncSession, app_type: str) -> AppConfig:
    """Stored config merged over safe defaults; invalid storage → defaults."""
    raw = await _get_setting(session, CONFIG_KEY.format(app_type=app_type))
    if not isinstance(raw, dict):
        return AppConfig()
    try:
        return AppConfig.model_validate(raw)
    except ValidationError:
        # Never serve a broken config to the app — fall back to the baseline.
        return AppConfig()


async def load_maintenance(session: AsyncSession, app_type: str) -> MaintenanceState:
    raw = await _get_setting(session, MAINTENANCE_KEY.format(app_type=app_type))
    if not isinstance(raw, dict):
        return MaintenanceState()
    try:
        return MaintenanceState.model_validate(raw)
    except ValidationError:
        return MaintenanceState()


async def load_flags(session: AsyncSession) -> dict[str, FeatureFlag]:
    raw = await _get_setting(session, FLAGS_KEY)
    if not isinstance(raw, dict):
        return {}
    out: dict[str, FeatureFlag] = {}
    for name, cfg in raw.items():
        if not isinstance(cfg, dict):
            continue
        try:
            out[name] = FeatureFlag.model_validate(cfg)
        except ValidationError:
            continue
    return out


def etag_for(payload: dict) -> str:
    """Stable strong ETag over a JSON-serialisable payload."""
    blob = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return '"' + hashlib.sha256(blob.encode()).hexdigest()[:20] + '"'


def _bucket(name: str, identifier: str) -> int:
    """Deterministic 0–99 bucket for percentage rollout."""
    h = hashlib.sha256(f"{name}:{identifier}".encode()).hexdigest()
    return int(h[:8], 16) % 100


def evaluate_flags(
    flags: dict[str, FeatureFlag],
    *,
    app_type: str,
    platform: str,
    version: str | None,
    identifier: str | None = None,
) -> dict[str, bool]:
    """Resolve each flag to a concrete on/off for this client context."""
    result: dict[str, bool] = {}
    for name, f in flags.items():
        if f.kill:
            result[name] = False
            continue
        if f.apps is not None and app_type not in f.apps:
            result[name] = False
            continue
        if f.platforms is not None and platform not in f.platforms:
            result[name] = False
            continue
        if f.min_version and compare_versions(version, f.min_version) < 0:
            result[name] = False
            continue
        # Authorized-tester rollout overrides the global default (ON for testers).
        if f.tester_numbers and identifier and identifier in f.tester_numbers:
            result[name] = True
            continue
        if not f.enabled:
            result[name] = False
            continue
        if f.rollout_percent is not None:
            if identifier is None:
                # Can't bucket without a stable id → honour the global default.
                result[name] = f.rollout_percent >= 100
            else:
                result[name] = _bucket(name, identifier) < f.rollout_percent
            continue
        result[name] = True
    return result


def _latest(releases: list[AppRelease]) -> AppRelease | None:
    if not releases:
        return None
    return max(
        releases,
        key=lambda r: (parse_version(r.version), r.build_number or 0),
    )


def evaluate_update_policy(
    releases: list[AppRelease],
    *,
    app_type: str,
    platform: str,
    current_version: str | None,
    current_build: int | None,
    maintenance: MaintenanceState,
) -> UpdatePolicy:
    """Decide required/optional/none for a client, given the live releases.

    ``releases`` must already be the live set (``is_active``) for this
    (app_type, platform). The newest by (version, build) is authoritative.
    """
    latest = _latest(releases)

    base = UpdatePolicy(
        app_type=app_type,
        platform=platform,
        current_version=current_version,
        latest_version=latest.version if latest else None,
        latest_build=latest.build_number if latest else None,
        min_supported_version=latest.min_supported_version if latest else None,
        update_required=False,
        update_available=False,
        is_mandatory=bool(latest.is_mandatory) if latest else False,
        maintenance=maintenance.active,
        maintenance_message=maintenance.message_en,
        maintenance_message_hi=maintenance.message_hi,
    )
    if latest is None:
        return base

    # Is the live release strictly newer than what the client runs?
    vcmp = compare_versions(latest.version, current_version)
    newer = vcmp > 0 or (
        vcmp == 0
        and current_build is not None
        and latest.build_number is not None
        and latest.build_number > current_build
    )

    required = False
    if (
        current_version is not None
        and latest.min_supported_version
        and compare_versions(current_version, latest.min_supported_version) < 0
    ):
        required = True
    if latest.is_mandatory and newer:
        required = True

    if platform == "ios":
        download_url = latest.app_store_url or latest.download_url
        store_url = latest.app_store_url
    else:
        download_url = latest.download_url or latest.play_store_url
        store_url = latest.play_store_url

    base.update_required = required
    base.update_available = newer and not required
    base.download_url = download_url
    base.store_url = store_url
    base.runtime_version = latest.runtime_version
    base.size_bytes = latest.size_bytes
    base.release_notes = latest.release_notes
    base.release_notes_hi = latest.release_notes_hi
    base.release_date = latest.release_date
    return base
