"""Opt-in expiring single-use pairing auth with project-scoped HttpOnly cookies & CSRF."""

from __future__ import annotations

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import Boolean, DateTime, ForeignKey, String, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.db import Base, UTCDateTime, get_session, utc_now
from app.domain.errors import ForbiddenError, NotFoundError
from app.modules.projects.service import ProjectService

SESSION_COOKIE = "rs2_session"
CSRF_HEADER = "X-CSRF-Token"

router = APIRouter(prefix="/auth", tags=["auth"])


class PairingCode(Base):
    __tablename__ = "pairing_codes"

    code_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    role: Mapped[str] = mapped_column(String(64), nullable=False, default="field_officer")
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    used: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class OperatorSession(Base):
    __tablename__ = "operator_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    csrf_token: Mapped[str] = mapped_column(String(64), nullable=False)
    project_id: Mapped[str] = mapped_column(String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    role: Mapped[str] = mapped_column(String(64), nullable=False, default="field_officer")
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    revoked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


def _sha256(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _is_loopback_client(request: Request) -> bool:
    # Any reverse-proxy header (e.g. Caddy forwarding phone traffic over 127.0.0.1) is remote.
    for hdr in ("x-forwarded-for", "forwarded", "x-real-ip", "x-forwarded-proto"):
        if request.headers.get(hdr):
            return False
    host = request.client.host if request.client else ""
    return host in {"127.0.0.1", "::1", "localhost", "testclient"}


class CreatePairingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    role: str = Field(default="field_officer", min_length=1, max_length=64)
    ttl_minutes: int = Field(default=10, ge=1, le=60)


class RedeemPairingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=6, max_length=64)


@router.post("/pairing-codes")
def create_pairing_code(
    payload: CreatePairingRequest, request: Request, session: Session = Depends(get_session)
) -> dict[str, Any]:
    """Generate a single-use expiring pairing code (loopback laptop operator only)."""
    if not _is_loopback_client(request):
        raise ForbiddenError("Pairing codes can only be issued from the local laptop console.", code="loopback_only")
    ProjectService(session).get_project(payload.project_id)
    raw_code = f"{secrets.token_hex(4).upper()}-{secrets.token_hex(2).upper()}"
    now = utc_now()
    expires = now + timedelta(minutes=payload.ttl_minutes)
    session.add(
        PairingCode(
            code_hash=_sha256(raw_code),
            project_id=payload.project_id,
            role=payload.role,
            expires_at=expires,
            used=False,
            created_at=now,
        )
    )
    session.commit()
    return {
        "code": raw_code,
        "project_id": payload.project_id,
        "role": payload.role,
        "expires_at": expires.isoformat(),
        "single_use": True,
    }


@router.post("/pair")
def redeem_pairing_code(
    payload: RedeemPairingRequest,
    request: Request,
    response: Response,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Exchange single-use pairing code for a project-scoped HttpOnly session + CSRF token."""
    code_hash = _sha256(payload.code.strip().upper())
    rec = session.get(PairingCode, code_hash)
    now = utc_now()
    if rec is None or rec.used or rec.expires_at < now:
        raise ForbiddenError("Pairing code is invalid, already used, or expired.", code="invalid_pairing_code")
    rec.used = True
    raw_token = secrets.token_urlsafe(32)
    csrf = secrets.token_hex(24)
    expires = now + timedelta(hours=12)
    sess = OperatorSession(
        id=f"sess_{uuid.uuid4().hex[:12]}",
        token_hash=_sha256(raw_token),
        csrf_token=csrf,
        project_id=rec.project_id,
        role=rec.role,
        expires_at=expires,
        revoked=False,
        created_at=now,
    )
    session.add(sess)
    session.commit()
    is_https = (
        request.url.scheme == "https"
        or request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower() == "https"
    )
    response.set_cookie(
        key=SESSION_COOKIE,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=is_https,
        max_age=12 * 3600,
        path="/",
    )
    return {
        "session_id": sess.id,
        "project_id": sess.project_id,
        "role": sess.role,
        "csrf_token": csrf,
        "expires_at": expires.isoformat(),
    }


@router.get("/me")
def get_me(request: Request, session: Session = Depends(get_session)) -> dict[str, Any]:
    raw_token = request.cookies.get(SESSION_COOKIE)
    require_auth = bool(getattr(request.app.state.settings, "require_auth", False))
    if not raw_token:
        return {"authenticated": False, "require_auth": require_auth, "is_loopback": _is_loopback_client(request)}
    sess = session.scalars(
        select(OperatorSession).where(OperatorSession.token_hash == _sha256(raw_token))
    ).first()
    if sess is None or sess.revoked or sess.expires_at < utc_now():
        return {"authenticated": False, "require_auth": require_auth, "expired": True}
    return {
        "authenticated": True,
        "session_id": sess.id,
        "project_id": sess.project_id,
        "role": sess.role,
        "csrf_token": sess.csrf_token,
        "expires_at": sess.expires_at.isoformat(),
    }


@router.post("/logout")
def logout(request: Request, response: Response, session: Session = Depends(get_session)) -> dict[str, Any]:
    raw_token = request.cookies.get(SESSION_COOKIE)
    if raw_token:
        sess = session.scalars(
            select(OperatorSession).where(OperatorSession.token_hash == _sha256(raw_token))
        ).first()
        if sess is not None:
            sess.revoked = True
            session.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"logged_out": True}


@router.post("/sessions/{session_id}/revoke")
def revoke_session(session_id: str, request: Request, session: Session = Depends(get_session)) -> dict[str, Any]:
    if not _is_loopback_client(request):
        raise ForbiddenError("Only local laptop console can revoke sessions.", code="loopback_only")
    sess = session.get(OperatorSession, session_id)
    if sess is None:
        raise NotFoundError("Session not found.")
    sess.revoked = True
    session.commit()
    return {"revoked": True, "session_id": session_id}
