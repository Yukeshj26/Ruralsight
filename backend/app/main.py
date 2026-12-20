"""Application factory: API, error normalisation, job recovery and production web serving."""

from __future__ import annotations

import logging
import re
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from logging.handlers import RotatingFileHandler

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.routing import compile_path

from app import __version__
from app.api.router import API_PREFIX, ENABLED_MODULE_KEYS, api_router
from app.config import Settings, ensure_runtime_dirs, load_settings
from app.db import Database, run_migrations
from app.domain.errors import DomainError
from app.domain.jobs import LocalJobRunner, recover_interrupted_jobs
from app.modules.projects.seed import seed_demo_data
from app.modules.projects.service import ensure_demo_workspace

logger = logging.getLogger("app.main")

# Client-side routes that the production server answers with index.html.
FRONTEND_ROUTES = {
    "",
    "map",
    "inspect",
    "analysis",
    "settings",
    "projects",
    "village-map",
    "junction-visibility",
    "infrastructure-audit",
    "speed",
    "video-speed",
    "bus-gps",
    "budget-planner",
    "follow-up",
    "reports",
    "diagnostics",
}

_STATUS_CODES = {
    400: "bad_request",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    409: "conflict",
    422: "validation_error",
    500: "internal_error",
    503: "service_unavailable",
}


def error_body(code: str, message: str, details: list[dict[str, str]] | None = None) -> dict:
    body: dict = {"error": {"code": code, "message": message}}
    if details:
        body["error"]["details"] = details
    return body


def _configure_logging(settings: Settings) -> None:
    """Log the ``app`` package to runtime/logs/rural-sight.log (rotating)."""
    app_logger = logging.getLogger("app")
    app_logger.setLevel(settings.log_level)
    for handler in list(app_logger.handlers):
        if isinstance(handler, RotatingFileHandler):
            app_logger.removeHandler(handler)
            handler.close()
    handler = RotatingFileHandler(
        settings.logs_dir / "rural-sight.log", maxBytes=1_000_000, backupCount=3, encoding="utf-8"
    )
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    app_logger.addHandler(handler)


def _register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        details = []
        for err in exc.errors():
            loc = [str(p) for p in err.get("loc", ()) if p not in ("body", "path", "query")]
            message = str(err.get("msg", "Invalid value")).removeprefix("Value error, ")
            details.append({"field": ".".join(loc) or "body", "message": message})
        return JSONResponse(
            status_code=422,
            content=error_body("validation_error", "Request validation failed.", details),
        )

    @app.exception_handler(DomainError)
    async def _domain(_: Request, exc: DomainError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content=error_body(exc.code, exc.message, exc.details or None),
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = _STATUS_CODES.get(exc.status_code, "http_error")
        message = exc.detail if isinstance(exc.detail, str) else "Request failed."
        if exc.status_code == 404 and message == "Not Found":
            message = "Not found."
        return JSONResponse(
            status_code=exc.status_code,
            content=error_body(code, message),
            headers=getattr(exc, "headers", None),
        )

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error: %s", type(exc).__name__)
        return JSONResponse(
            status_code=500, content=error_body("internal_error", "An unexpected error occurred.")
        )


def _register_api_fallback(app: FastAPI) -> None:
    """Unknown /api paths always get a JSON error, never the SPA page."""

    methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]

    @app.api_route("/api", methods=methods, include_in_schema=False)
    @app.api_route("/api/{rest:path}", methods=methods, include_in_schema=False)
    async def _api_not_found(request: Request) -> JSONResponse:
        path = request.url.path
        allowed: set[str] = set()
        for _template, regex, route_methods in api_route_table(app):
            if regex.match(path):
                allowed |= route_methods
        if allowed:
            return JSONResponse(
                status_code=405,
                content=error_body("method_not_allowed", "Method not allowed."),
                headers={"Allow": ", ".join(sorted(allowed))},
            )
        return JSONResponse(status_code=404, content=error_body("not_found", "Not found."))


def api_route_table(app: FastAPI) -> list[tuple[str, re.Pattern[str], set[str]]]:
    """(path template, regex, methods) for every registered /api/v1 endpoint."""
    table = getattr(app.state, "api_route_table", None)
    if table is None:
        table = []
        for template, operations in app.openapi().get("paths", {}).items():
            if template.startswith(API_PREFIX):
                regex, _fmt, _conv = compile_path(template)
                table.append((template, regex, {m.upper() for m in operations}))
        app.state.api_route_table = table
    return table


_SAFE_FILE = re.compile(r"^[A-Za-z0-9._-]+$")


