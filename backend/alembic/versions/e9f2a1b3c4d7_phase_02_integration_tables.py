"""phase 02 integration tables (payments webhook dedup, location trail,
notification delivery, integration audit) + RLS

Revision ID: e9f2a1b3c4d7
Revises: de1035e6959b
Create Date: 2026-12-01 00:00:00.000000

Additive and drift-safe. Creates four marketplace tables that back the Phase-02
integration seams (Razorpay webhook idempotency, booking location history,
notification delivery attempts, third-party integration audit). Each table is
created only if it is not already present (idempotent re-run / drift tolerance),
and — matching ``e7a1b2c3d4f5`` — RLS is ENABLEd on every new table on
PostgreSQL so a freshly created table is NOT reachable via the Supabase Data API
(PostgREST). The backend connects as the ``postgres`` owner, which bypasses RLS;
non-owner roles (anon/authenticated) are denied. On SQLite (dev/test) the RLS
block is a no-op.
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy import inspect

import app.db.types  # custom column types (e.g. GUID) used in migrations
from alembic import op

revision: str = "e9f2a1b3c4d7"
down_revision: str | None = "de1035e6959b"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


# New tables, in dependency order. Kept here so upgrade/downgrade and the RLS
# block all iterate the same list.
_NEW_TABLES: tuple[str, ...] = (
    "mp_payment_webhook_event",
    "mp_booking_location_event",
    "mp_notification_delivery_attempt",
    "mp_integration_audit_log",
)


def _existing_tables() -> set[str]:
    return set(inspect(op.get_bind()).get_table_names())


# Defense-in-depth for every NEW table on PostgreSQL: enable RLS (owner bypass)
# and remove any Data-API (PostgREST) access from anon/authenticated. Guarded by
# role existence so it's a no-op on CI Postgres (no Supabase roles). Mirrors the
# style of e7a1b2c3d4f5; a new table left out of this becomes anon-reachable.
def _rls_lockdown_sql() -> str:
    enables = "\n".join(
        f"  EXECUTE 'ALTER TABLE public.{t} ENABLE ROW LEVEL SECURITY';"
        for t in _NEW_TABLES
    )
    revokes = []
    for role in ("anon", "authenticated"):
        per_table = "\n".join(
            f"      EXECUTE 'REVOKE ALL ON public.{t} FROM {role}';"
            for t in _NEW_TABLES
        )
        revokes.append(
            f"  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{role}') THEN\n"
            f"{per_table}\n"
            f"  END IF;"
        )
    return "DO $$\nBEGIN\n" + enables + "\n" + "\n".join(revokes) + "\nEND $$;"


def upgrade() -> None:
    bind = op.get_bind()
    existing = _existing_tables()

    if "mp_payment_webhook_event" not in existing:
        op.create_table(
            "mp_payment_webhook_event",
            sa.Column("provider", sa.String(), nullable=False),
            sa.Column("event_id", sa.String(), nullable=False),
            sa.Column("payload", sa.JSON(), nullable=True),
            sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("processed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("id", app.db.types.GUID(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("event_id", name="uq_payment_webhook_event_id"),
        )
        op.create_index(
            "ix_mp_payment_webhook_event_event_id",
            "mp_payment_webhook_event",
            ["event_id"],
        )

    if "mp_booking_location_event" not in existing:
        op.create_table(
            "mp_booking_location_event",
            sa.Column("booking_id", app.db.types.GUID(), nullable=False),
            sa.Column("lat", sa.Float(), nullable=False),
            sa.Column("lng", sa.Float(), nullable=False),
            sa.Column("accuracy_m", sa.Float(), nullable=True),
            sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("id", app.db.types.GUID(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(
                ["booking_id"], ["mp_booking.id"], ondelete="CASCADE"
            ),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index(
            "ix_mp_booking_location_event_booking_id",
            "mp_booking_location_event",
            ["booking_id"],
        )
        op.create_index(
            "ix_booking_location_booking_time",
            "mp_booking_location_event",
            ["booking_id", "recorded_at"],
        )

    if "mp_notification_delivery_attempt" not in existing:
        op.create_table(
            "mp_notification_delivery_attempt",
            sa.Column("notification_id", app.db.types.GUID(), nullable=False),
            sa.Column("channel", sa.String(), nullable=False),
            sa.Column("status", sa.String(), nullable=False),
            sa.Column("attempts", sa.Integer(), nullable=False),
            sa.Column("last_error", sa.Text(), nullable=True),
            sa.Column("id", app.db.types.GUID(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(
                ["notification_id"], ["mp_notification.id"], ondelete="CASCADE"
            ),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index(
            "ix_mp_notification_delivery_attempt_notification_id",
            "mp_notification_delivery_attempt",
            ["notification_id"],
        )
        op.create_index(
            "ix_notif_delivery_notification",
            "mp_notification_delivery_attempt",
            ["notification_id", "channel"],
        )

    if "mp_integration_audit_log" not in existing:
        op.create_table(
            "mp_integration_audit_log",
            sa.Column("provider", sa.String(), nullable=False),
            sa.Column("action", sa.String(), nullable=False),
            sa.Column("ref", sa.String(), nullable=True),
            sa.Column("meta", sa.JSON(), nullable=True),
            sa.Column("id", app.db.types.GUID(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index(
            "ix_mp_integration_audit_log_ref",
            "mp_integration_audit_log",
            ["ref"],
        )
        op.create_index(
            "ix_integration_audit_provider_time",
            "mp_integration_audit_log",
            ["provider", "created_at"],
        )

    # RLS + Data-API revoke for the new tables (PostgreSQL only).
    if bind.dialect.name == "postgresql":
        op.execute(_rls_lockdown_sql())


def downgrade() -> None:
    existing = _existing_tables()
    # Drop in reverse dependency order; indexes go with the table.
    if "mp_integration_audit_log" in existing:
        op.drop_index(
            "ix_integration_audit_provider_time", table_name="mp_integration_audit_log"
        )
        op.drop_index(
            "ix_mp_integration_audit_log_ref", table_name="mp_integration_audit_log"
        )
        op.drop_table("mp_integration_audit_log")
    if "mp_notification_delivery_attempt" in existing:
        op.drop_index(
            "ix_notif_delivery_notification",
            table_name="mp_notification_delivery_attempt",
        )
        op.drop_index(
            "ix_mp_notification_delivery_attempt_notification_id",
            table_name="mp_notification_delivery_attempt",
        )
        op.drop_table("mp_notification_delivery_attempt")
    if "mp_booking_location_event" in existing:
        op.drop_index(
            "ix_booking_location_booking_time",
            table_name="mp_booking_location_event",
        )
        op.drop_index(
            "ix_mp_booking_location_event_booking_id",
            table_name="mp_booking_location_event",
        )
        op.drop_table("mp_booking_location_event")
    if "mp_payment_webhook_event" in existing:
        op.drop_index(
            "ix_mp_payment_webhook_event_event_id",
            table_name="mp_payment_webhook_event",
        )
        op.drop_table("mp_payment_webhook_event")
