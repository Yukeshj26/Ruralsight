"""Additive migration for video result provenance and validation metadata.

Revision ID: 0012_repair_provenance
Revises: 0011_live_integration
Create Date: 2026-12-20
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0012_repair_provenance"
down_revision: str | None = "0011_live_integration"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("video_jobs") as batch:
        batch.add_column(sa.Column("result_provenance", sa.String(length=32), nullable=True))
        batch.add_column(sa.Column("video_sha256", sa.String(length=64), nullable=True))
        batch.add_column(sa.Column("video_duration_s", sa.Float(), nullable=True))
        batch.add_column(sa.Column("video_width", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("video_height", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("video_fps", sa.Float(), nullable=True))
        batch.add_column(sa.Column("video_validated", sa.Boolean(), nullable=False, server_default=sa.false()))
        batch.add_column(sa.Column("video_error", sa.Text(), nullable=True))
        batch.add_column(sa.Column("active_worker_job_id", sa.String(length=64), nullable=True))
        batch.add_column(sa.Column("calibration_hash", sa.String(length=64), nullable=True))
        batch.add_column(sa.Column("result_calibration_hash", sa.String(length=64), nullable=True))
        batch.add_column(sa.Column("result_video_sha256", sa.String(length=64), nullable=True))

    # Label any pre-existing ambiguous video_file results as unverified_legacy.
    op.execute(
        "UPDATE video_jobs SET result_provenance = 'unverified_legacy' "
        "WHERE result_json IS NOT NULL AND source_mode = 'video_file'"
    )
    op.execute(
        "UPDATE video_jobs SET result_provenance = 'manual_timing' "
        "WHERE result_json IS NOT NULL AND source_mode = 'timing_only'"
    )


def downgrade() -> None:
    with op.batch_alter_table("video_jobs") as batch:
        batch.drop_column("result_video_sha256")
        batch.drop_column("result_calibration_hash")
        batch.drop_column("calibration_hash")
        batch.drop_column("active_worker_job_id")
        batch.drop_column("video_error")
        batch.drop_column("video_validated")
        batch.drop_column("video_fps")
        batch.drop_column("video_height")
        batch.drop_column("video_width")
        batch.drop_column("video_duration_s")
        batch.drop_column("video_sha256")
        batch.drop_column("result_provenance")
