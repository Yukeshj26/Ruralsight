from datetime import datetime

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

MODULE_KEYS = [
    "geography", "visibility", "audits", "video",
    "fleet", "planning", "evaluation", "reports",
]


def test_health_ok(client: TestClient) -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["database"] == "ok"
    assert body["offline_only"] is True
    assert datetime.fromisoformat(body["checked_at"]).utcoffset() is not None


def test_health_503_when_database_file_is_corrupt(settings: Settings) -> None:
    app = create_app(settings)
    with TestClient(app) as client:
        assert client.get("/api/v1/health").status_code == 200
        app.state.db.dispose()
        settings.database_path.write_bytes(b"this is not a sqlite database" * 100)
        response = client.get("/api/v1/health")
    assert response.status_code == 503
    body = response.json()
    assert body["status"] == "unavailable"
    assert body["message"] == "The local database is not available."
    text = response.text
    assert "Traceback" not in text and str(settings.runtime_dir) not in text


def test_health_503_when_table_missing(settings: Settings) -> None:
    app = create_app(settings)
    with TestClient(app) as client:
        with app.state.db.engine.begin() as conn:
            conn.exec_driver_sql("DROP TABLE projects")
        assert client.get("/api/v1/health").status_code == 503


def test_capabilities_lists_all_modules_available_and_local_resources(client: TestClient) -> None:
    response = client.get("/api/v1/capabilities")
    assert response.status_code == 200
    body = response.json()
    assert body["foundation"]["available"] is True
    assert [m["key"] for m in body["modules"]] == MODULE_KEYS
    for module in body["modules"]:
        assert module["available"] is True
        assert module["reason"] is None
    assert "detector_weights_present" in body["resources"]
    assert body["resources"]["fixtures_present"] is True


def test_unknown_api_route_is_json_404(client: TestClient) -> None:
    for path in ("/api/v1/nope", "/api/v2/projects", "/api", "/api/v1/geography"):
        response = client.get(path)
        assert response.status_code == 404, path
        assert response.headers["content-type"].startswith("application/json")
        assert response.json()["error"]["code"] == "not_found"


def test_unknown_api_post_is_json_404(client: TestClient) -> None:
    response = client.post("/api/v1/nope", json={})
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


def test_unsupported_method_is_json_405(client: TestClient) -> None:
    response = client.delete("/api/v1/projects")
    assert response.status_code == 405
    assert response.json()["error"]["code"] == "method_not_allowed"
    assert "GET" in response.headers["allow"]
