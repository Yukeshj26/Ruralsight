"""Add planner_options and planner_plans tables.

Revision ID: 0008_planning
Revises: 0007_fleet
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008_planning"
down_revision: str | None = "0007_fleet"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "planner_options",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("code", sa.String(length=32), nullable=False),
        sa.Column("site_id", sa.String(length=64), sa.ForeignKey("sites.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("scope", sa.Text(), nullable=False),
        sa.Column("beneficiary_group", sa.String(length=120), nullable=False),
        sa.Column("conflict_group", sa.String(length=64), nullable=True),
        sa.Column("prerequisites_json", sa.Text(), nullable=False),
        sa.Column("linked_finding_id", sa.String(length=64), nullable=True),
        sa.Column("upfront_inr", sa.Integer(), nullable=False),
        sa.Column("annual_inr", sa.Integer(), nullable=False),
        sa.Column("price_source", sa.String(length=200), nullable=False),
        sa.Column("price_date", sa.String(length=32), nullable=False),
        sa.Column("price_confirmed", sa.Boolean(), nullable=False),
        sa.Column("confidence", sa.String(length=32), nullable=False),
        sa.Column("low_points", sa.Integer(), nullable=False),
        sa.Column("high_points", sa.Integer(), nullable=False),
        sa.Column("point_rubric", sa.Text(), nullable=False),
        sa.Column("review_owner", sa.String(length=100), nullable=False),
        sa.Column("followup_measure", sa.String(length=200), nullable=False),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_planner_options_project_site", "planner_options", ["project_id", "site_id"])

    op.create_table(
        "planner_plans",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("state", sa.String(length=24), nullable=False),
        sa.Column("budget_inr", sa.Integer(), nullable=False),
        sa.Column("reserve_inr", sa.Integer(), nullable=False),
        sa.Column("horizon_years", sa.Integer(), nullable=False),
        sa.Column("mandatory_sites_json", sa.Text(), nullable=False),
        sa.Column("selected_codes_json", sa.Text(), nullable=False),
        sa.Column("result_json", sa.Text(), nullable=False),
        sa.Column("reviewer_role", sa.String(length=100), nullable=True),
        sa.Column("review_notes", sa.Text(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_planner_plans_project", "planner_plans", ["project_id"])


def downgrade() -> None:
    op.drop_index("ix_planner_plans_project", table_name="planner_plans")
    op.drop_table("planner_plans")
    op.drop_index("ix_planner_options_project_site", table_name="planner_options")
    op.drop_table("planner_options")
