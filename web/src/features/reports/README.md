# Reports (`reports`) — Stage 8

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Not imported by the app; navigation shows this module as Planned.

## Goal
Produce offline reports for district review with personal data redacted.

## Expected inputs
Project data from implemented modules, report template choice.

## Outputs
Locally saved report files under runtime/exports.

## Dependencies
Optional: a PDF library (not installed).
Future dependencies stay optional and uninstalled until this stage is explicitly started.

## Acceptance example
Exporting a FIELD project report writes a file to runtime/exports with faces/number plates and names redacted and DEMO data clearly labelled.

## Files
- `Page.tsx`, `api.ts`, `types.ts`, `index.ts` — placeholders with `export {}` only
- `components/`, `hooks/` — reserved
