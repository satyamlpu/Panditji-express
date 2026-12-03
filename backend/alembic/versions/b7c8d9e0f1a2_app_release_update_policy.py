"""app_release update-policy / distribution columns

Revision ID: b7c8d9e0f1a2
Revises: e9f2a1b3c4d7
Create Date: 2026-12-03 00:00:00.000000

Purely additive and drift-safe. Adds update-policy + distribution metadata to
``app_release`` (status lifecycle, mandatory flag, Hindi notes, OTA runtime
version, min-Android, APK size, store URLs, artifact storage path, release
date). No table is created or dropped; no existing column is altered. Each
column is added only if absent, so a re-run against a partially-migrated or
drifted database is a no-op for columns already present. Remote config and
feature flags reuse the existing ``setting`` table and need no schema change.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy import inspect

from alembic import op

revision: str = "b7c8d9e0f1a2"
down_revision: str | None = "e9f2a1b3c4d7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "app_release"

# (column_name, sqlalchemy column) — added only when missing.
_COLUMNS: tuple[tuple[str, sa.Column], ...] = (
    ("status", sa.Column("status", sa.String(), nullable=False, server_default="draft")),
    (
        "is_mandatory",
        sa.Column("is_mandatory", sa.Boolean(), nullable=False, server_default=sa.false()),
    ),
    ("release_notes_hi", sa.Column("release_notes_hi", sa.Text(), nullable=True)),
    ("runtime_version", sa.Column("runtime_version", sa.String(), nullable=True)),
    ("min_android", sa.Column("min_android", sa.String(), nullable=True)),
    ("size_bytes", sa.Column("size_bytes", sa.BigInteger(), nullable=True)),
    ("play_store_url", sa.Column("play_store_url", sa.String(), nullable=True)),
    ("app_store_url", sa.Column("app_store_url", sa.String(), nullable=True)),
    ("artifact_storage_path", sa.Column("artifact_storage_path", sa.String(), nullable=True)),
    (
        "release_date",
        sa.Column("release_date", sa.DateTime(timezone=True), nullable=True),
    ),
)


def _existing_columns() -> set[str]:
    bind = op.get_bind()
    insp = inspect(bind)
    if _TABLE not in insp.get_table_names():
        return set()
    return {c["name"] for c in insp.get_columns(_TABLE)}


def upgrade() -> None:
    present = _existing_columns()
    if not present:
        # Table absent (fresh DB built via metadata) — nothing to alter.
        return
    for name, column in _COLUMNS:
        if name not in present:
            op.add_column(_TABLE, column)
    index_names = {ix["name"] for ix in inspect(op.get_bind()).get_indexes(_TABLE)}
    if "ix_app_release_status" not in index_names and "status" not in present:
        op.create_index("ix_app_release_status", _TABLE, ["status"])


def downgrade() -> None:
    present = _existing_columns()
    if not present:
        return
    index_names = {ix["name"] for ix in inspect(op.get_bind()).get_indexes(_TABLE)}
    if "ix_app_release_status" in index_names:
        op.drop_index("ix_app_release_status", table_name=_TABLE)
    for name, _ in reversed(_COLUMNS):
        if name in present:
            op.drop_column(_TABLE, name)
