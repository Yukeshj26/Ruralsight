"""Add GPS coordinates and accuracy columns to audits table.

Revision ID: 0010_field_gps
Revises: 0009_evaluation
Create Date: 2026-12-20
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0010_field_gps"
down_revision: str | None = "0009_evaluation"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("audits") as batch:
        batch.add_column(sa.Column("lat", sa.Float(), nullable=True))
        batch.add_column(sa.Column("lon", sa.Float(), nullable=True))
        batch.add_column(sa.Column("gps_accuracy_m", sa.Float(), nullable=True))
        batch.add_column(sa.Column("location_source", sa.String(length=32), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("audits") as batch:
        batch.drop_column("location_source")
        batch.drop_column("gps_accuracy_m")
        batch.drop_column("lon")
        batch.drop_column("lat")
