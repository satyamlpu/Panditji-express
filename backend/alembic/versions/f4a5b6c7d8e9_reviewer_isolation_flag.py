"""reviewer isolation flag — is_reviewer on mp_customer and mp_pandit

Revision ID: f4a5b6c7d8e9
Revises: e2f3a4b5c6d7
Create Date: 2026-12-11

Adds a boolean ``is_reviewer`` (NOT NULL, server default false) to
``mp_customer`` and ``mp_pandit``. It marks Google-Play review demo accounts so
their bookings are isolated from the real marketplace: a reviewer customer only
ever matches reviewer pandits (and vice versa) in dispatch, reviewer bookings
never create a real Razorpay charge, and they never post a partner payable or
ledger entry — so no reviewer activity can reach real pandits, real payments,
or real payouts.

Additive and drift-safe: each column is added only if the table exists and the
column does not already exist, so a re-run or partial state is a no-op. The
server default false backfills every existing row as a real (non-reviewer)
account, so no data is touched and nothing needs a manual backfill.
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy import inspect

from alembic import op

revision: str = "f4a5b6c7d8e9"
down_revision: str | None = "e2f3a4b5c6d7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("mp_customer", "mp_pandit")
_COLUMN = "is_reviewer"


def _columns(table: str) -> set[str]:
    insp = inspect(op.get_bind())
    if table not in insp.get_table_names():
        return set()
    return {c["name"] for c in insp.get_columns(table)}


def upgrade() -> None:
    for table in _TABLES:
        cols = _columns(table)
        if cols and _COLUMN not in cols:
            op.add_column(
                table,
                sa.Column(
                    _COLUMN,
                    sa.Boolean(),
                    nullable=False,
                    server_default=sa.text("false"),
                ),
            )


def downgrade() -> None:
    for table in _TABLES:
        cols = _columns(table)
        if _COLUMN in cols:
            op.drop_column(table, _COLUMN)
