"""Environment settings with safe, offline defaults.

All runtime paths are resolved relative to the project root, so the server
behaves the same regardless of the working directory it is launched from.
Values come from (highest priority first): real environment variables, the
project's ``.env`` file, and the defaults below.
"""

from __future__ import annotations

import logging
import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

logger = logging.getLogger(__name__)

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8000
DISPLAY_TIMEZONE = "Asia/Kolkata"
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


@dataclass(frozen=True)
class Settings:
    project_root: Path
    runtime_dir: Path
    database_path: Path
    web_dist: Path
    host: str = DEFAULT_HOST
    port: int = DEFAULT_PORT
    log_level: str = "INFO"
    display_timezone: str = DISPLAY_TIMEZONE
    enable_demo_seed: bool = False
    enable_demo_checks: bool = True
    require_auth: bool = False
    media_retention_days: int = 30
    max_upload_bytes: int = 15 * 1024 * 1024
    max_video_bytes: int = 100 * 1024 * 1024
    max_video_duration_s: int = 180
    vision_python: Path | None = None

    @property
    def database_url(self) -> str:
        return f"sqlite:///{self.database_path.as_posix()}"

    @property
    def uploads_dir(self) -> Path:
        return self.runtime_dir / "uploads"

    @property
    def media_dir(self) -> Path:
        return self.uploads_dir / "media"

    @property
    def video_dir(self) -> Path:
        return self.uploads_dir / "video"

    @property
    def exports_dir(self) -> Path:
        return self.runtime_dir / "exports"

    @property
    def logs_dir(self) -> Path:
        return self.runtime_dir / "logs"

    @property
    def db_dir(self) -> Path:
        return self.database_path.parent

    @property
    def fixtures_dir(self) -> Path:
        return self.project_root / "fixtures"

    @property
    def models_dir(self) -> Path:
        return self.project_root / "models"

    @property
    def field_form_dir(self) -> Path:
        return self.project_root / "field-form"


def read_env_file(path: Path) -> dict[str, str]:
    """Parse a minimal KEY=VALUE .env file. Missing file -> empty dict."""
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[key.strip()] = value
    return values


def _resolve(root: Path, value: str) -> Path:
    path = Path(value).expanduser()
    return (path if path.is_absolute() else root / path).resolve()


def _parse_bool(value: str | None, default: bool = True) -> bool:
    if value is None or value == "":
        return default
    return value.strip().lower() not in {"0", "false", "no", "off"}


def load_settings(
    env: Mapping[str, str] | None = None, project_root: Path | None = None
) -> Settings:
    root = (project_root or PROJECT_ROOT).resolve()
    merged: dict[str, str] = dict(read_env_file(root / ".env"))
    merged.update(os.environ if env is None else env)

    runtime_dir = _resolve(root, merged.get("RURAL_SIGHT_RUNTIME_DIR") or "runtime")
    db_value = merged.get("RURAL_SIGHT_DB_PATH")
    database_path = (
        _resolve(root, db_value) if db_value else runtime_dir / "db" / "rural_sight.db"
    )
    web_dist = _resolve(root, merged.get("RURAL_SIGHT_WEB_DIST") or "web/dist")

    host = (merged.get("RURAL_SIGHT_HOST") or DEFAULT_HOST).strip()
    if host not in LOOPBACK_HOSTS:
        logger.warning(
            "RURAL_SIGHT_HOST=%s is not a loopback address; the app is designed "
            "for single-user localhost use only.",
            host,
        )

    port_value = (merged.get("RURAL_SIGHT_PORT") or str(DEFAULT_PORT)).strip()
    try:
        port = int(port_value)
        if not 1 <= port <= 65535:
            raise ValueError
    except ValueError as exc:
        raise ValueError(
            f"RURAL_SIGHT_PORT must be an integer between 1 and 65535, got {port_value!r}"
        ) from exc

    log_level = (merged.get("RURAL_SIGHT_LOG_LEVEL") or "INFO").strip().upper()
    if log_level not in {"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"}:
        log_level = "INFO"

    enable_demo_seed = _parse_bool(merged.get("RURAL_SIGHT_ENABLE_DEMO_SEED"), default=False)
    enable_demo_checks = _parse_bool(merged.get("RURAL_SIGHT_ENABLE_DEMO_CHECKS"), default=True)
    require_auth = _parse_bool(
        merged.get("RURAL_SIGHT_REQUIRE_AUTH"),
        default=(host not in LOOPBACK_HOSTS),
    )
    vp_raw = (merged.get("RURAL_SIGHT_VISION_PYTHON") or "").strip()
    if vp_raw:
        vision_python: Path | None = _resolve(root, vp_raw)
    else:
        default_vp = root / ".venv-vision" / "Scripts" / "python.exe"
        vision_python = default_vp if default_vp.is_file() else None

    return Settings(
        project_root=root,
        runtime_dir=runtime_dir,
        database_path=database_path,
        web_dist=web_dist,
        host=host,
        port=port,
        log_level=log_level,
        enable_demo_seed=enable_demo_seed,
        enable_demo_checks=enable_demo_checks,
        require_auth=require_auth,
        vision_python=vision_python,
    )


def ensure_runtime_dirs(settings: Settings) -> None:
    """Create local storage folders if they do not exist."""
    for directory in (
        settings.runtime_dir,
        settings.db_dir,
        settings.uploads_dir,
        settings.media_dir,
        settings.video_dir,
        settings.exports_dir,
        settings.logs_dir,
    ):
        directory.mkdir(parents=True, exist_ok=True)
