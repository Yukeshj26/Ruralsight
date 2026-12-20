# Village map (`geography`) — Stage 1

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Not imported by the app; navigation shows this module as Planned.

## Goal
Import village road networks, junctions and sensitive zones (schools, markets, health centres) from offline files and show them on a local map.

## Expected inputs
GeoJSON / KML / Shapefile exports from district GIS, OpenStreetMap extracts prepared offline, manually digitised points.

## Outputs
Road segments, junction nodes and zones stored per project with provenance; map layers for the web UI.

## Dependencies
Optional: shapely, pyproj (not installed). Local map tiles only.
Future dependencies stay optional and uninstalled until this stage is explicitly started.

## Acceptance example
Importing a GeoJSON file with 3 LineString roads into a FIELD project creates 3 road segments, rejects features without geometry, and shows them on the Village map.

## Files
- `Page.tsx`, `api.ts`, `types.ts`, `index.ts` — placeholders with `export {}` only
- `components/`, `hooks/` — reserved
