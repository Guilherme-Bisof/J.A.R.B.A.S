import os
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlmodel import Session, select

from core.desktop_agent import (
    SCREENSHOTS_DIR,
    capture_screen,
    get_system_metrics,
    launch_authorized_app,
    list_authorized_directory,
    open_authorized_path,
    open_browser_search,
)
from core.security_engine import (
    ensure_security_defaults,
    is_kill_switch_active,
    record_audit,
    set_kill_switch,
)
from database import get_session
from models import AuditLog, AuthorizedApp, AuthorizedPath

router = APIRouter()


class KillSwitchBody(BaseModel):
    active: bool


class PathCreateBody(BaseModel):
    path: str
    label: str = ""
    access_mode: str = "read_open"


class AppCreateBody(BaseModel):
    alias: str
    display_name: str
    command: str
    risk_level: int = 1


class OpenAppBody(BaseModel):
    alias: str


class PathActionBody(BaseModel):
    path: str


class BrowserBody(BaseModel):
    query: str


@router.get("/metrics")
def desktop_metrics():
    """Telemetria em tempo real de CPU, RAM, GPU NVIDIA, Discos e Processos (Nivel 1)."""
    return get_system_metrics()


@router.get("/security")
def get_security_overview(session: Session = Depends(get_session)):
    """Retorna estado do Kill Switch, pastas autorizadas e aplicativos autorizados."""
    ensure_security_defaults(session)
    paths = session.exec(select(AuthorizedPath).order_by(AuthorizedPath.created_at.asc())).all()
    apps = session.exec(select(AuthorizedApp).order_by(AuthorizedApp.alias.asc())).all()
    return {
        "kill_switch": is_kill_switch_active(session),
        "authorized_paths": [
            {
                "id": p.id,
                "path": p.path,
                "label": p.label or os.path.basename(p.path) or p.path,
                "access_mode": p.access_mode,
            }
            for p in paths
        ],
        "authorized_apps": [
            {
                "id": a.id,
                "alias": a.alias,
                "display_name": a.display_name,
                "command": a.command,
                "risk_level": a.risk_level,
            }
            for a in apps
        ],
    }


@router.post("/security/kill-switch")
def toggle_kill_switch(body: KillSwitchBody, session: Session = Depends(get_session)):
    ensure_security_defaults(session)
    active = set_kill_switch(session, body.active)
    return {"kill_switch": active}


@router.post("/security/paths")
def add_authorized_path(body: PathCreateBody, session: Session = Depends(get_session)):
    ensure_security_defaults(session)
    real_path = os.path.realpath(body.path.strip())
    if not os.path.isdir(real_path):
        raise HTTPException(status_code=400, detail=f"Diretório não encontrado no sistema: {real_path}")

    existing = session.exec(select(AuthorizedPath).where(AuthorizedPath.path == real_path)).first()
    if existing:
        raise HTTPException(status_code=409, detail="Esta pasta já está autorizada.")

    row = AuthorizedPath(
        path=real_path,
        label=body.label.strip() or os.path.basename(real_path) or real_path,
        access_mode=body.access_mode,
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    record_audit(session, "authorize_path", real_path, 3, "allowed", "Pasta adicionada à whitelist.")
    return {"id": row.id, "path": row.path, "label": row.label, "access_mode": row.access_mode}


@router.delete("/security/paths/{path_id}")
def remove_authorized_path(path_id: str, session: Session = Depends(get_session)):
    row = session.get(AuthorizedPath, path_id)
    if not row:
        raise HTTPException(status_code=404, detail="Pasta autorizada não encontrada.")
    target = row.path
    session.delete(row)
    session.commit()
    record_audit(session, "revoke_path", target, 3, "allowed", "Pasta removida da whitelist.")
    return {"deleted": True}


@router.post("/security/apps")
def add_authorized_app(body: AppCreateBody, session: Session = Depends(get_session)):
    ensure_security_defaults(session)
    alias = body.alias.strip().lower()
    if not alias or not body.command.strip():
        raise HTTPException(status_code=400, detail="Alias e comando são obrigatórios.")

    existing = session.exec(select(AuthorizedApp).where(AuthorizedApp.alias == alias)).first()
    if existing:
        raise HTTPException(status_code=409, detail="Já existe um app com este alias.")

    row = AuthorizedApp(
        alias=alias,
        display_name=body.display_name.strip() or alias,
        command=body.command.strip(),
        risk_level=max(1, min(4, body.risk_level)),
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    record_audit(session, "authorize_app", alias, 3, "allowed", f"App '{row.display_name}' autorizado.")
    return {
        "id": row.id,
        "alias": row.alias,
        "display_name": row.display_name,
        "command": row.command,
        "risk_level": row.risk_level,
    }


@router.delete("/security/apps/{app_id}")
def remove_authorized_app(app_id: str, session: Session = Depends(get_session)):
    row = session.get(AuthorizedApp, app_id)
    if not row:
        raise HTTPException(status_code=404, detail="Aplicativo autorizado não encontrado.")
    alias = row.alias
    session.delete(row)
    session.commit()
    record_audit(session, "revoke_app", alias, 3, "allowed", "Aplicativo removido da whitelist.")
    return {"deleted": True}


@router.post("/action/open-app")
def action_open_app(body: OpenAppBody, session: Session = Depends(get_session)):
    try:
        return launch_authorized_app(session, body.alias)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/action/list-dir")
def action_list_dir(body: PathActionBody, session: Session = Depends(get_session)):
    try:
        return list_authorized_directory(session, body.path)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/action/open-path")
def action_open_path(body: PathActionBody, session: Session = Depends(get_session)):
    try:
        return open_authorized_path(session, body.path)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/action/browser-search")
def action_browser_search(body: BrowserBody, session: Session = Depends(get_session)):
    try:
        return open_browser_search(session, body.query)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/action/screenshot")
def action_screenshot(session: Session = Depends(get_session)):
    try:
        return capture_screen(session)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/screenshots/{filename}")
def get_screenshot(filename: str):
    safe = os.path.basename(filename)
    path = os.path.join(SCREENSHOTS_DIR, safe)
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail="Captura não encontrada.")
    return FileResponse(path, media_type="image/png")


@router.get("/audit")
def get_audit_logs(
    limit: int = Query(default=50, ge=1, le=200),
    session: Session = Depends(get_session),
):
    rows = session.exec(
        select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit)
    ).all()
    return [
        {
            "id": r.id,
            "action": r.action,
            "target": r.target,
            "risk_level": r.risk_level,
            "status": r.status,
            "details": r.details,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]
