"""CLI entrypoint executed inside optional .venv-vision for isolated CPU pixel inference."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from app.modules.video.detector import run_local_pixel_inference


def main() -> int:
    req = json.loads(sys.stdin.read())
    res = run_local_pixel_inference(
        Path(req["models_dir"]),
        Path(req["video_path"]),
        calibration=req["calibration"],
        target_kmh=req.get("target_kmh"),
        direction=str(req.get("direction", "inbound")),
        condition=str(req.get("condition", "unknown")),
        require_uncertainty=bool(req.get("require_uncertainty", True)),
    )
    sys.stdout.write(json.dumps(res))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
