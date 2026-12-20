"""Application service for corridors, sites, zones, imports and screening."""

from __future__ import annotations

import json
import uuid
from typing import Any

from sqlalchemy.orm import Session

from app.db import utc_now
from app.domain.errors import ConflictError, NotFoundError, ValidationDomainError
from app.domain.jobs import bump_project_revision, record_event, record_evidence, record_revision
from app.modules.geography.importers import ALLOWED_FEATURE_TYPES, preview_import
from app.modules.geography.models import Corridor, CorridorFeature, ImportPreview, Site
from app.modules.geography.repository import GeographyRepository
from app.modules.geography.schemas import (
    CorridorCreate,
    CorridorFeatureCreate,
    CorridorPatch,
    CorridorRead,
    SiteCreate,
    SitePatch,
    SiteRead,
)
from app.modules.geography.zones import ZoneSpec, cluster_settlement_candidates, compute_corridor_zones
from app.modules.projects.service import ProjectService


def _validate_legal_limit(
    limit: float | None,
    source: str | None,
    direction: str | None,
    vehicle_class: str | None,
    effective_at: str | None,
) -> None:
    if limit is None:
        return
    missing = []
    if not (source or "").strip():
        missing.append("limit_source")
    if not (direction or "").strip():
        missing.append("limit_direction")
    if not (vehicle_class or "").strip():
        missing.append("limit_vehicle_class")
    if not (effective_at or "").strip():
        missing.append("limit_effective_at")
    if missing:
        raise ValidationDomainError(
            "A verified legal speed limit requires source, direction, applicable vehicle class, and effective time.",
            details=[{"field": f, "message": "Required when verified_speed_limit_kmh is set."} for f in missing],
        )


