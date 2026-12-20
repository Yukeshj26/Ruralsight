from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect

from app.config import BACKEND_DIR, PROJECT_ROOT, load_settings
from app.db import run_migrations
from app.domain.provenance import Provenance
from app.domain.types import ProjectMode, format_inr
from app.domain.units import kmh_to_ms, ms_to_kmh
from app.main import api_route_table, create_app

from .conftest import make_settings

EXPECTED_TABLES = {
    "alembic_version",
    "projects",
    "evidence_records",
    "revisions",
    "events",
    "jobs",
    "idempotency_keys",
    "corridors",
    "sites",
    "corridor_features",
    "import_previews",
    "visibility_layouts",
    "visibility_comparisons",
    "audits",
    "audit_packets",
    "audit_media",
    "findings",
    "finding_history",
    "video_jobs",
    "fleet_imports",
    "fleet_pings",
    "fleet_summary_imports",
    "planner_options",
    "planner_plans",
    "work_orders",
    "follow_ups",
    "evaluation_comparisons",
    "pairing_codes",
    "operator_sessions",
    "phone_journeys",
}


def test_fresh_migration_creates_all_tables(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    settings.db_dir.mkdir(parents=True)
    run_migrations(settings)
    engine = create_engine(settings.database_url)
    with engine.connect() as conn:
        tables = set(inspect(conn).get_table_names())
        assert EXPECTED_TABLES.issubset(tables)
        version = conn.exec_driver_sql("SELECT version_num FROM alembic_version").scalar()
        assert version == "0012_repair_provenance"
    engine.dispose()


def test_runtime_directories_created(settings) -> None:
    with TestClient(create_app(settings)):
        pass
    for sub in ("db", "uploads", "uploads/media", "uploads/video", "exports", "logs"):
        assert (settings.runtime_dir / sub).is_dir()
    assert settings.database_path.is_file()


def test_settings_defaults_are_safe_and_project_relative(tmp_path: Path) -> None:
    s = load_settings(env={}, project_root=tmp_path)
    assert s.host == "127.0.0.1"
    assert s.port == 8000
    assert s.enable_demo_seed is False
    assert s.runtime_dir == (tmp_path / "runtime").resolve()
    assert s.database_path == (tmp_path / "runtime" / "db" / "rural_sight.db").resolve()
    assert s.display_timezone == "Asia/Kolkata"


def test_settings_are_independent_of_working_directory(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.chdir(tmp_path)
    s = load_settings(env={})
    assert s.runtime_dir == (PROJECT_ROOT / "runtime").resolve()
    assert BACKEND_DIR == PROJECT_ROOT / "backend"


def test_env_file_is_read(tmp_path: Path) -> None:
    (tmp_path / ".env").write_text("RURAL_SIGHT_PORT=8123\n# comment\nRURAL_SIGHT_RUNTIME_DIR='data'\n")
    s = load_settings(env={}, project_root=tmp_path)
    assert s.port == 8123
    assert s.runtime_dir == (tmp_path / "data").resolve()


def test_invalid_port_is_rejected(tmp_path: Path) -> None:
    import pytest

    with pytest.raises(ValueError, match="RURAL_SIGHT_PORT"):
        load_settings(env={"RURAL_SIGHT_PORT": "abc"}, project_root=tmp_path)


def test_all_module_routes_registered(settings) -> None:
    app = create_app(settings)
    with TestClient(app):
        pass
    api_paths = {template for template, _regex, _methods in api_route_table(app)}
    for expected in (
        "/api/v1/health",
        "/api/v1/capabilities",
        "/api/v1/projects/{project_id}/sites",
        "/api/v1/projects/{project_id}/visibility/solve",
        "/api/v1/projects/{project_id}/findings",
        "/api/v1/projects/{project_id}/video/model-status",
        "/api/v1/projects/{project_id}/fleet/summary",
        "/api/v1/projects/{project_id}/plans/solve",
        "/api/v1/projects/{project_id}/evaluation/summary",
        "/api/v1/projects/{project_id}/reports/summary",
        "/api/v1/projects/{project_id}/demo-checks",
    ):
        assert expected in api_paths, expected


def test_spa_fallback_and_api_separation(tmp_path: Path) -> None:
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><div id=root></div>")
    (dist / "assets" / "app.js").write_text("console.log(1)")
    (dist / "favicon.svg").write_text("<svg/>")
    with TestClient(create_app(make_settings(tmp_path, web_dist=dist))) as client:
        assert client.get("/").status_code == 200
        assert "id=root" in client.get("/projects").text
        assert client.get("/junction-visibility").status_code == 200
        assert client.get("/assets/app.js").status_code == 200
        assert client.get("/favicon.svg").status_code == 200
        unknown = client.get("/not-a-page")
        assert unknown.status_code == 404 and "id=root" in unknown.text
        api = client.get("/api/v1/missing")
        assert api.status_code == 404 and api.json()["error"]["code"] == "not_found"
        assert client.get("/../backend/app/config.py").status_code in (404, 400)


def test_missing_web_build_gives_helpful_page(client: TestClient) -> None:
    response = client.get("/")
    assert response.status_code == 503
    assert "has not been built" in response.text


def test_domain_helpers() -> None:
    from datetime import UTC, datetime

    import pytest

    assert round(kmh_to_ms(36), 6) == 10
    assert round(ms_to_kmh(10), 6) == 36
    assert format_inr(100000) == "₹1,00,000"
    assert format_inr(50000) == "₹50,000"
    assert format_inr(14999) == "₹14,999"
    p = Provenance(project_id="x", mode=ProjectMode.DEMO, recorded_at=datetime.now(UTC))
    assert p.is_demo and "DEMO" in p.label
    with pytest.raises(ValueError):
        Provenance(project_id="x", mode=ProjectMode.FIELD, recorded_at=datetime(2026, 1, 1))
