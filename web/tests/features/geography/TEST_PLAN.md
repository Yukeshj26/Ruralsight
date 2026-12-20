# Test plan — Village map (Stage 1)

Runner when implemented: Vitest + React Testing Library. **All cases are UNIMPLEMENTED**; this folder is excluded from active test discovery.

| # | Type | Case | Status |
|---|------|------|--------|
| 1 | Normal | Valid GeoJSON with LineStrings imports into a FIELD project | UNIMPLEMENTED |
| 2 | Normal | Zones within a buffer of a school are listed for the project | UNIMPLEMENTED |
| 3 | Failure | File without geometry is rejected with a 422 and no partial import | UNIMPLEMENTED |
| 4 | Failure | Coordinates outside India's bounding box are flagged, not silently stored | UNIMPLEMENTED |
