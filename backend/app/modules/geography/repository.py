"""Persistence helpers for corridors, sites, features and import previews."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.geography.models import Corridor, CorridorFeature, ImportPreview, Site


class GeographyRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def list_corridors(self, project_id: str) -> list[Corridor]:
        stmt = select(Corridor).where(Corridor.project_id == project_id).order_by(Corridor.code.asc())
        return list(self.session.scalars(stmt))

    def get_corridor(self, project_id: str, corridor_id: str) -> Corridor | None:
        stmt = select(Corridor).where(Corridor.id == corridor_id, Corridor.project_id == project_id)
        return self.session.scalars(stmt).first()

    def get_corridor_by_code(self, project_id: str, code: str) -> Corridor | None:
        stmt = select(Corridor).where(Corridor.code == code, Corridor.project_id == project_id)
        return self.session.scalars(stmt).first()

    def list_sites(self, project_id: str, corridor_id: str | None = None) -> list[Site]:
        stmt = select(Site).where(Site.project_id == project_id)
        if corridor_id:
            stmt = stmt.where(Site.corridor_id == corridor_id)
        stmt = stmt.order_by(Site.centre_m.asc(), Site.code.asc())
        return list(self.session.scalars(stmt))

    def get_site(self, project_id: str, site_id: str) -> Site | None:
        stmt = select(Site).where(Site.id == site_id, Site.project_id == project_id)
        return self.session.scalars(stmt).first()

    def get_site_by_code(self, project_id: str, code: str) -> Site | None:
        stmt = select(Site).where(Site.code == code, Site.project_id == project_id)
        return self.session.scalars(stmt).first()

    def resolve_site(self, project_id: str, id_or_code: str) -> Site | None:
        return self.get_site(project_id, id_or_code) or self.get_site_by_code(project_id, id_or_code)

    def list_features(self, project_id: str, corridor_id: str | None = None) -> list[CorridorFeature]:
        stmt = select(CorridorFeature).where(CorridorFeature.project_id == project_id)
        if corridor_id:
            stmt = stmt.where(CorridorFeature.corridor_id == corridor_id)
        stmt = stmt.order_by(CorridorFeature.chainage_m.asc(), CorridorFeature.label.asc())
        return list(self.session.scalars(stmt))

    def get_preview(self, project_id: str, preview_id: str) -> ImportPreview | None:
        stmt = select(ImportPreview).where(
            ImportPreview.id == preview_id, ImportPreview.project_id == project_id
        )
        return self.session.scalars(stmt).first()
