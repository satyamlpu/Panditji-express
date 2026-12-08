"""Schemas for the self-hosted OTA (Expo Updates Protocol) server.

These describe the *admin* create/ingest surface (CI registers a pre-signed
update) and a small read model. The protocol response itself is NOT JSON — it
is a ``multipart/mixed`` body assembled by the router — so it has no schema here.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

OtaAppType = Literal["customer", "partner"]
OtaPlatform = Literal["android", "ios"]
OtaChannel = Literal["preview", "production"]
OtaKind = Literal["manifest", "rollback", "noUpdateAvailable"]
OtaStatus = Literal["draft", "testing", "published", "archived"]


class OtaUpdateCreate(BaseModel):
    """CI-side ingest of a pre-signed update. The backend stores the exact
    signed bytes and never signs anything itself."""

    app_type: OtaAppType
    platform: OtaPlatform
    channel: OtaChannel = "preview"
    runtime_version: str = Field(min_length=1, max_length=40)
    update_id: str = Field(min_length=1, max_length=64)
    kind: OtaKind = "manifest"
    rollout_percent: int = Field(default=100, ge=0, le=100)

    manifest_body: str | None = None
    manifest_signature: str | None = None
    directive_body: str | None = None
    directive_signature: str | None = None
    signature_keyid: str = "main"
    signature_alg: str = "rsa-v1_5-sha256"

    commit_sha: str | None = Field(default=None, max_length=64)
    message: str | None = None
    message_hi: str | None = None


class OtaUpdatePatch(BaseModel):
    """Editable metadata on a draft/published update. The signed bytes are
    immutable — only rollout and release notes can change."""

    rollout_percent: int | None = Field(default=None, ge=0, le=100)
    message: str | None = None
    message_hi: str | None = None


class OtaUpdateOut(BaseModel):
    id: str
    app_type: str
    platform: str
    channel: str
    runtime_version: str
    update_id: str
    kind: str
    status: str
    is_active: bool
    rollout_percent: int
    published_at: datetime | None
    approved_by_email: str | None = None
    approved_at: datetime | None = None
    signature_keyid: str
    signature_alg: str
    signature_valid: bool | None = None
    commit_sha: str | None
    message: str | None
    message_hi: str | None = None
    created_at: datetime


class OtaHealthOut(BaseModel):
    total: int
    by_status: dict[str, int]
    active_targets: int
    conflicts: dict[str, int]
    pending_production_approval: int
    last_published_at: str | None
    owner_gate_configured: bool
