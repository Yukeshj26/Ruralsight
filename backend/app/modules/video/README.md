# Video speed (`video`) — Stage 4

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Nothing in this folder is imported or routed.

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
- `__init__.py` — Package marker for the Video speed module.
- `models.py` — ORM models for Video speed (new Alembic migration required).
- `schemas.py` — Pydantic request/response schemas for Video speed.
- `repository.py` — Persistence access for Video speed records.
- `service.py` — Application service orchestrating Video speed use cases.
- `router.py` — HTTP routes for Video speed; register in app/api/router.py only when implemented.
- `calculations.py` — Pure calculation functions for Video speed.
- `detector.py` — Vehicle detector wrapper for a local ONNX model (CPU only).
- `tracker.py` — Multi-object tracking across frames.
- `calibration.py` — Pixel-to-metre calibration from two reference lines.
- `speed.py` — Speed estimation and uncertainty from tracks and calibration.
