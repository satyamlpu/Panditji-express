"""marketplace refresh tokens (customer / pandit silent access-token renewal)

Revision ID: c7e1f2a3b4d5
Revises: b7c8d9e0f1a2
Create Date: 2026-12-07 00:00:00.000000

Additive and drift-safe. Creates a single marketplace table, ``mp_refresh_token``,
holding rotating refresh tokens for the two phone+OTP principal kinds (customer,
pandit) so the mobile apps can renew the short-lived (15-minute) access token
silently instead of logging the user out. Only the token id (``jti``) is stored,
never the token string.

The table is created only if it is not already present (idempotent re-run /
drift tolerance). Matching ``e9f2a1b3c4d7`` / ``e7a1b2c3d4f5``, RLS is ENABLEd on
PostgreSQL and all Data-API (PostgREST) access is revoked from anon/authenticated,
so the table is NOT reachable via the Supabase Data API — the backend connects as
the ``postgres`` owner, which bypasses RLS. On SQLite (dev/test) the RLS block is
a no-op. No existing table or row is touched, so the migration is safe to roll
back (the downgrade simply drops the new table).
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy import inspect

import app.db.types  # custom column types (e.g. GUID) used in migrations
from alembic import op

revision: str = "c7e1f2a3b4d5"
down_revision: str | None = "b7c8d9e0f1a2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "mp_refresh_token"


def _existing_tables() -> set[str]:
    return set(inspect(op.get_bind()).get_table_names())


def _rls_lockdown_sql() -> str:
    revokes = []
    for role in ("anon", "authenticated"):
        revokes.append(
            f"  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{role}') THEN\n"
            f"    EXECUTE 'REVOKE ALL ON public.{_TABLE} FROM {role}';\n"
            f"  END IF;"
        )
    return (
        "DO $$\nBEGIN\n"
        f"  EXECUTE 'ALTER TABLE public.{_TABLE} ENABLE ROW LEVEL SECURITY';\n"
        + "\n".join(revokes)
        + "\nEND $$;"
    )


def upgrade() -> None:
    bind = op.get_bind()
    if _TABLE not in _existing_tables():
        op.create_table(
            _TABLE,
            sa.Column("jti", sa.String(), nullable=False),
            sa.Column("principal_id", app.db.types.GUID(), nullable=False),
            sa.Column("principal_kind", sa.String(), nullable=False),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("revoked", sa.Boolean(), nullable=False),
            sa.Column("id", app.db.types.GUID(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.CheckConstraint(
                "principal_kind IN ('customer', 'pandit')",
                name="ck_mp_refresh_token_kind",
            ),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index(
            "ix_mp_refresh_token_jti", _TABLE, ["jti"], unique=True
        )
        op.create_index(
            "ix_mp_refresh_token_principal",
            _TABLE,
            ["principal_kind", "principal_id"],
        )

    if bind.dialect.name == "postgresql":
        op.execute(_rls_lockdown_sql())


def downgrade() -> None:
    if _TABLE in _existing_tables():
        op.drop_index("ix_mp_refresh_token_principal", table_name=_TABLE)
        op.drop_index("ix_mp_refresh_token_jti", table_name=_TABLE)
        op.drop_table(_TABLE)
