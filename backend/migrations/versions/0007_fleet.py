"""Add fleet_imports, fleet_pings and fleet_summary_imports tables.

Revision ID: 0007_fleet
Revises: 0006_video
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007_fleet"
down_revision: str | None = "0006_video"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "fleet_imports",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("source", sa.String(length=200), nullable=False),
        sa.Column("format", sa.String(length=32), nullable=False),
        sa.Column("speed_unit", sa.String(length=16), nullable=False),
        sa.Column("accepted_count", sa.Integer(), nullable=False),
        sa.Column("excluded_count", sa.Integer(), nullable=False),
        sa.Column("exclusion_counts_json", sa.Text(), nullable=False),
        sa.Column("payload_hash", sa.String(length=64), nullable=False),
        sa.Column("retention_days", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_fleet_imports_project_id", "fleet_imports", ["project_id"])

    op.create_table(
        "fleet_pings",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("import_id", sa.String(length=64), sa.ForeignKey("fleet_imports.id", ondelete="CASCADE"), nullable=False),
        sa.Column("ping_id", sa.String(length=64), nullable=False),
        sa.Column("trip_token", sa.String(length=64), nullable=False),
        sa.Column("time_utc", sa.String(length=64), nullable=False),
        sa.Column("direction", sa.String(length=32), nullable=False),
        sa.Column("chainage_m", sa.Float(), nullable=False),
        sa.Column("speed_kmh", sa.Float(), nullable=False),
        sa.Column("stop_distance_m", sa.Float(), nullable=True),
        sa.Column("quality", sa.String(length=32), nullable=False),
        sa.Column("matched_site_id", sa.String(length=64), nullable=True),
    )
    op.create_index("ix_fleet_pings_project_site", "fleet_pings", ["project_id", "matched_site_id"])

    op.create_table(
        "fleet_summary_imports",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("site_id", sa.String(length=64), sa.ForeignKey("sites.id", ondelete="CASCADE"), nullable=False),
        sa.Column("direction", sa.String(length=32), nullable=False),
        sa.Column("source", sa.String(length=200), nullable=False),
        sa.Column("trip_count", sa.Integer(), nullable=False),
        sa.Column("approach_median_kmh", sa.Float(), nullable=True),
        sa.Column("core_median_kmh", sa.Float(), nullable=True),
        sa.Column("raw_share_above_target", sa.Float(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_fleet_summary_imports_project_id", "fleet_summary_imports", ["project_id"])


def downgrade() -> None:
    op.drop_index("ix_fleet_summary_imports_project_id", table_name="fleet_summary_imports")
    op.drop_table("fleet_summary_imports")
    op.drop_index("ix_fleet_pings_project_site", table_name="fleet_pings")
    op.drop_table("fleet_pings")
    op.drop_index("ix_fleet_imports_project_id", table_name="fleet_imports")
    op.drop_table("fleet_imports")
