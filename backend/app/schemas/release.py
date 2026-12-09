"""Schemas for app-release management (admin) and the public /download feed."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

AppType = Literal["customer", "partner"]
Platform = Literal["android", "ios"]
Channel = Literal["beta", "production"]
ReleaseStatus = Literal["draft", "published", "archived"]
# How a build reaches users. The public /download feed + update policy only ever
# surface ``website_apk``; Play AABs and OTA records stay controlled.
Distribution = Literal["website_apk", "play_store", "ota"]


class AppReleaseCreate(BaseModel):
    app_type: AppType
    platform: Platform
    channel: Channel = "beta"
    version: str = Field(min_length=1, max_length=40)
    build_number: int | None = Field(default=None, ge=0)
    download_url: str | None = Field(default=None, max_length=1000)
    checksum_sha256: str | None = Field(default=None, max_length=128)
    release_notes: str | None = None
    release_notes_hi: str | None = None
    min_supported_version: str | None = Field(default=None, max_length=40)
    is_active: bool = False
    status: ReleaseStatus = "draft"
    distribution: Distribution = "website_apk"
    is_mandatory: bool = False
    runtime_version: str | None = Field(default=None, max_length=40)
    min_android: str | None = Field(default=None, max_length=20)
    size_bytes: int | None = Field(default=None, ge=0)
    play_store_url: str | None = Field(default=None, max_length=1000)
    app_store_url: str | None = Field(default=None, max_length=1000)
    release_date: datetime | None = None


class AppReleaseUpdate(BaseModel):
    channel: Channel | None = None
    version: str | None = Field(default=None, min_length=1, max_length=40)
    build_number: int | None = Field(default=None, ge=0)
    download_url: str | None = Field(default=None, max_length=1000)
    checksum_sha256: str | None = Field(default=None, max_length=128)
    release_notes: str | None = None
    release_notes_hi: str | None = None
    min_supported_version: str | None = Field(default=None, max_length=40)
    is_active: bool | None = None
    distribution: Distribution | None = None
    is_mandatory: bool | None = None
    runtime_version: str | None = Field(default=None, max_length=40)
    min_android: str | None = Field(default=None, max_length=20)
    size_bytes: int | None = Field(default=None, ge=0)
    play_store_url: str | None = Field(default=None, max_length=1000)
    app_store_url: str | None = Field(default=None, max_length=1000)
    release_date: datetime | None = None


class AppReleaseOut(BaseModel):
    id: str
    app_type: str
    platform: str
    channel: str
    version: str
    build_number: int | None
    download_url: str | None
    checksum_sha256: str | None
    release_notes: str | None
    release_notes_hi: str | None
    min_supported_version: str | None
    is_active: bool
    status: str
    distribution: str
    is_mandatory: bool
    runtime_version: str | None
    min_android: str | None
    size_bytes: int | None
    play_store_url: str | None
    app_store_url: str | None
    artifact_storage_path: str | None
    release_date: datetime | None
    created_at: datetime


class AppReleasePublic(BaseModel):
    """Safe public projection — only what the download page needs."""

    app_type: str
    platform: str
    channel: str
    version: str
    build_number: int | None
    download_url: str | None
    checksum_sha256: str | None
    release_notes: str | None
    release_notes_hi: str | None = None
    min_supported_version: str | None
    min_android: str | None = None
    size_bytes: int | None = None
    play_store_url: str | None = None
    app_store_url: str | None = None
    release_date: datetime | None = None


# --------------------------------------------------------------------------- #
# Build registration (used by the CI/EAS post-build hook).                    #
# --------------------------------------------------------------------------- #


class BuildRegister(BaseModel):
    """Register a verified native build as a DRAFT release.

    The caller (CI, after a successful EAS build) supplies the already-computed,
    already-verified artifact metadata. The server never fabricates a download
    link: a build with no ``download_url`` is registered but cannot be published.
    """

    app_type: AppType
    platform: Platform
    channel: Channel = "production"
    distribution: Distribution = "website_apk"
    version: str = Field(min_length=1, max_length=40)
    build_number: int = Field(ge=0)
    runtime_version: str | None = Field(default=None, max_length=40)
    download_url: str | None = Field(default=None, max_length=1000)
    checksum_sha256: str | None = Field(default=None, max_length=128)
    size_bytes: int | None = Field(default=None, ge=0)
    min_supported_version: str | None = Field(default=None, max_length=40)
    min_android: str | None = Field(default=None, max_length=20)
    release_notes: str | None = None
    release_notes_hi: str | None = None


# --------------------------------------------------------------------------- #
# App-facing update policy (consumed by the mobile apps).                     #
# --------------------------------------------------------------------------- #


class UpdatePolicy(BaseModel):
    """What a running app should do, given its own version/build.

    - ``update_required`` → block until updated (below min-supported, or the
      latest live release is mandatory).
    - ``update_available`` → newer live release exists, update optional.
    - ``maintenance`` → backend/app is in maintenance; show the maintenance
      screen regardless of version.
    """

    app_type: str
    platform: str
    current_version: str | None
    latest_version: str | None
    latest_build: int | None
    min_supported_version: str | None
    update_required: bool
    update_available: bool
    is_mandatory: bool
    maintenance: bool
    maintenance_message: str | None = None
    maintenance_message_hi: str | None = None
    download_url: str | None = None
    store_url: str | None = None
    runtime_version: str | None = None
    size_bytes: int | None = None
    release_notes: str | None = None
    release_notes_hi: str | None = None
    release_date: datetime | None = None
