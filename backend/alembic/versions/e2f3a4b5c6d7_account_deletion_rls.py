"""account-deletion request table — RLS lockdown (Data-API revoke)

Revision ID: e2f3a4b5c6d7
Revises: d2e3f4a5b6c7
Create Date: 2026-12-09

`mp_account_deletion_request` (created in d2e3f4a5b6c7) holds sensitive
account-deletion records — contact details and the principal id of the account
being erased. Matching the established pattern (``c7e1f2a3b4d5`` /
``e9f2a1b3c4d7`` / ``e7a1b2c3d4f5``), this migration ENABLEs Row Level Security on
PostgreSQL and REVOKEs all Data-API (PostgREST) access from the ``anon`` and
``authenticated`` roles, so the table is NOT reachable via the Supabase Data API.
The backend connects as the ``postgres`` owner (``rolbypassrls = t``), so
application queries continue to work; only outside/anon access is denied.

Additive and drift-safe: PostgreSQL-only, guarded, idempotent. No-op on SQLite
(dev/test) and when the table is absent. No existing table or row is touched.
"""
from __future__ import annotations

from collections.abc import Sequence

from sqlalchemy import inspect

from alembic import op

revision: str = "e2f3a4b5c6d7"
down_revision: str | None = "d2e3f4a5b6c7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "mp_account_deletion_request"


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
    if bind.dialect.name == "postgresql" and _TABLE in _existing_tables():
        op.execute(_rls_lockdown_sql())


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql" and _TABLE in _existing_tables():
        op.execute(f"ALTER TABLE public.{_TABLE} DISABLE ROW LEVEL SECURITY")
