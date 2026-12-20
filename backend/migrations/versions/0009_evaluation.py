"""Add work_orders, follow_ups and evaluation_comparisons tables.

Revision ID: 0009_evaluation
Revises: 0008_planning
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0009_evaluation"
down_revision: str | None = "0008_planning"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "work_orders",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("site_id", sa.String(length=64), sa.ForeignKey("sites.id", ondelete="CASCADE"), nullable=False),
        sa.Column("plan_id", sa.String(length=64), nullable=True),
        sa.Column("option_code", sa.String(length=32), nullable=True),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("state", sa.String(length=24), nullable=False),
        sa.Column("estimated_cost_inr", sa.Integer(), nullable=False),
        sa.Column("actual_cost_inr", sa.Integer(), nullable=True),
        sa.Column("implementation_date", sa.String(length=32), nullable=True),
        sa.Column("scheduled_check_date", sa.String(length=32), nullable=True),
        sa.Column("responsible_role", sa.String(length=100), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_work_orders_project_site", "work_orders", ["project_id", "site_id"])

    op.create_table(
        "follow_ups",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("site_id", sa.String(length=64), sa.ForeignKey("sites.id", ondelete="CASCADE"), nullable=False),
        sa.Column("work_order_id", sa.String(length=64), sa.ForeignKey("work_orders.id", ondelete="SET NULL"), nullable=True),
        sa.Column("outcome_kind", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("observed_at", sa.String(length=64), nullable=False),
        sa.Column("time_of_day", sa.String(length=32), nullable=False),
        sa.Column("method", sa.String(length=32), nullable=False),
        sa.Column("measured_value", sa.Float(), nullable=True),
        sa.Column("units", sa.String(length=32), nullable=False),
        sa.Column("observer_role", sa.String(length=100), nullable=False),
        sa.Column("reopen_reason", sa.Text(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_follow_ups_project_site", "follow_ups", ["project_id", "site_id"])

    op.create_table(
        "evaluation_comparisons",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("label", sa.String(length=240), nullable=False),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.Column("result_json", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_evaluation_comparisons_project_id", "evaluation_comparisons", ["project_id"])


def downgrade() -> None:
    op.drop_index("ix_evaluation_comparisons_project_id", table_name="evaluation_comparisons")
    op.drop_table("evaluation_comparisons")
    op.drop_index("ix_follow_ups_project_site", table_name="follow_ups")
    op.drop_table("follow_ups")
    op.drop_index("ix_work_orders_project_site", table_name="work_orders")
    op.drop_table("work_orders")
