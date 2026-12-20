"""Save the live DEMO /api/v1/projects/{demo_id}/demo-checks response to a JSON file.

Usage:
  .venv\\Scripts\\python.exe scripts\\save_demo_checks.py --output runtime\\exports\\demo-checks.json
  (or --url http://127.0.0.1:8000 if a live server is already running)
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--url", default=None, help="Optional live base URL, e.g. http://127.0.0.1:8000")
    args = parser.parse_args()

    if args.url:
        base = args.url.rstrip("/")
        with urllib.request.urlopen(f"{base}/api/v1/projects", timeout=10) as resp:
            projects = json.loads(resp.read().decode("utf-8"))
        demo = next(p for p in projects if p["mode"] == "DEMO")
        with urllib.request.urlopen(f"{base}/api/v1/projects/{demo['id']}/demo-checks", timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    else:
        from fastapi.testclient import TestClient
        from app.config import load_settings
        from app.main import create_app

        settings = load_settings(env={})
        with TestClient(create_app(settings)) as client:
            projects = client.get("/api/v1/projects").json()
            demo = next(p for p in projects if p["mode"] == "DEMO")
            resp = client.get(f"/api/v1/projects/{demo['id']}/demo-checks")
            resp.raise_for_status()
            data = resp.json()

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print(f"Saved live demo-checks response to {args.output}")


if __name__ == "__main__":
    main()
