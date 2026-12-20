"""Stage B regression tests — reproduce /index.html 404 and missing build shell manifest."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app

from .conftest import make_settings


def test_index_html_served_and_unknown_api_stays_json(tmp_path: Path) -> None:
    """Reproduces Stage B.1: / returned 200 while /index.html returned 404."""
    settings = make_settings(tmp_path)
    # Create minimal fake dist to test route serving deterministically.
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><title>RS2</title><div id='root'></div>", encoding="utf-8")
    (dist / "assets" / "app-abc123.js").write_text("console.log(1);", encoding="utf-8")
    (dist / "sw-manifest.json").write_text('{"version":"vtest","assets":["/","/index.html","/assets/app-abc123.js"]}', encoding="utf-8")
    object.__setattr__(settings, "web_dist", dist)

    with TestClient(create_app(settings)) as client:
        assert client.get("/").status_code == 200
        idx = client.get("/index.html")
        assert idx.status_code == 200, f"Expected 200 for /index.html, got {idx.status_code}"
        assert "no-cache" in idx.headers.get("cache-control", "")
        assert client.get("/infrastructure-audit").status_code == 200
        assert client.get("/sw-manifest.json").status_code == 200
        assert client.get("/assets/app-abc123.js").status_code == 200
        api_404 = client.get("/api/v1/does-not-exist")
        assert api_404.status_code == 404
        assert "application/json" in api_404.headers.get("content-type", "")
