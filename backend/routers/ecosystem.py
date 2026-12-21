import json
import os
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select

from core.fts import upsert_fts_item
from core.security_engine import record_audit, validate_authorized_path
from core.wikilinks import sync_wikilinks
from database import get_session
from models import CanvasBoard, KnowledgeItem, NoteTemplate, Project, utc_now
from routers.vault import _serialize, _sync_category, _sync_tags

router = APIRouter()

DEFAULT_TEMPLATES = [
    {
        "name": "Perfil de Pessoa",
        "category": "pessoas",
        "item_type": "note",
        "default_tags": "pessoa, perfil",
        "content": (
            "# Nome Completo\n\n"
            "## Resumo\n- **Área / Papel:** \n- **Contexto:** \n\n"
            "## Principais Contribuições / Fatos\n- \n\n"
            "## Conexões\n- Relacionado a: [[...]]\n"
        ),
    },
    {
        "name": "Ficha de Estudo",
        "category": "estudos",
        "item_type": "note",
        "default_tags": "estudo, resumo",
        "content": (
            "# Tema de Estudo\n\n"
            "## Conceito Central\n\n"
            "## Fórmulas / Regras-Chave\n- \n\n"
            "## Exemplos Práticos\n- \n\n"
            "## Dúvidas & Próximos Passos\n- [ ] \n"
        ),
    },
    {
        "name": "Documentação de Projeto",
        "category": "projetos",
        "item_type": "note",
        "default_tags": "projeto, arquitetura",
        "content": (
            "# Projeto — Visão Técnica\n\n"
            "## Objetivo\n\n"
            "## Stack & Arquitetura\n- **Frontend:** \n- **Backend:** \n- **Banco de Dados:** \n\n"
            "## Decisões (ADRs)\n- \n\n"
            "## Próximos Marcos\n- [ ] \n"
        ),
    },
    {
        "name": "Pesquisa Científica",
        "category": "ciencia",
        "item_type": "note",
        "default_tags": "pesquisa, ciencia",
        "content": (
            "# Título da Pesquisa\n\n"
            "## Hipótese / Pergunta\n\n"
            "## Evidências & Fontes\n- \n\n"
            "## Conclusões\n\n"
            "## Referências Cruzadas\n- [[...]]\n"
        ),
    },
    {
        "name": "Decisão de Arquitetura (ADR)",
        "category": "decisoes",
        "item_type": "fact",
        "default_tags": "adr, arquitetura, decisao",
        "content": (
            "# ADR — Título da Decisão\n\n"
            "## Contexto\n\n"
            "## Decisão Adotada\n\n"
            "## Alternativas Descartadas\n- \n\n"
            "## Consequências & Trade-offs\n- \n"
        ),
    },
    {
        "name": "Manual de Sobrevivência Offline",
        "category": "sobrevivencia",
        "item_type": "note",
        "default_tags": "sobrevivencia, emergencia, offline",
        "content": (
            "# Protocolo de Emergência\n\n"
            "## Quando Aplicar\n\n"
            "## Materiais Necessários\n- \n\n"
            "## Passo a Passo Imediato\n1. \n2. \n3. \n\n"
            "## Alertas de Segurança\n- \n"
        ),
    },
]


def _ensure_default_templates(session: Session) -> None:
    existing = {t.name for t in session.exec(select(NoteTemplate)).all()}
    changed = False
    for tpl in DEFAULT_TEMPLATES:
        if tpl["name"] not in existing:
            session.add(NoteTemplate(**tpl))
            changed = True
    if changed:
        session.commit()


class CanvasCreate(BaseModel):
    name: str
    description: str = ""
    nodes: List[Dict[str, Any]] = []
    edges: List[Dict[str, Any]] = []
    project_id: Optional[str] = None


class CanvasUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    nodes: Optional[List[Dict[str, Any]]] = None
    edges: Optional[List[Dict[str, Any]]] = None


class TemplateCreate(BaseModel):
    name: str
    category: str = "general"
    item_type: str = "note"
    default_tags: str = ""
    content: str


