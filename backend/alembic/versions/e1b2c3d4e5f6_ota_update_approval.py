"""OTA: owner-approval columns on ota_update

Revision ID: e1b2c3d4e5f6
Revises: d8e1a2b3c4f5
Create Date: 2026-12-07 01:00:00.000000

Purely additive and drift-safe. Adds the server-side owner-approval record
(``approved_by_email`` / ``approved_at`` / ``approved_digest``) to
``ota_update``. ``approved_digest`` binds an approval to the exact approved
content so it can't be reused after a material edit. Each column is added only
if absent, so a re-run against a partially-migrated database is a no-op.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy import inspect

from alembic import op

revision: str = "e1b2c3d4e5f6"
down_revision: str | None = "d8e1a2b3c4f5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "ota_update"
_COLUMNS: tuple[tuple[str, sa.Column], ...] = (
    ("approved_by_email", sa.Column("approved_by_email", sa.String(), nullable=True)),
    ("approved_at", sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True)),
    ("approved_digest", sa.Column("approved_digest", sa.String(), nullable=True)),
)


def _existing() -> set[str]:
    insp = inspect(op.get_bind())
    if _TABLE not in insp.get_table_names():
        return set()
    return {c["name"] for c in insp.get_columns(_TABLE)}


def upgrade() -> None:
    present = _existing()
    if not present:
        return
    for name, column in _COLUMNS:
        if name not in present:
            op.add_column(_TABLE, column)


def downgrade() -> None:
    present = _existing()
    if not present:
        return
    for name, _ in reversed(_COLUMNS):
        if name in present:
            op.drop_column(_TABLE, name)
