"""ota_update: DB-level single-active-release invariant (partial unique index)

Enforces, at the database level, that at most one row is ``is_active`` for any
given deployment target ``(app_type, platform, channel, runtime_version)`` and
``kind``. This is the authoritative guard behind the application-level
``_deactivate_conflicts`` logic: under concurrent publication of two different
draft rows to the same target, the application check can race (neither sees the
other as active yet), but the partial unique index makes the second COMMIT fail
with a unique violation, so exactly one update is ever live.

Partial (predicate) indexes are supported by both PostgreSQL and SQLite, so the
invariant holds for the production database and the test/dev databases alike.

Revision ID: b9c0d1e2f3a4
Revises: a7b8c9d0e1f2
Create Date: 2026-12-08
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision: str = "b9c0d1e2f3a4"
down_revision: str | None = "a7b8c9d0e1f2"
branch_labels: str | None = None
depends_on: str | None = None

INDEX_NAME = "uq_ota_update_active_target"
COLUMNS = ["app_type", "platform", "channel", "runtime_version", "kind"]


def _existing_index_names(bind: sa.engine.Connection) -> set[str]:
    insp = sa.inspect(bind)
    try:
        return {ix["name"] for ix in insp.get_indexes("ota_update")}
    except sa.exc.NoSuchTableError:
        return set()


def upgrade() -> None:
    bind = op.get_bind()
    # Drift-safe: skip if the table is absent or the index already exists.
    insp = sa.inspect(bind)
    if "ota_update" not in insp.get_table_names():
        return
    if INDEX_NAME in _existing_index_names(bind):
        return
    op.create_index(
        INDEX_NAME,
        "ota_update",
        COLUMNS,
        unique=True,
        postgresql_where=sa.text("is_active"),
        sqlite_where=sa.text("is_active"),
    )


def downgrade() -> None:
    bind = op.get_bind()
    if INDEX_NAME in _existing_index_names(bind):
        op.drop_index(INDEX_NAME, table_name="ota_update")
