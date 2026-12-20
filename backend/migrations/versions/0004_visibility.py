"""Add visibility_layouts and visibility_comparisons tables.

Revision ID: 0004_visibility
Revises: 0003_geography
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004_visibility"
down_revision: str | None = "0003_geography"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "visibility_layouts",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("site_id", sa.String(length=64), sa.ForeignKey("sites.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("is_baseline", sa.Boolean(), nullable=False),
        sa.Column("parent_layout_id", sa.String(length=64), nullable=True),
        sa.Column("near_edge_m", sa.Float(), nullable=False),
        sa.Column("right_lane_m", sa.Float(), nullable=False),
        sa.Column("left_lane_m", sa.Float(), nullable=False),
        sa.Column("window_m", sa.Float(), nullable=False),
        sa.Column("setback_m", sa.Float(), nullable=False),
        sa.Column("obstacles_json", sa.Text(), nullable=False),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.Column("source", sa.String(length=200), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_vis_layouts_project_site", "visibility_layouts", ["project_id", "site_id"])

    op.create_table(
        "visibility_comparisons",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("site_id", sa.String(length=64), sa.ForeignKey("sites.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("baseline_layout_id", sa.String(length=64), sa.ForeignKey("visibility_layouts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("proposed_layout_id", sa.String(length=64), sa.ForeignKey("visibility_layouts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("delta_left_m", sa.Float(), nullable=False),
        sa.Column("delta_right_m", sa.Float(), nullable=False),
        sa.Column("snapshot_json", sa.Text(), nullable=False),
        sa.Column("actor_role", sa.String(length=100), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_vis_comparisons_project_site", "visibility_comparisons", ["project_id", "site_id"])


def downgrade() -> None:
    op.drop_index("ix_vis_comparisons_project_site", table_name="visibility_comparisons")
    op.drop_table("visibility_comparisons")
    op.drop_index("ix_vis_layouts_project_site", table_name="visibility_layouts")
    op.drop_table("visibility_layouts")
