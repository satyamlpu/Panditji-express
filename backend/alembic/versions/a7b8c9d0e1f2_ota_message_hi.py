"""OTA: bilingual release-note column (message_hi) on ota_update

Revision ID: a7b8c9d0e1f2
Revises: f3c4d5e6a7b8
Create Date: 2026-12-08 00:00:00.000000

Purely additive and drift-safe. Adds ``message_hi`` (Hindi release notes) to
``ota_update`` so the CRM can carry English (``message``) and Hindi notes per
update. Added only if absent, so a re-run is a no-op.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy import inspect

from alembic import op

revision: str = "a7b8c9d0e1f2"
down_revision: str | None = "f3c4d5e6a7b8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "ota_update"
_COL = "message_hi"


def _existing() -> set[str]:
    insp = inspect(op.get_bind())
    if _TABLE not in insp.get_table_names():
        return set()
    return {c["name"] for c in insp.get_columns(_TABLE)}


def upgrade() -> None:
    present = _existing()
    if present and _COL not in present:
        op.add_column(_TABLE, sa.Column(_COL, sa.Text(), nullable=True))


def downgrade() -> None:
    if _COL in _existing():
        op.drop_column(_TABLE, _COL)
