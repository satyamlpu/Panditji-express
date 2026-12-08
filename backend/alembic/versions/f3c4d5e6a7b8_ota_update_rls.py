"""OTA: RLS lockdown + Data-API revoke on ota_update

Revision ID: f3c4d5e6a7b8
Revises: e1b2c3d4e5f6
Create Date: 2026-12-07 02:00:00.000000

Defense-in-depth for the ``ota_update`` table on PostgreSQL: enable Row Level
Security (owner bypass — the app connects as the table owner) and REVOKE all
Data-API (PostgREST) access from the Supabase ``anon`` / ``authenticated``
roles, so the table is never reachable from a public API key. Guarded by role
existence, so it is a no-op on CI Postgres (no Supabase roles) and on SQLite
(RLS is Postgres-only). Mirrors ``e7a1b2c3d4f5`` / ``e9f2a1b3c4d7``.

``ota_update`` holds no user data, but it drives what code every install runs —
so it must be backend-internal only, never anon/authenticated-reachable.
"""

from __future__ import annotations

from collections.abc import Sequence

from sqlalchemy import inspect

from alembic import op

revision: str = "f3c4d5e6a7b8"
down_revision: str | None = "e1b2c3d4e5f6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "ota_update"


def _has_table() -> bool:
    return _TABLE in inspect(op.get_bind()).get_table_names()


def _lockdown_sql() -> str:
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
    if bind.dialect.name == "postgresql" and _has_table():
        op.execute(_lockdown_sql())


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql" and _has_table():
        op.execute(f"ALTER TABLE public.{_TABLE} DISABLE ROW LEVEL SECURITY")
