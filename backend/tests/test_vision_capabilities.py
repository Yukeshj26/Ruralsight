"""Regression tests for unified AI capability truth and safe /diagnostics (Module 02)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app

from .conftest import make_settings


def test_capabilities_reflects_missing_and_mismatched_weights_honestly(tmp_path: Path) -> None:
    empty_models = tmp_path / "models"
    empty_models.mkdir()
    settings = make_settings(tmp_path)
    object.__setattr__(settings, "project_root", tmp_path)
    object.__setattr__(settings, "vision_python", None)
    with TestClient(create_app(settings)) as client:
        caps = client.get("/api/v1/capabilities").json()["resources"]
        assert caps["model_file_present"] is False
        assert caps["detector_ready"] is False
        assert caps["detector_status"] == "weights_missing_manual_timing_available"
        assert caps["manual_timing_available"] is True

        # Place fake weight with wrong checksum -> must report weights_checksum_invalid!
        (empty_models / "yolo11n.pt").write_bytes(b"fake-weights")
        (empty_models / "manifest.json").write_text(
            '{"manifest_version":1,"model_name":"yolo11n.pt","sha256":"' + "a" * 64 + '"}',
            encoding="utf-8",
        )
        caps2 = client.get("/api/v1/capabilities").json()["resources"]
        assert caps2["model_file_present"] is True
        assert caps2["model_checksum_valid"] is False
        assert caps2["detector_ready"] is False
        assert caps2["detector_status"] == "weights_checksum_invalid"


def test_diagnostics_endpoint_omits_private_filesystem_paths(client: TestClient) -> None:
    resp = client.get("/api/v1/diagnostics")
    assert resp.status_code == 200
    body = resp.text
    assert "Udemy" not in body
    assert "C:\\Users" not in body
    assert "E:\\rural-sight" not in body
    data = resp.json()
    assert "core_python_version" in data
    assert "detector" in data
    assert "recovery_steps" in data
    assert data["detector"]["manual_timing_available"] is True
