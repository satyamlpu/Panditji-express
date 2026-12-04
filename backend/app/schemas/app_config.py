"""Typed, validated remote configuration + feature flags.

These are delivered to the mobile apps read-only through authenticated-optional
public endpoints. They are **presentation/config only** — never executable code,
never security decisions. All payment amounts, permissions and security-sensitive
rules remain server-authoritative on their own endpoints; a flag here only toggles
*visibility*, it never grants authorization.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

AppType = Literal["customer", "partner"]
Platform = Literal["android", "ios"]


class SupportContact(BaseModel):
    phone: str | None = None
    email: str | None = None
    whatsapp: str | None = None


class Banner(BaseModel):
    id: str
    image_url: str
    link_url: str | None = None
    title: str | None = None
    active: bool = True


class Announcement(BaseModel):
    active: bool = False
    level: Literal["info", "warning", "critical"] = "info"
    title_en: str | None = None
    title_hi: str | None = None
    body_en: str | None = None
    body_hi: str | None = None


class AppConfig(BaseModel):
    """Everything the app can safely render without a rebuild.

    Every field has a safe default so a missing/invalid stored config degrades
    to a working baseline rather than an empty screen.
    """

    config_version: int = 1
    support: SupportContact = Field(default_factory=SupportContact)
    banners: list[Banner] = Field(default_factory=list)
    announcement: Announcement = Field(default_factory=Announcement)
    # Client-side *visibility* hints only; the backend still enforces whether a
    # payment/location call is permitted.
    payment_visible: bool = True
    location_visible: bool = True
    feature_visibility: dict[str, bool] = Field(default_factory=dict)
    notice_en: str | None = None
    notice_hi: str | None = None


class AppConfigUpdate(BaseModel):
    """Admin writes a full config per app_type (validated before store)."""

    support: SupportContact | None = None
    banners: list[Banner] | None = None
    announcement: Announcement | None = None
    payment_visible: bool | None = None
    location_visible: bool | None = None
    feature_visibility: dict[str, bool] | None = None
    notice_en: str | None = None
    notice_hi: str | None = None


class FeatureFlag(BaseModel):
    """A single centrally-managed flag. ``kill`` forces OFF regardless of the
    rest (emergency kill switch). ``enabled`` is the global default; the other
    fields narrow *who* sees it."""

    enabled: bool = False
    kill: bool = False
    apps: list[AppType] | None = None  # None = all apps
    platforms: list[Platform] | None = None  # None = all platforms
    min_version: str | None = None  # hide below this app version
    tester_numbers: list[str] | None = None  # authorized-tester rollout
    rollout_percent: int | None = Field(default=None, ge=0, le=100)


class MaintenanceState(BaseModel):
    active: bool = False
    message_en: str | None = None
    message_hi: str | None = None