class ApplyTemplateBody(BaseModel):
    title: str
    project_id: Optional[str] = None
    extra_tags: str = ""


class ObsidianExportBody(BaseModel):
    target_dir: str


def _serialize_canvas(c: CanvasBoard) -> dict:
    try:
        nodes = json.loads(c.nodes_json or "[]")
    except Exception:
        nodes = []
    try:
        edges = json.loads(c.edges_json or "[]")
    except Exception:
        edges = []
    return {
        "id": c.id,
        "name": c.name,
        "description": c.description,
        "nodes": nodes,
        "edges": edges,
        "project_id": c.project_id,
        "created_at": c.created_at.isoformat(),
        "updated_at": c.updated_at.isoformat(),
    }


# ─── CANVAS VISUAL ──────────────────────────────────────────────
@router.get("/canvases")
def list_canvases(session: Session = Depends(get_session)):
    rows = session.exec(select(CanvasBoard).order_by(CanvasBoard.updated_at.desc())).all()
    return [_serialize_canvas(c) for c in rows]


@router.post("/canvases")
def create_canvas(body: CanvasCreate, session: Session = Depends(get_session)):
    c = CanvasBoard(
        name=body.name.strip() or "Novo Canvas",
        description=body.description.strip(),
        nodes_json=json.dumps(body.nodes, ensure_ascii=False),
        edges_json=json.dumps(body.edges, ensure_ascii=False),
        project_id=body.project_id,
    )
    session.add(c)
    session.commit()
    session.refresh(c)
    return _serialize_canvas(c)


@router.put("/canvases/{canvas_id}")
def update_canvas(
    canvas_id: str,
    body: CanvasUpdate,
    session: Session = Depends(get_session),
):
    c = session.get(CanvasBoard, canvas_id)
    if not c:
        raise HTTPException(status_code=404, detail="Canvas não encontrado.")
    if body.name is not None:
        c.name = body.name.strip() or c.name
    if body.description is not None:
        c.description = body.description
    if body.nodes is not None:
        c.nodes_json = json.dumps(body.nodes, ensure_ascii=False)
    if body.edges is not None:
        c.edges_json = json.dumps(body.edges, ensure_ascii=False)
    c.updated_at = utc_now()
    session.add(c)
    session.commit()
    session.refresh(c)
    return _serialize_canvas(c)


@router.delete("/canvases/{canvas_id}")
def delete_canvas(canvas_id: str, session: Session = Depends(get_session)):
    c = session.get(CanvasBoard, canvas_id)
    if not c:
        raise HTTPException(status_code=404, detail="Canvas não encontrado.")
    session.delete(c)
    session.commit()
    return {"deleted": True}


# ─── TEMPLATES REUTILIZAVEIS ────────────────────────────────────
@router.get("/templates")
def list_templates(session: Session = Depends(get_session)):
    _ensure_default_templates(session)
    rows = session.exec(select(NoteTemplate).order_by(NoteTemplate.name.asc())).all()
    return [
        {
            "id": t.id,
            "name": t.name,
            "category": t.category,
            "item_type": t.item_type,
            "default_tags": t.default_tags,
            "content": t.content,
        }
        for t in rows
    ]


@router.post("/templates")
def create_template(body: TemplateCreate, session: Session = Depends(get_session)):
    _ensure_default_templates(session)
    existing = session.exec(select(NoteTemplate).where(NoteTemplate.name == body.name.strip())).first()
    if existing:
        raise HTTPException(status_code=409, detail="Já existe um template com este nome.")
    t = NoteTemplate(
        name=body.name.strip(),
        category=body.category.strip().lower() or "general",
        item_type=body.item_type.strip().lower() or "note",
        default_tags=body.default_tags.strip(),
        content=body.content,
    )
    session.add(t)
    session.commit()
    session.refresh(t)
    return t


@router.delete("/templates/{template_id}")
def delete_template(template_id: str, session: Session = Depends(get_session)):
    t = session.get(NoteTemplate, template_id)
    if not t:
        raise HTTPException(status_code=404, detail="Template não encontrado.")
    session.delete(t)
    session.commit()
    return {"deleted": True}


