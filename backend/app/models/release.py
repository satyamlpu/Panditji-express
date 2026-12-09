"""Mobile app releases shown on the public /download page and managed in CRM.

One row per (app_type, platform, channel) published build. The public site only
ever sees rows with ``is_active = True`` and never raw internal fields; a store
link or APK URL is provided only when a real build exists (no placeholder URLs).
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, Integer, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, Timestamps, UUIDPk


class AppRelease(UUIDPk, Timestamps, Base):
    __tablename__ = "app_release"

    app_type: Mapped[str] = mapped_column(nullable=False, index=True)  # customer | partner
    platform: Mapped[str] = mapped_column(nullable=False)  # android | ios
    channel: Mapped[str] = mapped_column(default="beta", nullable=False)  # beta | production
    version: Mapped[str] = mapped_column(nullable=False)  # semver, e.g. 1.2.0
    build_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # The real download target (Play/App Store listing, signed APK URL, or
    # TestFlight invite). NULL = no build yet → the site shows an accurate
    # "coming soon" state rather than a dead link.
    download_url: Mapped[str | None] = mapped_column(nullable=True)
    # SHA-256 of a signed APK, so the site/user can verify the download.
    checksum_sha256: Mapped[str | None] = mapped_column(nullable=True)
    release_notes: Mapped[str | None] = mapped_column(Text, nullable=True)  # English
    min_supported_version: Mapped[str | None] = mapped_column(nullable=True)
    # ``is_active`` is the single source of truth for "shown publicly / used by
    # the update policy". ``status`` is the richer lifecycle label kept in sync
    # by the publish / unpublish / archive actions (draft → published → archived).
    is_active: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    # --- Update-policy / distribution metadata (all additive & nullable) ---
    # How this build reaches users. The public /download feed and the update
    # policy only ever surface ``website_apk`` rows, so Google Play AAB artifacts
    # (``play_store``) and self-hosted OTA records stay controlled and are never
    # offered as a sideloadable APK on the website.
    distribution: Mapped[str] = mapped_column(
        default="website_apk", nullable=False, index=True
    )  # website_apk | play_store | ota
    status: Mapped[str] = mapped_column(
        default="draft", nullable=False, index=True
    )  # draft | published | archived
    # When true, installs below ``version`` must update before continuing.
    is_mandatory: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    release_notes_hi: Mapped[str | None] = mapped_column(Text, nullable=True)  # Hindi
    # OTA native-runtime fence: an EAS Update is only delivered to a build whose
    # runtime version matches. Stored so the policy can describe the runtime a
    # given native release carries.
    runtime_version: Mapped[str | None] = mapped_column(nullable=True)
    min_android: Mapped[str | None] = mapped_column(nullable=True)  # e.g. "7.0"
    size_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)  # APK size
    play_store_url: Mapped[str | None] = mapped_column(nullable=True)
    app_store_url: Mapped[str | None] = mapped_column(nullable=True)
    # Versioned storage path when the APK is hosted in Supabase Storage (never
    # overwritten; a new version always gets a new path).
    artifact_storage_path: Mapped[str | None] = mapped_column(nullable=True)
    release_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
