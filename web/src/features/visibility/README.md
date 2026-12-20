# Junction visibility (`visibility`) — Stage 2

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Not imported by the app; navigation shows this module as Planned.

## Goal
Estimate sight distance and visibility triangles at junctions and compare against IRC guidance for the design speed.

## Expected inputs
Junction geometry from the geography module, approach speeds, obstruction measurements entered in the field.

## Outputs
Per-approach available vs required sight distance, deficiency flags with uncertainty notes.

## Dependencies
Optional: shapely, pyproj (not installed).
Future dependencies stay optional and uninstalled until this stage is explicitly started.

## Acceptance example
For an approach with design speed 50 km/h and measured clear sight 40 m, the module reports a deficiency against the configured stopping sight distance table.

## Files
- `Page.tsx`, `api.ts`, `types.ts`, `index.ts` — placeholders with `export {}` only
- `components/`, `hooks/` — reserved