@router.post("/templates/{template_id}/apply")
def apply_template(
    template_id: str,
    body: ApplyTemplateBody,
    session: Session = Depends(get_session),
):
    """Cria imediatamente um KnowledgeItem no Cofre baseado no template."""
    t = session.get(NoteTemplate, template_id)
    if not t:
        raise HTTPException(status_code=404, detail="Template não encontrado.")

    cat_id = _sync_category(session, t.category)
    item = KnowledgeItem(
        title=body.title.strip() or t.name,
        content=t.content,
        item_type=t.item_type,
        category_id=cat_id,
        source=f"template:{t.name}",
        importance=6,
        project_id=body.project_id,
    )
    session.add(item)
    session.commit()
    session.refresh(item)

    merged_tags = ", ".join(
        x for x in [t.default_tags, body.extra_tags] if x and x.strip()
    )
    if merged_tags:
        _sync_tags(session, item.id, merged_tags)
    sync_wikilinks(session, item)
    upsert_fts_item(session, item)
    return _serialize(session, item)


# ─── EXPORTACAO / BACKUP / INTEROPERABILIDADE OBSIDIAN ──────────
@router.get("/export/json")
def export_full_backup_json(session: Session = Depends(get_session)):
    """Exporta backup completo do Cofre, Projetos e Canvas em JSON (Soberania de Dados)."""
    items = [_serialize(session, it).model_dump(mode="json") for it in session.exec(select(KnowledgeItem)).all()]
    projects = [
        {
            "id": p.id,
            "name": p.name,
            "description": p.description,
            "status": p.status,
            "repo_path": p.repo_path,
        }
        for p in session.exec(select(Project)).all()
    ]
    canvases = [_serialize_canvas(c) for c in session.exec(select(CanvasBoard)).all()]
    return {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "system": "J.A.R.B.A.S. Supreme",
        "counts": {
            "items": len(items),
            "projects": len(projects),
            "canvases": len(canvases),
        },
        "projects": projects,
        "items": items,
        "canvases": canvases,
    }


def _safe_filename(title: str) -> str:
    clean = re.sub(r'[<>:"/\\|?*]+', "_", (title or "nota").strip())
    return (clean[:80] or "nota") + ".md"


@router.post("/export/obsidian")
def export_vault_to_obsidian_markdown(
    body: ObsidianExportBody,
    session: Session = Depends(get_session),
):
    """
    Exporta o Knowledge Vault em arquivos Markdown (.md) com frontmatter YAML
    compativeis com Obsidian para uma pasta autorizada pelo Security Engine.
    """
    try:
        real_dir = validate_authorized_path(
            session, body.target_dir, action="export_obsidian", risk_level=2
        )
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))

    os.makedirs(real_dir, exist_ok=True)
    items = session.exec(select(KnowledgeItem)).all()
    exported = 0
    for it in items:
        s = _serialize(session, it)
        tags_yaml = "\n".join(
            f"  - {t.strip()}" for t in (s.tags or "").split(",") if t.strip()
        )
        frontmatter = (
            f"---\n"
            f"id: {s.id}\n"
            f"title: \"{s.title.replace('\"', '')}\"\n"
            f"type: {s.item_type}\n"
            f"category: {s.category}\n"
            f"importance: {s.importance}\n"
            + (f"tags:\n{tags_yaml}\n" if tags_yaml else "")
            + "---\n\n"
        )
        out_file = os.path.join(real_dir, _safe_filename(s.title))
        with open(out_file, "w", encoding="utf-8") as f:
            f.write(frontmatter + (s.content or ""))
        exported += 1

    record_audit(
        session,
        action="export_obsidian",
        target=real_dir,
        risk_level=2,
        status="allowed",
        details=f"{exported} notas exportadas em Markdown compatível com Obsidian.",
    )
    return {"exported_count": exported, "target_dir": real_dir}
