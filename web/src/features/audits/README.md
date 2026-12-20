# Infrastructure audit (`audits`) — Stage 3

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Not imported by the app; navigation shows this module as Planned.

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
- `Page.tsx`, `api.ts`, `types.ts`, `index.ts` — placeholders with `export {}` only
- `components/`, `hooks/` — reserved
