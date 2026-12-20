"""Aggregates all implemented /api/v1 routers."""

from fastapi import APIRouter

from app.api.health import router as system_router
from app.modules.audits.router import router as audits_router
from app.modules.evaluation.router import router as evaluation_router
from app.modules.fleet.journeys import router as journeys_router
from app.modules.fleet.router import router as fleet_router
from app.modules.geography.router import router as geography_router
from app.modules.planning.router import router as planning_router
from app.modules.projects.auth import router as auth_router
from app.modules.projects.router import router as projects_router
from app.modules.reports.dashboard import router as dashboard_router
from app.modules.reports.router import router as reports_router
from app.modules.video.router import router as video_router
from app.modules.visibility.router import router as visibility_router

API_PREFIX = "/api/v1"

ENABLED_MODULE_KEYS = {
    "geography",
    "visibility",
    "audits",
    "video",
    "fleet",
    "planning",
    "evaluation",
    "reports",
}

api_router = APIRouter(prefix=API_PREFIX)
api_router.include_router(system_router)
api_router.include_router(auth_router)
api_router.include_router(projects_router)
api_router.include_router(geography_router)
api_router.include_router(visibility_router)
api_router.include_router(audits_router)
api_router.include_router(video_router)
api_router.include_router(fleet_router)
api_router.include_router(journeys_router)
api_router.include_router(planning_router)
api_router.include_router(evaluation_router)
api_router.include_router(dashboard_router)
api_router.include_router(reports_router)
