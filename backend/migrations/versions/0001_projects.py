"""Create the projects table (the only foundation domain table).

Revision ID: 0001_projects
Revises:
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0001_projects"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "projects",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("mode", sa.String(length=5), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("mode IN ('DEMO', 'FIELD')", name="ck_projects_mode"),
        sa.CheckConstraint(
            "length(name) BETWEEN 1 AND 100 AND name = trim(name)", name="ck_projects_name"
        ),
    )
    op.create_index("ix_projects_created_at", "projects", ["created_at"])
    # A project's mode is immutable, even for direct SQL updates.
    op.execute(
        """
        CREATE TRIGGER trg_projects_mode_immutable
        BEFORE UPDATE OF mode ON projects
        WHEN NEW.mode IS NOT OLD.mode
        BEGIN
            SELECT RAISE(ABORT, 'project mode is immutable');
        END;
        """
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_projects_mode_immutable")
    op.drop_index("ix_projects_created_at", table_name="projects")
    op.drop_table("projects")
