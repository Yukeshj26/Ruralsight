"""Add audit, packet, media, finding and finding_history tables.

Revision ID: 0005_audits
Revises: 0004_visibility
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0005_audits"
down_revision: str | None = "0004_visibility"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "audits",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("site_id", sa.String(length=64), sa.ForeignKey("sites.id", ondelete="CASCADE"), nullable=False),
        sa.Column("survey_id", sa.String(length=64), nullable=True),
        sa.Column("direction", sa.String(length=32), nullable=False),
        sa.Column("observer_role", sa.String(length=100), nullable=False),
        sa.Column("observed_at", sa.String(length=64), nullable=False),
        sa.Column("observation_point", sa.String(length=200), nullable=False),
        sa.Column("conditions", sa.String(length=64), nullable=False),
        sa.Column("people_exposed_json", sa.Text(), nullable=False),
        sa.Column("checklist_json", sa.Text(), nullable=False),
        sa.Column("night_visibility", sa.String(length=32), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.Column("source", sa.String(length=200), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_audits_project_site", "audits", ["project_id", "site_id"])

    op.create_table(
        "audit_packets",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("survey_id", sa.String(length=64), nullable=False),
        sa.Column("payload_hash", sa.String(length=64), nullable=False),
        sa.Column("payload_json", sa.Text(), nullable=False),
        sa.Column("audit_id", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_audit_packets_project_survey", "audit_packets", ["project_id", "survey_id"])

    op.create_table(
        "audit_media",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("audit_id", sa.String(length=64), sa.ForeignKey("audits.id", ondelete="CASCADE"), nullable=False),
        sa.Column("mime_type", sa.String(length=64), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("raw_filename", sa.String(length=128), nullable=False),
        sa.Column("preview_filename", sa.String(length=128), nullable=False),
        sa.Column("retention_days", sa.Integer(), nullable=False),
        sa.Column("annotations_json", sa.Text(), nullable=False),
        sa.Column("deleted", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_audit_media_project_id", "audit_media", ["project_id"])

    op.create_table(
        "findings",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("site_id", sa.String(length=64), sa.ForeignKey("sites.id", ondelete="CASCADE"), nullable=False),
        sa.Column("audit_id", sa.String(length=64), sa.ForeignKey("audits.id", ondelete="SET NULL"), nullable=True),
        sa.Column("subject", sa.String(length=200), nullable=False),
        sa.Column("category", sa.String(length=64), nullable=False),
        sa.Column("state", sa.String(length=24), nullable=False),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.Column("source", sa.String(length=200), nullable=False),
        sa.Column("severity_rationale", sa.Text(), nullable=False),
        sa.Column("uncertainty", sa.Text(), nullable=False),
        sa.Column("night_status", sa.String(length=32), nullable=False),
        sa.Column("reviewer_role", sa.String(length=100), nullable=True),
        sa.Column("owner_role", sa.String(length=100), nullable=True),
        sa.Column("due_date", sa.String(length=32), nullable=True),
        sa.Column("rejection_reason", sa.Text(), nullable=True),
        sa.Column("evidence_ids_json", sa.Text(), nullable=False),
        sa.Column("linked_layout_id", sa.String(length=64), nullable=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(
            "state IN ('reported', 'confirmed', 'proposed', 'approved', 'completed', 'checked', 'reopened', 'rejected')",
            name="ck_findings_state",
        ),
    )
    op.create_index("ix_findings_project_site", "findings", ["project_id", "site_id"])

    op.create_table(
        "finding_history",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("finding_id", sa.String(length=64), sa.ForeignKey("findings.id", ondelete="CASCADE"), nullable=False),
        sa.Column("from_state", sa.String(length=24), nullable=True),
        sa.Column("to_state", sa.String(length=24), nullable=False),
        sa.Column("actor_role", sa.String(length=100), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_finding_history_finding", "finding_history", ["project_id", "finding_id"])


def downgrade() -> None:
    op.drop_index("ix_finding_history_finding", table_name="finding_history")
    op.drop_table("finding_history")
    op.drop_index("ix_findings_project_site", table_name="findings")
    op.drop_table("findings")
    op.drop_index("ix_audit_media_project_id", table_name="audit_media")
    op.drop_table("audit_media")
    op.drop_index("ix_audit_packets_project_survey", table_name="audit_packets")
    op.drop_table("audit_packets")
    op.drop_index("ix_audits_project_site", table_name="audits")
    op.drop_table("audits")
