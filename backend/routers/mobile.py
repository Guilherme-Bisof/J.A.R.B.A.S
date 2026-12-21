import secrets
import socket
from datetime import datetime, timezone
from typing import List

import psutil
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select

from core.security_engine import record_audit
from database import get_session
from models import KnowledgeItem, Project, SecuritySetting, utc_now
from routers.vault import _serialize

router = APIRouter()

TOKEN_KEY = "mobile_api_token"


class VerifyBody(BaseModel):
    token: str


def get_or_create_mobile_token(session: Session) -> str:
    row = session.get(SecuritySetting, TOKEN_KEY)
    if row and row.value:
        return row.value
    token = secrets.token_urlsafe(24)
    if not row:
        session.add(SecuritySetting(key=TOKEN_KEY, value=token))
    else:
        row.value = token
        row.updated_at = utc_now()
        session.add(row)
    session.commit()
    return token


def _detect_lan_ips() -> List[str]:
    ips: List[str] = []
    try:
        for iface, addrs in psutil.net_if_addrs().items():
            low = iface.lower()
            if "loopback" in low or "virtual" in low or "vethernet" in low:
                continue
            for a in addrs:
                if a.family == socket.AF_INET and a.address and not a.address.startswith(("127.", "169.254.")):
                    ips.append(a.address)
    except Exception:
        pass
    return ips or ["127.0.0.1"]


@router.get("/pairing")
def get_pairing_info(session: Session = Depends(get_session)):
    """Retorna IP da rede local, token autenticado e link de pareamento para o celular (PWA)."""
    token = get_or_create_mobile_token(session)
    lan_ips = _detect_lan_ips()
    primary_ip = lan_ips[0]
    pairing_url = f"http://{primary_ip}:8000/?pair_token={token}"
    return {
        "primary_ip": primary_ip,
        "lan_ips": lan_ips,
        "port": 8000,
        "token": token,
        "pairing_url": pairing_url,
        "auth_policy": "Localhost livre; acessos externos (Wi-Fi/VPN) exigem X-Jarbas-Token.",
    }


@router.post("/pairing/rotate-token")
def rotate_mobile_token(session: Session = Depends(get_session)):
    """Gera um novo token de pareamento (revoga celulares antigos imediatamente)."""
    new_token = secrets.token_urlsafe(24)
    row = session.get(SecuritySetting, TOKEN_KEY)
    if not row:
        session.add(SecuritySetting(key=TOKEN_KEY, value=new_token))
    else:
        row.value = new_token
        row.updated_at = utc_now()
        session.add(row)
    session.commit()
    record_audit(session, "mobile_rotate_token", "mobile_api_token", 3, "allowed", "Token mobile rotacionado.")
    lan_ips = _detect_lan_ips()
    primary_ip = lan_ips[0]
    return {
        "token": new_token,
        "pairing_url": f"http://{primary_ip}:8000/?pair_token={new_token}",
    }


@router.post("/verify")
def verify_mobile_token(body: VerifyBody, session: Session = Depends(get_session)):
    """Valida o token enviado pelo aplicativo mobile."""
    expected = get_or_create_mobile_token(session)
    valid = secrets.compare_digest(body.token.strip(), expected)
    if not valid:
        record_audit(session, "mobile_auth", "invalid_token", 3, "blocked", "Tentativa de pareamento com token inválido.")
        raise HTTPException(status_code=401, detail="Token de pareamento inválido.")
    return {"authenticated": True, "system": "J.A.R.B.A.S. Supreme"}


@router.get("/sync-bundle")
def get_offline_sync_bundle(session: Session = Depends(get_session)):
    """
    Exporta pacote leve de sincronizacao offline para o celular (notas, memorias,
    guias de sobrevivencia, fichas de documentos e projetos).
    """
    items = session.exec(
        select(KnowledgeItem).order_by(KnowledgeItem.updated_at.desc())
    ).all()
    projects = session.exec(
        select(Project).order_by(Project.updated_at.desc())
    ).all()

    serialized_items = []
    for it in items:
        s = _serialize(session, it)
        serialized_items.append(
            {
                "id": s.id,
                "title": s.title,
                "content": (s.content or "")[:12000],
                "item_type": s.item_type,
                "category": s.category,
                "tags": s.tags,
                "project_id": s.project_id,
                "importance": s.importance,
                "updated_at": s.updated_at.isoformat() if hasattr(s.updated_at, "isoformat") else str(s.updated_at),
            }
        )

    return {
        "synced_at": datetime.now(timezone.utc).isoformat(),
        "counts": {
            "items": len(serialized_items),
            "projects": len(projects),
        },
        "projects": [
            {"id": p.id, "name": p.name, "description": p.description, "status": p.status}
            for p in projects
        ],
        "items": serialized_items,
    }
