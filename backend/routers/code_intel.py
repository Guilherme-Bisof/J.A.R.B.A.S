import os
import threading
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlmodel import Session, select

import database
from core.embeddings import index_item_embeddings
from core.fts import upsert_fts_item
from core.git_intel import get_git_overview, suggest_semantic_commit
from core.project_scanner import (
    build_architecture_markdown,
    scan_repository,
    search_symbols,
)
from core.security_engine import record_audit, validate_authorized_path
from core.wikilinks import sync_wikilinks
from database import get_session
from models import KnowledgeItem, Project, utc_now
from routers.vault import _sync_category, _sync_tags

router = APIRouter()


class LinkRepoBody(BaseModel):
    repo_path: str


class ScanBody(BaseModel):
    save_map_to_vault: bool = True


def _bg_embed_note(item_id: str) -> None:
    try:
        with Session(database.engine) as bg:
            it = bg.get(KnowledgeItem, item_id)
            if it:
                index_item_embeddings(bg, it)
    except Exception:
        pass


def _get_project_repo(session: Session, project_id: str, action: str) -> tuple[Project, str]:
    project = session.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Projeto não encontrado.")
    if not project.repo_path:
        raise HTTPException(
            status_code=400,
            detail="Nenhum repositório local vinculado a este projeto ainda.",
        )
    try:
        real_path = validate_authorized_path(session, project.repo_path, action=action, risk_level=1)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    if not os.path.isdir(real_path):
        raise HTTPException(status_code=404, detail=f"Diretório não encontrado: {real_path}")
    return project, real_path


@router.post("/projects/{project_id}/link-repo")
def link_repository(
    project_id: str,
    body: LinkRepoBody,
    session: Session = Depends(get_session),
):
    """Vincula uma pasta de repositorio autorizada ao Projeto."""
    project = session.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Projeto não encontrado.")

    try:
        real_path = validate_authorized_path(
            session, body.repo_path, action="link_repo", risk_level=2
        )
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))

    if not os.path.isdir(real_path):
        raise HTTPException(status_code=400, detail=f"Pasta não encontrada: {real_path}")

    project.repo_path = real_path
    project.updated_at = utc_now()
    session.add(project)
    session.commit()
    session.refresh(project)
    record_audit(session, "link_repo", real_path, 2, "allowed", f"Vinculado ao projeto '{project.name}'.")
    return {
        "project_id": project.id,
        "name": project.name,
        "repo_path": project.repo_path,
    }


@router.post("/projects/{project_id}/scan")
def scan_project_repository(
    project_id: str,
    body: ScanBody = ScanBody(),
    session: Session = Depends(get_session),
):
    """Escaneia o repositorio do projeto e opcionalmente salva/atualiza o Mapa de Arquitetura no Cofre."""
    project, real_path = _get_project_repo(session, project_id, action="project_scan")
    scan = scan_repository(real_path)
    git_info = get_git_overview(real_path)
    map_md = build_architecture_markdown(project.name, scan)

    saved_note_id: Optional[str] = None
    if body.save_map_to_vault:
        note_title = f"Mapa de Arquitetura — {project.name}"
        existing = session.exec(
            select(KnowledgeItem)
            .where(KnowledgeItem.project_id == project.id)
            .where(KnowledgeItem.title == note_title)
        ).first()

        if existing:
            existing.content = map_md
            existing.updated_at = utc_now()
            session.add(existing)
            session.commit()
            session.refresh(existing)
            item = existing
        else:
            cat_id = _sync_category(session, "arquitetura")
            item = KnowledgeItem(
                title=note_title,
                content=map_md,
                item_type="note",
                category_id=cat_id,
                source=f"scanner:{real_path}",
                importance=8,
                project_id=project.id,
            )
            session.add(item)
            session.commit()
            session.refresh(item)

        tags_list = ["arquitetura", "codigo", project.name.lower()] + [
            fw.lower() for fw in scan.get("frameworks", [])[:4]
        ]
        _sync_tags(session, item.id, ", ".join(tags_list))
        sync_wikilinks(session, item)
        upsert_fts_item(session, item)
        threading.Thread(target=_bg_embed_note, args=(item.id,), daemon=True).start()
        saved_note_id = item.id

    record_audit(
        session,
        "project_scan",
        real_path,
        1,
        "allowed",
        f"{scan['total_files']} arquivos, {scan['total_symbols']} símbolos.",
    )
    return {
        "scan": scan,
        "git": git_info,
        "architecture_markdown": map_md,
        "saved_note_id": saved_note_id,
    }


@router.get("/projects/{project_id}/symbols")
def search_project_symbols(
    project_id: str,
    q: str = Query(default=""),
    kind: str = Query(default="all"),
    limit: int = Query(default=50, ge=1, le=200),
    session: Session = Depends(get_session),
):
    """Busca funcoes, classes, componentes e rotas no repositorio vinculado ao projeto."""
    _project, real_path = _get_project_repo(session, project_id, action="search_symbols")
    items = search_symbols(real_path, query=q, kind=kind, limit=limit)
    return {"query": q, "kind": kind, "total": len(items), "symbols": items}


@router.get("/projects/{project_id}/git")
def get_project_git(
    project_id: str,
    session: Session = Depends(get_session),
):
    """Consulta branch, status, commits e diff local do repositorio do projeto."""
    _project, real_path = _get_project_repo(session, project_id, action="git_status")
    return get_git_overview(real_path)


@router.post("/projects/{project_id}/git/suggest-commit")
def suggest_project_commit(
    project_id: str,
    session: Session = Depends(get_session),
):
    """Sugere mensagem de commit semantica baseada no diff local atual."""
    _project, real_path = _get_project_repo(session, project_id, action="git_suggest_commit")
    try:
        return suggest_semantic_commit(real_path)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