def _register_frontend(app: FastAPI, settings: Settings) -> None:
    dist = settings.web_dist
    index = dist / "index.html"
    assets = dist / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def _spa(full_path: str) -> Response:
        if not index.is_file():
            return HTMLResponse(
                "<!doctype html><title>RURAL-SIGHT 2.0</title>"
                "<h1>RURAL-SIGHT 2.0</h1><p>The web interface has not been built yet. "
                "Run <code>.\\scripts\\setup.ps1</code> (or <code>npm run build</code> in "
                "<code>web/</code>) and restart the server.</p>",
                status_code=503,
            )
        path = full_path.strip("/")
        if path == "index.html":
            return FileResponse(index, status_code=200, headers={"Cache-Control": "no-cache"})
        if _SAFE_FILE.match(path) and (dist / path).is_file():
            file_headers = {"Cache-Control": "no-cache"} if path in {"sw.js", "sw-manifest.json"} else None
            return FileResponse(dist / path, headers=file_headers)
        headers = {"Cache-Control": "no-cache"}
        status = 200 if path in FRONTEND_ROUTES else 404
        return FileResponse(index, status_code=status, headers=headers)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    ensure_runtime_dirs(settings)
    _configure_logging(settings)
    database = Database(settings)
    runner = LocalJobRunner(database, max_workers=2)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        try:
            run_migrations(settings)
            with database.session_scope() as session:
                app.state.interrupted_jobs_recovered = recover_interrupted_jobs(session)
                if settings.enable_demo_seed:
                    demo = ensure_demo_workspace(session)
                    seed_demo_data(session, demo, settings.fixtures_dir)
            app.state.startup_error = None
        except Exception as exc:  # keep serving so /health can report 503
            logger.exception("Startup database initialisation failed")
            app.state.startup_error = type(exc).__name__
        yield
        runner.shutdown()
        database.dispose()

    app = FastAPI(
        title="RURAL-SIGHT 2.0 API",
        version=__version__,
        lifespan=lifespan,
        docs_url=None,  # Swagger/ReDoc pull assets from a CDN; keep the app offline.
        redoc_url=None,
        openapi_url="/openapi.json",
    )
    app.state.settings = settings
    app.state.db = database
    app.state.job_runner = runner
    app.state.enabled_modules = set(ENABLED_MODULE_KEYS)
    app.state.startup_error = None
    app.state.interrupted_jobs_recovered = 0

    _register_error_handlers(app)

    @app.middleware("http")
    async def _optional_auth_middleware(request: Request, call_next):
        if not settings.require_auth:
            return await call_next(request)
        path = request.url.path
        if not path.startswith("/api/v1/") or path.startswith("/api/v1/auth/") or path in {"/api/v1/health", "/api/v1/capabilities", "/api/v1/field-form/download"}:
            return await call_next(request)
        from app.db import utc_now
        from app.modules.projects.auth import CSRF_HEADER, SESSION_COOKIE, OperatorSession, _is_loopback_client, _sha256
        from sqlalchemy import select

        # Loopback console requests remain allowed so laptop operator can manage & pair phones.
        if _is_loopback_client(request) and not request.cookies.get(SESSION_COOKIE):
            return await call_next(request)

        raw_token = request.cookies.get(SESSION_COOKIE)
        if not raw_token:
            return JSONResponse(status_code=401, content=error_body("auth_required", "Sign in with a pairing code to access this network instance."))
        with database.session_scope() as session:
            sess = session.scalars(select(OperatorSession).where(OperatorSession.token_hash == _sha256(raw_token))).first()
            if sess is None or sess.revoked or sess.expires_at < utc_now():
                return JSONResponse(status_code=401, content=error_body("session_expired", "Session expired or revoked. Pending offline work is preserved on device."))
            session_project_id = sess.project_id
            session_role = sess.role
            session_id = sess.id
        request.state.session_project_id = session_project_id
        request.state.session_role = session_role
        request.state.session_id = session_id
        # Paired phone sessions cannot create arbitrary projects.
        if path == "/api/v1/projects" and request.method == "POST":
            return JSONResponse(status_code=403, content=error_body("project_forbidden", "Paired device sessions cannot create new projects."))
        # Enforce project-scoped authorization on /api/v1/projects/{project_id}/...
        parts = path.split("/")
        if len(parts) >= 5 and parts[3] == "projects":
            req_pid = parts[4]
            if req_pid and req_pid != session_project_id:
                return JSONResponse(status_code=403, content=error_body("project_forbidden", "Session is not authorized for this project."))
        # Enforce CSRF header on state-changing requests
        if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
            with database.session_scope() as session:
                sess = session.get(OperatorSession, session_id)
                csrf_ok = sess is not None and request.headers.get(CSRF_HEADER) == sess.csrf_token
            if not csrf_ok:
                return JSONResponse(status_code=403, content=error_body("csrf_invalid", "Missing or invalid X-CSRF-Token header."))
        return await call_next(request)

    app.include_router(api_router)
    _register_api_fallback(app)
    _register_frontend(app, settings)
    return app


def run() -> None:
    """Entry point for ``python -m app.main`` (used by scripts/start.ps1)."""
    import uvicorn

    settings = load_settings()
    uvicorn.run(
        "app.main:create_app",
        factory=True,
        host=settings.host,
        port=settings.port,
        log_level=settings.log_level.lower(),
    )


if __name__ == "__main__":
    run()
