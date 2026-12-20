"""CLI entrypoint executed inside optional .venv-vision for isolated CPU vision tasks."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from app.modules.video.detector import (
    extract_reference_frame,
    probe_and_validate_video,
    run_local_pixel_inference,
    run_yolo_self_test,
)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--mode",
        choices=("infer", "validate-video", "extract-frame", "self-test"),
        default="infer",
    )
    args = parser.parse_args()
    req = json.loads(sys.stdin.read() or "{}")

    if args.mode == "validate-video":
        res = probe_and_validate_video(
            Path(req["video_path"]),
            max_duration_s=int(req.get("max_duration_s", 180)),
        )
    elif args.mode == "extract-frame":
        res = extract_reference_frame(
            Path(req["video_path"]),
            Path(req["out_jpeg"]),
            timestamp_s=float(req.get("timestamp_s", 0.0)),
        )
    elif args.mode == "self-test":
        sp = Path(req["sample_image"]) if req.get("sample_image") else None
        res = run_yolo_self_test(
            Path(req["models_dir"]),
            Path(req["diagnostics_dir"]),
            sample_image=sp,
        )
    else:
        res = run_local_pixel_inference(
            Path(req["models_dir"]),
            Path(req["video_path"]),
            calibration=req.get("calibration"),
            target_kmh=req.get("target_kmh"),
            direction=str(req.get("direction", "inbound")),
            condition=str(req.get("condition", "unknown")),
            conf_threshold=float(req.get("conf_threshold", 0.25)),
            require_uncertainty=bool(req.get("require_uncertainty", True)),
        )
    sys.stdout.write(json.dumps(res))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