class GeographyService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.projects = ProjectService(session)
        self.repo = GeographyRepository(session)

    def list_corridors(self, project_id: str) -> list[Corridor]:
        self.projects.get_project(project_id)
        return self.repo.list_corridors(project_id)

    def create_corridor(self, project_id: str, payload: CorridorCreate) -> Corridor:
        project = self.projects.get_project(project_id)
        spec = ZoneSpec(
            approach=(payload.approach_start_u_m, payload.approach_end_u_m),
            transition=(payload.transition_start_u_m, payload.transition_end_u_m),
            core=(payload.core_start_u_m, payload.core_end_u_m),
        )
        try:
            spec.validate()
        except ValueError as exc:
            raise ValidationDomainError(str(exc)) from exc
        _validate_legal_limit(
            payload.verified_speed_limit_kmh,
            payload.limit_source,
            payload.limit_direction,
            payload.limit_vehicle_class,
            payload.limit_effective_at,
        )
        now = utc_now()
        row = Corridor(
            id=f"cor_{uuid.uuid4().hex[:12]}",
            project_id=project_id,
            code=payload.code.strip(),
            name=payload.name.strip(),
            length_m=payload.length_m,
            time_zone=payload.time_zone,
            direction_increasing=payload.direction_increasing,
            target_kmh=payload.target_kmh,
            verified_speed_limit_kmh=payload.verified_speed_limit_kmh,
            limit_source=payload.limit_source,
            limit_direction=payload.limit_direction,
            limit_vehicle_class=payload.limit_vehicle_class,
            limit_effective_at=payload.limit_effective_at,
            approach_start_u_m=payload.approach_start_u_m,
            approach_end_u_m=payload.approach_end_u_m,
            transition_start_u_m=payload.transition_start_u_m,
            transition_end_u_m=payload.transition_end_u_m,
            core_start_u_m=payload.core_start_u_m,
            core_end_u_m=payload.core_end_u_m,
            origin=payload.origin,
            source=payload.source,
            licence=payload.licence,
            crs=payload.crs,
            revision=1,
            created_at=now,
            updated_at=now,
        )
        self.session.add(row)
        bump_project_revision(self.session, project)
        record_event(
            self.session,
            project_id=project_id,
            event_type="corridor_created",
            entity_type="corridor",
            entity_id=row.id,
            actor_role="district_engineer",
            message=f"Added corridor {row.code} ({row.length_m} m).",
        )
        self.session.commit()
        return row

    def patch_corridor(self, project_id: str, corridor_id: str, payload: CorridorPatch) -> Corridor:
        project = self.projects.get_project(project_id)
        row = self.repo.get_corridor(project_id, corridor_id)
        if row is None:
            raise NotFoundError("Corridor not found in this project.")
        if payload.expected_revision is not None and payload.expected_revision != row.revision:
            raise ConflictError(
                f"Stale revision (expected {payload.expected_revision}, current {row.revision}). Reload before saving.",
                code="stale_revision",
            )
        updates = payload.model_dump(exclude_unset=True, exclude={"actor_role", "expected_revision"})
        for k, v in updates.items():
            setattr(row, k, v)
        spec = ZoneSpec(
            approach=(row.approach_start_u_m, row.approach_end_u_m),
            transition=(row.transition_start_u_m, row.transition_end_u_m),
            core=(row.core_start_u_m, row.core_end_u_m),
        )
        try:
            spec.validate()
        except ValueError as exc:
            self.session.rollback()
            raise ValidationDomainError(str(exc)) from exc
        _validate_legal_limit(
            row.verified_speed_limit_kmh,
            row.limit_source,
            row.limit_direction,
            row.limit_vehicle_class,
            row.limit_effective_at,
        )
        row.revision += 1
        row.updated_at = utc_now()
        bump_project_revision(self.session, project)
        record_revision(
            self.session,
            project_id=project_id,
            entity_type="corridor",
            entity_id=row.id,
            revision_num=row.revision,
            actor_role=payload.actor_role,
            summary="Updated corridor zones or limits.",
            snapshot=CorridorRead.from_orm_row(row).model_dump(),
        )
        self.session.commit()
        return row

    def list_sites(self, project_id: str, corridor_id: str | None = None) -> list[Site]:
        self.projects.get_project(project_id)
        return self.repo.list_sites(project_id, corridor_id=corridor_id)

    def get_site(self, project_id: str, site_id_or_code: str) -> Site:
        self.projects.get_project(project_id)
        site = self.repo.resolve_site(project_id, site_id_or_code)
        if site is None:
            raise NotFoundError("Site not found in this project.")
        return site

    def create_site(self, project_id: str, payload: SiteCreate) -> Site:
        project = self.projects.get_project(project_id)
        corridor = (
            self.repo.get_corridor(project_id, payload.corridor_id)
            if payload.corridor_id
            else (self.repo.list_corridors(project_id)[0] if self.repo.list_corridors(project_id) else None)
        )
        if corridor is None:
            raise ValidationDomainError("Create or select a valid corridor in this project before adding sites.")
        if payload.centre_m > corridor.length_m:
            raise ValidationDomainError(
                f"centre_m ({payload.centre_m}) exceeds corridor length ({corridor.length_m} m)."
            )
        if (payload.lat is None) != (payload.lon is None):
            raise ValidationDomainError("lat and lon must be supplied together.")
        if (payload.phone_fix_lat is None) != (payload.phone_fix_lon is None):
            raise ValidationDomainError("phone_fix_lat and phone_fix_lon must be supplied together.")
        # Never transfer phone GPS accuracy onto a manually adjusted site pin.
        effective_accuracy = payload.accuracy_m
        effective_loc_source = payload.location_source
        effective_loc_status = payload.location_status
        if payload.lat is None:
            effective_loc_status = "awaiting_confirmation" if payload.location_status == "confirmed" else payload.location_status
            effective_accuracy = None
        elif payload.phone_fix_lat is not None and payload.phone_fix_lon is not None:
            moved = abs(payload.lat - payload.phone_fix_lat) > 1e-6 or abs(payload.lon - payload.phone_fix_lon) > 1e-6
            if moved:
                effective_loc_source = "manual_adjusted_pin"
                effective_accuracy = None
            elif effective_loc_source is None:
                effective_loc_source = "device_gps"
        elif effective_loc_source == "manual_adjusted_pin" or effective_loc_source == "manual":
            effective_accuracy = None
        now = utc_now()
        row = Site(
            id=f"site_{uuid.uuid4().hex[:12]}",
            project_id=project_id,
            corridor_id=corridor.id,
            code=payload.code.strip(),
            name=payload.name.strip(),
            centre_m=payload.centre_m,
            feature_type=payload.feature_type.strip(),
            users_json=json.dumps(payload.users),
            lat=payload.lat,
            lon=payload.lon,
            local_x=payload.local_x,
            local_y=payload.local_y,
            crs=payload.crs,
            accuracy_m=effective_accuracy,
            origin=payload.origin,
            source=payload.source,
            licence=payload.licence,
            contributor_role=payload.contributor_role,
            village=payload.village,
            district=payload.district,
            road_name=payload.road_name,
            location_status=effective_loc_status,
            location_source=effective_loc_source,
            phone_fix_lat=payload.phone_fix_lat,
            phone_fix_lon=payload.phone_fix_lon,
            phone_fix_accuracy_m=payload.phone_fix_accuracy_m,
            phone_fix_at=payload.phone_fix_at,
            notes=payload.notes,
            revision=1,
            created_at=now,
            updated_at=now,
        )
        self.session.add(row)
        bump_project_revision(self.session, project)
        record_evidence(
            self.session,
            project_id=project_id,
            site_id=row.id,
            module="geography",
            origin=payload.origin,
            method="manual",
            source=payload.source,
            reviewer_role=payload.contributor_role,
            units="m",
            quality="reported" if project.mode == "FIELD" else "illustrative",
            limitations="Site location requires field verification before physical works.",
            payload={"code": row.code, "centre_m": row.centre_m, "crs": row.crs},
        )
        self.session.commit()
        return row

    def patch_site(self, project_id: str, site_id: str, payload: SitePatch) -> Site:
        project = self.projects.get_project(project_id)
        site = self.repo.resolve_site(project_id, site_id)
        if site is None:
            raise NotFoundError("Site not found in this project.")
        if payload.expected_revision is not None and payload.expected_revision != site.revision:
            raise ConflictError(
                f"Stale revision (expected {payload.expected_revision}, current {site.revision}).",
                code="stale_revision",
            )
        if payload.name is not None:
            site.name = payload.name.strip()
        if payload.centre_m is not None:
            corridor = self.repo.get_corridor(project_id, site.corridor_id)
            if corridor and payload.centre_m > corridor.length_m:
                raise ValidationDomainError(f"centre_m exceeds corridor length ({corridor.length_m} m).")
            site.centre_m = payload.centre_m
        if payload.feature_type is not None:
            site.feature_type = payload.feature_type.strip()
        if payload.users is not None:
            site.users_json = json.dumps(payload.users)
        if payload.notes is not None:
            site.notes = payload.notes
        site.revision += 1
        site.updated_at = utc_now()
        bump_project_revision(self.session, project)
        record_revision(
            self.session,
            project_id=project_id,
            entity_type="site",
            entity_id=site.id,
            revision_num=site.revision,
            actor_role=payload.actor_role,
            summary="Updated site details.",
            snapshot=SiteRead.from_orm_row(site).model_dump(),
        )
        self.session.commit()
        return site

    def get_zones(self, project_id: str, corridor_id: str, direction: str = "inbound") -> dict[str, Any]:
        self.projects.get_project(project_id)
        corridor = self.repo.get_corridor(project_id, corridor_id)
        if corridor is None:
            raise NotFoundError("Corridor not found in this project.")
        sites = [
            {"id": s.id, "code": s.code, "name": s.name, "centre_m": s.centre_m}
            for s in self.repo.list_sites(project_id, corridor_id=corridor_id)
        ]
        spec = ZoneSpec(
            approach=(corridor.approach_start_u_m, corridor.approach_end_u_m),
            transition=(corridor.transition_start_u_m, corridor.transition_end_u_m),
            core=(corridor.core_start_u_m, corridor.core_end_u_m),
        )
        result = compute_corridor_zones(sites, corridor.length_m, direction, corridor.direction_increasing, spec)
        features = self.repo.list_features(project_id, corridor_id=corridor_id)
        settlement_pts = [
            f.chainage_m
            for f in features
            if f.chainage_m is not None and f.feature_type in {"building_cluster", "school", "market", "crossing", "bus_stop"}
        ]
        result["candidate_settlements"] = cluster_settlement_candidates(settlement_pts)
        result["corridor_id"] = corridor.id
        result["corridor_length_m"] = corridor.length_m
        result["revision"] = corridor.revision
        return result

    def list_features(self, project_id: str, corridor_id: str) -> list[CorridorFeature]:
        self.projects.get_project(project_id)
        if self.repo.get_corridor(project_id, corridor_id) is None:
            raise NotFoundError("Corridor not found in this project.")
        return self.repo.list_features(project_id, corridor_id=corridor_id)

    def add_feature(self, project_id: str, corridor_id: str, payload: CorridorFeatureCreate) -> CorridorFeature:
        project = self.projects.get_project(project_id)
        corridor = self.repo.get_corridor(project_id, corridor_id)
        if corridor is None:
            raise NotFoundError("Corridor not found in this project.")
        if payload.feature_type not in ALLOWED_FEATURE_TYPES:
            raise ValidationDomainError(f"Unsupported feature_type '{payload.feature_type}'.")
        if payload.site_id is not None and self.repo.resolve_site(project_id, payload.site_id) is None:
            raise NotFoundError("Referenced site not found in this project.")
        row = CorridorFeature(
            id=f"feat_{uuid.uuid4().hex[:12]}",
            project_id=project_id,
            corridor_id=corridor_id,
            site_id=payload.site_id,
            feature_type=payload.feature_type,
            label=payload.label,
            chainage_m=payload.chainage_m,
            lat=payload.lat,
            lon=payload.lon,
            crs=payload.crs,
            verified=False,
            origin=payload.origin,
            source=payload.source,
            licence=payload.licence,
            accuracy_m=payload.accuracy_m,
            contributor_role=payload.contributor_role,
            observed_date=payload.observed_date,
            properties_json=json.dumps(payload.properties),
            created_at=utc_now(),
        )
        self.session.add(row)
        bump_project_revision(self.session, project)
        self.session.commit()
        return row

    def preview_feature_import(
        self, project_id: str, corridor_id: str, fmt: str, content: str
    ) -> dict[str, Any]:
        self.projects.get_project(project_id)
        corridor = self.repo.get_corridor(project_id, corridor_id)
        if corridor is None:
            raise NotFoundError("Corridor not found in this project.")
        valid, errors, payload_hash = preview_import(fmt, content, corridor.length_m)
        row = ImportPreview(
            id=f"imp_{uuid.uuid4().hex[:12]}",
            project_id=project_id,
            corridor_id=corridor_id,
            format=fmt,
            valid_rows_json=json.dumps(valid),
            error_rows_json=json.dumps(errors),
            payload_hash=payload_hash,
            committed=False,
            created_at=utc_now(),
        )
        self.session.add(row)
        self.session.commit()
        return {
            "preview_id": row.id,
            "corridor_id": corridor_id,
            "format": fmt,
            "valid_count": len(valid),
            "error_count": len(errors),
            "valid_rows": valid,
            "error_rows": errors,
            "payload_hash": payload_hash,
        }

    def commit_feature_import(
        self, project_id: str, preview_id: str, *, actor_role: str, allow_partial: bool
    ) -> dict[str, Any]:
        project = self.projects.get_project(project_id)
        preview = self.repo.get_preview(project_id, preview_id)
        if preview is None:
            raise NotFoundError("Import preview not found in this project.")
        if preview.committed:
            return {
                "preview_id": preview.id,
                "already_committed": True,
                "inserted_count": 0,
                "message": "Preview was already committed; repeated commit is harmless.",
            }
        errors = json.loads(preview.error_rows_json)
        valid = json.loads(preview.valid_rows_json)
        if errors and not allow_partial:
            raise ValidationDomainError(
                f"Import preview contains {len(errors)} invalid row(s). Fix errors or explicitly set allow_partial=true."
            )
        inserted: list[str] = []
        now = utc_now()
        try:
            for item in valid:
                # Skip exact existing duplicate within same corridor
                existing = [
                    f
                    for f in self.repo.list_features(project_id, corridor_id=preview.corridor_id)
                    if f.feature_type == item["feature_type"]
                    and f.label.lower() == item["label"].lower()
                    and f.chainage_m == item["chainage_m"]
                ]
                if existing:
                    continue
                feat = CorridorFeature(
                    id=f"feat_{uuid.uuid4().hex[:12]}",
                    project_id=project_id,
                    corridor_id=preview.corridor_id,
                    site_id=None,
                    feature_type=item["feature_type"],
                    label=item["label"],
                    chainage_m=item["chainage_m"],
                    lat=item["lat"],
                    lon=item["lon"],
                    crs=item["crs"],
                    verified=False,
                    origin=item["origin"],
                    source=item["source"],
                    licence=item["licence"],
                    accuracy_m=item["accuracy_m"],
                    contributor_role=item["contributor_role"],
                    observed_date=item["observed_date"],
                    properties_json=json.dumps(item.get("properties") or {}),
                    created_at=now,
                )
                self.session.add(feat)
                inserted.append(feat.id)
            preview.committed = True
            bump_project_revision(self.session, project)
            record_event(
                self.session,
                project_id=project_id,
                event_type="import_committed",
                entity_type="corridor",
                entity_id=preview.corridor_id,
                actor_role=actor_role,
                message=f"Committed {len(inserted)} feature(s) from {preview.format} import preview {preview.id}.",
            )
            self.session.commit()
        except Exception:
            self.session.rollback()
            raise
        return {
            "preview_id": preview.id,
            "already_committed": False,
            "inserted_count": len(inserted),
            "inserted_ids": inserted,
            "skipped_error_rows": len(errors),
        }
