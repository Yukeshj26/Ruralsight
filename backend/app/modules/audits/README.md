# Infrastructure audit (`audits`) — Stage 3

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Nothing in this folder is imported or routed.

## Goal
Structured road safety audit checklists captured in the field (including the offline field-form) with photos and reviewer sign-off.

## Expected inputs
Checklist responses, photos (stored locally under runtime/uploads), GPS position if available, auditor notes.

## Outputs
Audit records with findings, media references and review status.

## Dependencies
None beyond the foundation; optional Pillow for thumbnails (not installed).
Future dependencies stay optional and uninstalled until this stage is explicitly started.

## Acceptance example
An auditor submits a checklist with 2 photos for a FIELD project; a reviewer marks one finding as confirmed and the audit appears as reviewed.

## Files
- `__init__.py` — Package marker for the Infrastructure audit module.
- `models.py` — ORM models for Infrastructure audit (new Alembic migration required).
- `schemas.py` — Pydantic request/response schemas for Infrastructure audit.
- `repository.py` — Persistence access for Infrastructure audit records.
- `service.py` — Application service orchestrating Infrastructure audit use cases.
- `router.py` — HTTP routes for Infrastructure audit; register in app/api/router.py only when implemented.
- `calculations.py` — Pure calculation functions for Infrastructure audit.
- `media.py` — Local photo storage, size/type validation and EXIF location stripping.
- `review.py` — Reviewer workflow: confirm, reject or request clarification on findings.
