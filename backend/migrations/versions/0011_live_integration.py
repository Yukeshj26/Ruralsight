"""Additive migration for Stages 1-4: site/audit live fields, pairing auth & phone journeys.

Revision ID: 0011_live_integration
Revises: 0010_field_gps
Create Date: 2026-12-20
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0011_live_integration"
down_revision: str | None = "0010_field_gps"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("sites") as batch:
        batch.add_column(sa.Column("village", sa.String(length=120), nullable=True))
        batch.add_column(sa.Column("district", sa.String(length=120), nullable=True))
        batch.add_column(sa.Column("road_name", sa.String(length=160), nullable=True))
        batch.add_column(sa.Column("location_status", sa.String(length=32), nullable=False, server_default="confirmed"))
        batch.add_column(sa.Column("location_source", sa.String(length=48), nullable=True))
        batch.add_column(sa.Column("phone_fix_lat", sa.Float(), nullable=True))
        batch.add_column(sa.Column("phone_fix_lon", sa.Float(), nullable=True))
        batch.add_column(sa.Column("phone_fix_accuracy_m", sa.Float(), nullable=True))
        batch.add_column(sa.Column("phone_fix_at", sa.String(length=64), nullable=True))

    with op.batch_alter_table("audits") as batch:
        batch.add_column(sa.Column("hazard_type", sa.String(length=64), nullable=True))
        batch.add_column(sa.Column("base_revision", sa.Integer(), nullable=True))

    op.create_table(
        "pairing_codes",
        sa.Column("code_hash", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("role", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("used", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )

    op.create_table(
        "operator_sessions",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("token_hash", sa.String(length=64), nullable=False, unique=True),
        sa.Column("csrf_token", sa.String(length=64), nullable=False),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("role", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("revoked", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )

    op.create_table(
        "phone_journeys",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("trip_token", sa.String(length=64), nullable=False),
        sa.Column("consent_purpose", sa.String(length=200), nullable=False),
        sa.Column("consent_version", sa.String(length=32), nullable=False),
        sa.Column("consented_at", sa.String(length=64), nullable=False),
        sa.Column("sample_count", sa.Integer(), nullable=False),
        sa.Column("gap_count", sa.Integer(), nullable=False),
        sa.Column("speed_known_count", sa.Integer(), nullable=False),
        sa.Column("summary_json", sa.Text(), nullable=False),
        sa.Column("retention_days", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_phone_journeys_project", "phone_journeys", ["project_id"])


def downgrade() -> None:
    op.drop_index("ix_phone_journeys_project", table_name="phone_journeys")
    op.drop_table("phone_journeys")
    op.drop_table("operator_sessions")
    op.drop_table("pairing_codes")
    with op.batch_alter_table("audits") as batch:
        batch.drop_column("base_revision")
        batch.drop_column("hazard_type")
    with op.batch_alter_table("sites") as batch:
        batch.drop_column("phone_fix_at")
        batch.drop_column("phone_fix_accuracy_m")
        batch.drop_column("phone_fix_lon")
        batch.drop_column("phone_fix_lat")
        batch.drop_column("location_source")
        batch.drop_column("location_status")
        batch.drop_column("road_name")
        batch.drop_column("district")
        batch.drop_column("village")
