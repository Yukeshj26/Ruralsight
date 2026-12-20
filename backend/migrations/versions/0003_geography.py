"""Add geography tables: corridors, sites, corridor_features, import_previews.

Revision ID: 0003_geography
Revises: 0002_foundation
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003_geography"
down_revision: str | None = "0002_foundation"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "corridors",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("code", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("length_m", sa.Float(), nullable=False),
        sa.Column("time_zone", sa.String(length=64), nullable=False),
        sa.Column("direction_increasing", sa.String(length=32), nullable=False),
        sa.Column("target_kmh", sa.Float(), nullable=True),
        sa.Column("verified_speed_limit_kmh", sa.Float(), nullable=True),
        sa.Column("limit_source", sa.String(length=200), nullable=True),
        sa.Column("limit_direction", sa.String(length=32), nullable=True),
        sa.Column("limit_vehicle_class", sa.String(length=64), nullable=True),
        sa.Column("limit_effective_at", sa.String(length=64), nullable=True),
        sa.Column("approach_start_u_m", sa.Float(), nullable=False),
        sa.Column("approach_end_u_m", sa.Float(), nullable=False),
        sa.Column("transition_start_u_m", sa.Float(), nullable=False),
        sa.Column("transition_end_u_m", sa.Float(), nullable=False),
        sa.Column("core_start_u_m", sa.Float(), nullable=False),
        sa.Column("core_end_u_m", sa.Float(), nullable=False),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.Column("source", sa.String(length=200), nullable=False),
        sa.Column("licence", sa.String(length=120), nullable=False),
        sa.Column("crs", sa.String(length=64), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("length_m > 0", name="ck_corridors_length"),
    )
    op.create_index("ix_corridors_project", "corridors", ["project_id"])

    op.create_table(
        "sites",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("corridor_id", sa.String(length=64), sa.ForeignKey("corridors.id", ondelete="CASCADE"), nullable=False),
        sa.Column("code", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("centre_m", sa.Float(), nullable=False),
        sa.Column("feature_type", sa.String(length=64), nullable=False),
        sa.Column("users_json", sa.Text(), nullable=False),
        sa.Column("lat", sa.Float(), nullable=True),
        sa.Column("lon", sa.Float(), nullable=True),
        sa.Column("local_x", sa.Float(), nullable=True),
        sa.Column("local_y", sa.Float(), nullable=True),
        sa.Column("crs", sa.String(length=64), nullable=False),
        sa.Column("accuracy_m", sa.Float(), nullable=True),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.Column("source", sa.String(length=200), nullable=False),
        sa.Column("licence", sa.String(length=120), nullable=False),
        sa.Column("contributor_role", sa.String(length=100), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("centre_m >= 0", name="ck_sites_centre"),
    )
    op.create_index("ix_sites_project_corridor", "sites", ["project_id", "corridor_id"])

    op.create_table(
        "corridor_features",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("corridor_id", sa.String(length=64), sa.ForeignKey("corridors.id", ondelete="CASCADE"), nullable=False),
        sa.Column("site_id", sa.String(length=64), sa.ForeignKey("sites.id", ondelete="SET NULL"), nullable=True),
        sa.Column("feature_type", sa.String(length=48), nullable=False),
        sa.Column("label", sa.String(length=160), nullable=False),
        sa.Column("chainage_m", sa.Float(), nullable=True),
        sa.Column("lat", sa.Float(), nullable=True),
        sa.Column("lon", sa.Float(), nullable=True),
        sa.Column("crs", sa.String(length=64), nullable=False),
        sa.Column("verified", sa.Boolean(), nullable=False),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.Column("source", sa.String(length=200), nullable=False),
        sa.Column("licence", sa.String(length=120), nullable=False),
        sa.Column("accuracy_m", sa.Float(), nullable=True),
        sa.Column("contributor_role", sa.String(length=100), nullable=False),
        sa.Column("observed_date", sa.String(length=32), nullable=True),
        sa.Column("properties_json", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_corridor_features_project", "corridor_features", ["project_id", "corridor_id"])

    op.create_table(
        "import_previews",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("corridor_id", sa.String(length=64), sa.ForeignKey("corridors.id", ondelete="CASCADE"), nullable=False),
        sa.Column("format", sa.String(length=16), nullable=False),
        sa.Column("valid_rows_json", sa.Text(), nullable=False),
        sa.Column("error_rows_json", sa.Text(), nullable=False),
        sa.Column("payload_hash", sa.String(length=64), nullable=False),
        sa.Column("committed", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_import_previews_project_id", "import_previews", ["project_id"])


def downgrade() -> None:
    op.drop_index("ix_import_previews_project_id", table_name="import_previews")
    op.drop_table("import_previews")
    op.drop_index("ix_corridor_features_project", table_name="corridor_features")
    op.drop_table("corridor_features")
    op.drop_index("ix_sites_project_corridor", table_name="sites")
    op.drop_table("sites")
    op.drop_index("ix_corridors_project", table_name="corridors")
    op.drop_table("corridors")
