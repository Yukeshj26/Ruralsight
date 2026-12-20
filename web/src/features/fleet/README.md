# Bus GPS (`fleet`) — Stage 5

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Not imported by the app; navigation shows this module as Planned.

## Goal
Ingest bus GPS logs, match them to the local road network and derive speed and harsh-braking indicators per segment.

## Expected inputs
CSV/GPX GPS logs from bus operators (timestamp, lat, lon, speed).

## Outputs
Map-matched traces and per-segment metrics (speed percentiles, harsh events).

## Dependencies
Optional: shapely (not installed).
Future dependencies stay optional and uninstalled until this stage is explicitly started.

## Acceptance example
A CSV with 1,000 points is ingested, matched to known segments and produces an 85th percentile speed per segment.

## Files
- `Page.tsx`, `api.ts`, `types.ts`, `index.ts` — placeholders with `export {}` only
- `components/`, `hooks/` — reserved
