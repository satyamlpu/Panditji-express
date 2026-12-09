"""app_release: add ``distribution`` channel (website_apk | play_store | ota)

Separates how a build is distributed from its release ``channel``. The public
/download feed and update policy only ever surface ``website_apk`` rows, so
Google Play AAB artifacts (``play_store``) and self-hosted OTA records stay
controlled and never appear as a sideloadable APK on the website.

Additive and drift-safe: a single nullable-with-default column, backfilled to
``website_apk`` for every existing row (which are all website APK listings).

Revision ID: c1d2e3f4a5b6
Revises: b9c0d1e2f3a4
Create Date: 2026-12-09
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision: str = "c1d2e3f4a5b6"
down_revision: str | None = "b9c0d1e2f3a4"
branch_labels: str | None = None
depends_on: str | None = None

COLUMN = "distribution"
TABLE = "app_release"


def _has_column(bind: sa.engine.Connection) -> bool:
    insp = sa.inspect(bind)
    if TABLE not in insp.get_table_names():
        return True  # nothing to do; treat as present
    return COLUMN in {c["name"] for c in insp.get_columns(TABLE)}


def upgrade() -> None:
    bind = op.get_bind()
    if _has_column(bind):
        return
    # server_default backfills every existing row to the website-APK channel
    # (all current rows are website APK listings).
    op.add_column(
        TABLE,
        sa.Column(
            COLUMN,
            sa.Text(),
            nullable=False,
            server_default="website_apk",
        ),
    )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if TABLE in insp.get_table_names() and COLUMN in {
        c["name"] for c in insp.get_columns(TABLE)
    }:
        op.drop_column(TABLE, COLUMN)
