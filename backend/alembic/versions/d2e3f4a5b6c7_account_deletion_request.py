"""account deletion: mp_account_deletion_request table

Additive, drift-safe. Audit + lifecycle record for account-deletion requests
(Google Play "delete account" requirement). No changes to existing tables.

Revision ID: d2e3f4a5b6c7
Revises: c1d2e3f4a5b6
Create Date: 2026-12-09
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op
from app.db.types import GUID

revision: str = "d2e3f4a5b6c7"
down_revision: str | None = "c1d2e3f4a5b6"
branch_labels: str | None = None
depends_on: str | None = None

TABLE = "mp_account_deletion_request"


def upgrade() -> None:
    bind = op.get_bind()
    if TABLE in sa.inspect(bind).get_table_names():
        return
    op.create_table(
        TABLE,
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("app_type", sa.String(), nullable=False),
        sa.Column("source", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False, server_default="requested"),
        sa.Column("principal_id", GUID(), nullable=True),
        sa.Column("contact", sa.String(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("processed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "app_type IN ('customer', 'partner')", name="ck_acct_del_app_type"
        ),
        sa.CheckConstraint("source IN ('in_app', 'web')", name="ck_acct_del_source"),
        sa.CheckConstraint(
            "status IN ('requested', 'completed', 'rejected')",
            name="ck_acct_del_status",
        ),
    )
    op.create_index("ix_acct_del_status", TABLE, ["status"])
    op.create_index(
        f"ix_{TABLE}_principal_id", TABLE, ["principal_id"]
    )


def downgrade() -> None:
    bind = op.get_bind()
    if TABLE in sa.inspect(bind).get_table_names():
        op.drop_index("ix_acct_del_status", table_name=TABLE)
        op.drop_index(f"ix_{TABLE}_principal_id", table_name=TABLE)
        op.drop_table(TABLE)
