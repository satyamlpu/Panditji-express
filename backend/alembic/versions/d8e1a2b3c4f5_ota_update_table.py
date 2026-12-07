"""self-hosted OTA: ota_update table

Revision ID: d8e1a2b3c4f5
Revises: c7e1f2a3b4d5
Create Date: 2026-12-07 00:00:00.000000

Purely additive and drift-safe. Creates the ``ota_update`` table that stores
pre-signed Expo-Updates-Protocol manifests / directives (one row per published
update). No existing table or column is touched. The table is created only if
absent, so a re-run against a partially-migrated or drifted database is a no-op.

The backend never holds the code-signing private key — this table only stores
the exact signed bytes produced by the (key-holding) CI pipeline.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy import inspect

from alembic import op
from app.db.types import GUID

revision: str = "d8e1a2b3c4f5"
down_revision: str | None = "c7e1f2a3b4d5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "ota_update"


def _has_table() -> bool:
    return _TABLE in inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if _has_table():
        return
    op.create_table(
        _TABLE,
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("app_type", sa.String(), nullable=False),
        sa.Column("platform", sa.String(), nullable=False),
        sa.Column("channel", sa.String(), nullable=False, server_default="preview"),
        sa.Column("runtime_version", sa.String(), nullable=False),
        sa.Column("update_id", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False, server_default="manifest"),
        sa.Column("status", sa.String(), nullable=False, server_default="draft"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("rollout_percent", sa.Integer(), nullable=False, server_default="100"),
        sa.Column("manifest_body", sa.Text(), nullable=True),
        sa.Column("manifest_signature", sa.Text(), nullable=True),
        sa.Column("directive_body", sa.Text(), nullable=True),
        sa.Column("directive_signature", sa.Text(), nullable=True),
        sa.Column("signature_keyid", sa.String(), nullable=False, server_default="main"),
        sa.Column(
            "signature_alg", sa.String(), nullable=False, server_default="rsa-v1_5-sha256"
        ),
        sa.Column("commit_sha", sa.String(), nullable=True),
        sa.Column("message", sa.Text(), nullable=True),
        sa.UniqueConstraint("update_id", name="uq_ota_update_update_id"),
    )
    op.create_index("ix_ota_update_app_type", _TABLE, ["app_type"])
    op.create_index("ix_ota_update_runtime_version", _TABLE, ["runtime_version"])
    op.create_index("ix_ota_update_update_id", _TABLE, ["update_id"])
    op.create_index("ix_ota_update_status", _TABLE, ["status"])
    # The hot selection path filters on all four targeting columns together.
    op.create_index(
        "ix_ota_update_target",
        _TABLE,
        ["app_type", "platform", "channel", "runtime_version"],
    )


def downgrade() -> None:
    if not _has_table():
        return
    for ix in (
        "ix_ota_update_target",
        "ix_ota_update_status",
        "ix_ota_update_update_id",
        "ix_ota_update_runtime_version",
        "ix_ota_update_app_type",
    ):
        op.drop_index(ix, table_name=_TABLE)
    op.drop_table(_TABLE)
