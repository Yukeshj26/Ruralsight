from datetime import datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

from app.config import Settings
from app.main import create_app

DEMO = "Rural India Demo"


def test_first_startup_creates_single_seeded_demo(client: TestClient) -> None:
    projects = client.get("/api/v1/projects").json()
    assert len(projects) == 1
    assert projects[0]["name"] == DEMO
    assert projects[0]["mode"] == "DEMO"
    assert projects[0]["seed_version"] == "rs2-demo-1"
    assert set(projects[0]) == {"id", "name", "mode", "revision", "seed_version", "created_at"}
    sites = client.get(f"/api/v1/projects/{projects[0]['id']}/sites").json()["data"]
    assert [s["code"] for s in sites] == ["V01", "V02", "V03"]


def test_create_project_returns_201_and_utc_offset(client: TestClient) -> None:
    response = client.post("/api/v1/projects", json={"name": "  Madurai East  ", "mode": "FIELD"})
    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "Madurai East"
    assert body["mode"] == "FIELD"
    assert body["seed_version"] is None
    created = datetime.fromisoformat(body["created_at"])
    assert created.utcoffset() is not None and created.utcoffset().total_seconds() == 0
    assert body["created_at"].endswith("+00:00")
    fetched = client.get(f"/api/v1/projects/{body['id']}")
    assert fetched.status_code == 200
    assert fetched.json() == body
    # New FIELD project must be completely empty
    assert client.get(f"/api/v1/projects/{body['id']}/sites").json()["data"] == []


def test_list_order_is_stable_by_creation(client: TestClient) -> None:
    names = [f"Block {i}" for i in range(5)]
    for name in names:
        assert client.post("/api/v1/projects", json={"name": name, "mode": "DEMO"}).status_code == 201
    listed = [p["name"] for p in client.get("/api/v1/projects").json()]
    assert listed == [DEMO, *names]
    assert listed == [p["name"] for p in client.get("/api/v1/projects").json()]


@pytest.mark.parametrize(
    "payload, field",
    [
        ({"name": "", "mode": "DEMO"}, "name"),
        ({"name": "    ", "mode": "DEMO"}, "name"),
        ({"name": "x" * 101, "mode": "DEMO"}, "name"),
        ({"name": "Tab\tname", "mode": "DEMO"}, "name"),
        ({"name": "Valid", "mode": "TEST"}, "mode"),
        ({"name": "Valid", "mode": "demo"}, "mode"),
        ({"name": "Valid"}, "mode"),
        ({"mode": "FIELD"}, "name"),
        ({"name": 42, "mode": "FIELD"}, "name"),
        ({"name": "Valid", "mode": "FIELD", "id": "abc"}, "id"),
        ({"name": "Valid", "mode": "FIELD", "created_at": "2020-01-01T00:00:00Z"}, "created_at"),
    ],
)
def test_invalid_input_returns_422(client: TestClient, payload: dict, field: str) -> None:
    response = client.post("/api/v1/projects", json=payload)
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert field in [d["field"] for d in error["details"]]
    assert len(client.get("/api/v1/projects").json()) == 1


def test_name_of_exactly_100_chars_is_accepted(client: TestClient) -> None:
    response = client.post("/api/v1/projects", json={"name": "n" * 100, "mode": "FIELD"})
    assert response.status_code == 201


def test_malformed_json_returns_422(client: TestClient) -> None:
    response = client.post(
        "/api/v1/projects", content=b"{not json", headers={"content-type": "application/json"}
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


def test_missing_project_returns_404(client: TestClient) -> None:
    response = client.get("/api/v1/projects/does-not-exist")
    assert response.status_code == 404
    assert response.json() == {"error": {"code": "not_found", "message": "Project not found."}}


def test_persistence_after_restart_and_no_duplicate_demo(settings: Settings) -> None:
    with TestClient(create_app(settings)) as client:
        created = client.post("/api/v1/projects", json={"name": "Salem", "mode": "FIELD"}).json()
    for _ in range(3):
        with TestClient(create_app(settings)) as client:
            projects = client.get("/api/v1/projects").json()
    assert [p["name"] for p in projects] == [DEMO, "Salem"]
    assert sum(p["mode"] == "DEMO" for p in projects) == 1
    assert projects[1] == created


def test_mode_is_immutable_at_database_level(settings: Settings) -> None:
    app = create_app(settings)
    with TestClient(app) as client:
        project = client.post("/api/v1/projects", json={"name": "Field A", "mode": "FIELD"}).json()
        with pytest.raises(IntegrityError, match="immutable"):
            with app.state.db.engine.begin() as conn:
                conn.exec_driver_sql(
                    "UPDATE projects SET mode='DEMO' WHERE id=?", (project["id"],)
                )
        assert client.get(f"/api/v1/projects/{project['id']}").json()["mode"] == "FIELD"


def test_failed_write_rolls_back(settings: Settings) -> None:
    from app.db import utc_now
    from app.modules.projects.models import Project

    app = create_app(settings)
    with TestClient(app) as client:
        with pytest.raises(IntegrityError):
            with app.state.db.session_scope() as session:
                session.add(Project(id="ok1", name="Good", mode="FIELD", created_at=utc_now()))
                session.flush()
                session.add(Project(id="bad", name="Bad", mode="OTHER", created_at=utc_now()))
                session.flush()
        names = [p["name"] for p in client.get("/api/v1/projects").json()]
    assert names == [DEMO]


def test_field_projects_are_never_seeded_or_touched(settings: Settings) -> None:
    with TestClient(create_app(settings)) as client:
        field = client.post("/api/v1/projects", json={"name": DEMO, "mode": "FIELD"}).json()
    with TestClient(create_app(settings)) as client:
        projects = client.get("/api/v1/projects").json()
    assert field in projects
    assert sum(p["mode"] == "FIELD" for p in projects) == 1
    assert client.get(f"/api/v1/projects/{field['id']}/sites").json()["data"] == []
