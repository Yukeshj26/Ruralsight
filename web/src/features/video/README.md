# Video speed (`video`) — Stage 4

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Not imported by the app; navigation shows this module as Planned.

## Goal
Estimate vehicle speeds from locally recorded roadside video using on-device detection and tracking with explicit calibration.

## Expected inputs
Video files on the laptop, calibration marks (known distance between two lines), camera metadata.

## Outputs
Per-vehicle speed estimates with confidence intervals and the calibration used.

## Dependencies
Optional: opencv-python, onnxruntime and a local detector model in models/ (none installed or downloaded).
Future dependencies stay optional and uninstalled until this stage is explicitly started.

## Acceptance example
A calibrated 1-minute clip yields per-vehicle speeds whose uncertainty is reported; uncalibrated clips are refused.

## Files
- `Page.tsx`, `api.ts`, `types.ts`, `index.ts` — placeholders with `export {}` only
- `components/`, `hooks/` — reserved
