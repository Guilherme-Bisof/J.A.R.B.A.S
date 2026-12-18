from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select
from pydantic import BaseModel
from typing import Optional

from database import get_session
from models import Project, KnowledgeItem, Conversation
from routers.vault import _serialize

router = APIRouter()

class ProjectCreate(BaseModel):
    name: str
    description: str = ""
    status: str = "active"

class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    status: Optional[str] = None

@router.get("/")
def get_projects(session: Session = Depends(get_session)):
    """Lista todos os projetos cadastrados."""
    return session.exec(select(Project).order_by(Project.updated_at.desc())).all()

@router.post("/")
def create_project(data: ProjectCreate, session: Session = Depends(get_session)):
    """Cria um novo projeto."""
    project = Project(**data.model_dump())
    session.add(project)
    session.commit()
    session.refresh(project)
    return project

@router.patch("/{project_id}")
def update_project(project_id: str, data: ProjectUpdate, session: Session = Depends(get_session)):
    """Atualiza as informações de um projeto (ex: mudar status para 'archived')."""
    project = session.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Projeto não encontrado.")
    
    for key, val in data.model_dump(exclude_unset=True).items():
        setattr(project, key, val)
    project.updated_at = datetime.now(timezone.utc)
        
    session.add(project)
    session.commit()
    session.refresh(project)
    return project

@router.get("/{project_id}/workspace")
def get_project_workspace(project_id: str, session: Session = Depends(get_session)):
    """Retorna o ambiente completo de um projeto: metadados, contagens, itens e conversas vinculadas."""
    project = session.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Projeto não encontrado.")

    items = session.exec(
        select(KnowledgeItem)
        .where(KnowledgeItem.project_id == project_id)
        .order_by(KnowledgeItem.updated_at.desc())
    ).all()

    conversations = session.exec(
        select(Conversation)
        .where(Conversation.project_id == project_id)
        .order_by(Conversation.updated_at.desc())
    ).all()

    counts = {
        "total": len(items),
        "note": sum(1 for i in items if i.item_type == "note"),
        "memory": sum(1 for i in items if i.item_type == "memory"),
        "document": sum(1 for i in items if i.item_type == "document"),
        "fact": sum(1 for i in items if i.item_type == "fact"),
        "conversations": len(conversations),
    }

    return {
        "project": project,
        "counts": counts,
        "items": [_serialize(session, item) for item in items],
        "conversations": conversations,
    }

@router.delete("/{project_id}")
def delete_project(project_id: str, session: Session = Depends(get_session)):
    """Deleta o projeto e desvincula itens/conversas associadas sem perder conhecimento."""
    project = session.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Projeto não encontrado.")

    linked_items = session.exec(
        select(KnowledgeItem).where(KnowledgeItem.project_id == project_id)
    ).all()
    for item in linked_items:
        item.project_id = None
        session.add(item)

    linked_convs = session.exec(
        select(Conversation).where(Conversation.project_id == project_id)
    ).all()
    for conv in linked_convs:
        conv.project_id = None
        session.add(conv)

    session.delete(project)
    session.commit()
    return {"ok": True}