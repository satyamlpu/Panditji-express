"""Self-hosted Expo Updates (OTA) — one row per published, pre-signed update.

The backend NEVER holds the code-signing private key. The publish pipeline (CI,
which has the private key as a secret) exports the JS bundle, builds a
protocol-compliant manifest, signs it, and stores the EXACT signed bytes here.
The runtime only ever *serves* these pre-signed blobs — so a key compromise is
impossible from the serving tier.

One ``ota_update`` row is either:
  - ``kind="manifest"``          → a normal update (``manifest_body`` + signature)
  - ``kind="rollback"``          → a signed ``rollBackToEmbedded`` directive
  - ``kind="noUpdateAvailable"`` → a signed no-update directive (fallback)

Selection is by ``(app_type, platform, channel, runtime_version)`` over the
``is_active`` + ``published`` set — see ``app.services.ota_updates``.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, Index, Integer, Text, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, Timestamps, UUIDPk


class OtaUpdate(UUIDPk, Timestamps, Base):
    __tablename__ = "ota_update"

    # DB-level single-active-release invariant: at most one active row per
    # deployment target (app_type, platform, channel, runtime_version) and kind.
    # This partial unique index (PostgreSQL + SQLite) is the authoritative guard
    # behind the application-level conflict deactivation — under concurrent
    # publication it makes the losing transaction fail with a unique violation,
    # so exactly one update is ever live. Mirrors migration b9c0d1e2f3a4.
    __table_args__ = (
        Index(
            "uq_ota_update_active_target",
            "app_type",
            "platform",
            "channel",
            "runtime_version",
            "kind",
            unique=True,
            postgresql_where=text("is_active"),
            sqlite_where=text("is_active"),
        ),
    )

    # Targeting — a client is matched on all four.
    app_type: Mapped[str] = mapped_column(nullable=False, index=True)  # customer | partner
    platform: Mapped[str] = mapped_column(nullable=False)  # android | ios
    channel: Mapped[str] = mapped_column(default="preview", nullable=False)  # preview | production
    runtime_version: Mapped[str] = mapped_column(nullable=False, index=True)

    # The manifest/update-group id (a UUID string). Unique so a given published
    # update is addressable and can be referenced by telemetry/rollback.
    update_id: Mapped[str] = mapped_column(nullable=False, unique=True, index=True)

    # manifest | rollback | noUpdateAvailable
    kind: Mapped[str] = mapped_column(default="manifest", nullable=False)

    # Lifecycle mirrors the native AppRelease flow (draft→testing→published→archived).
    status: Mapped[str] = mapped_column(default="draft", nullable=False, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # Staged rollout: 0–100. An install is included when its stable bucket for
    # this update_id falls under the percentage. 100 = everyone.
    rollout_percent: Mapped[int] = mapped_column(Integer, default=100, nullable=False)

    # Pre-signed payloads. We store the EXACT serialized string that was signed,
    # and serve it verbatim, so the signature always matches the bytes on the wire.
    manifest_body: Mapped[str | None] = mapped_column(Text, nullable=True)
    manifest_signature: Mapped[str | None] = mapped_column(Text, nullable=True)
    directive_body: Mapped[str | None] = mapped_column(Text, nullable=True)
    directive_signature: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Signature metadata — must match the certificate embedded in the build.
    signature_keyid: Mapped[str] = mapped_column(default="main", nullable=False)
    signature_alg: Mapped[str] = mapped_column(default="rsa-v1_5-sha256", nullable=False)

    # Owner approval (server-side production gate). A production update can only
    # be published once an owner has approved it; this records who/when and binds
    # the approval to a digest of the exact approved content (see
    # ``ota_admin.approval_digest``). Any material edit clears the approval and a
    # digest mismatch at publish time is refused — approval can't be reused for
    # changed bytes/rollout.
    approved_by_email: Mapped[str | None] = mapped_column(nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_digest: Mapped[str | None] = mapped_column(nullable=True)

    # Provenance + human-facing release notes (bilingual: English + Hindi).
    commit_sha: Mapped[str | None] = mapped_column(nullable=True)
    message: Mapped[str | None] = mapped_column(Text, nullable=True)
    message_hi: Mapped[str | None] = mapped_column(Text, nullable=True)
