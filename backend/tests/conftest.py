"""Shared fixtures: every test gets an isolated runtime directory and database."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, load_settings
from app.main import create_app


def make_settings(
    tmp_path: Path,
    web_dist: Path | None = None,
    enable_demo_checks: bool = True,
    enable_demo_seed: bool = True,
) -> Settings:
    runtime = tmp_path / "runtime"
    return load_settings(
        env={
            "RURAL_SIGHT_RUNTIME_DIR": str(runtime),
            "RURAL_SIGHT_WEB_DIST": str(web_dist or tmp_path / "no-dist"),
            "RURAL_SIGHT_ENABLE_DEMO_CHECKS": "1" if enable_demo_checks else "0",
            "RURAL_SIGHT_ENABLE_DEMO_SEED": "1" if enable_demo_seed else "0",
        }
    )


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return make_settings(tmp_path)


@pytest.fixture
def client(settings: Settings) -> Iterator[TestClient]:
    with TestClient(create_app(settings)) as test_client:
        yield test_client
