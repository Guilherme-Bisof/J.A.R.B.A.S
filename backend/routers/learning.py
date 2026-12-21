from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlmodel import Session, select

from core.learning import (
    analyze_conversation,
    approve_suggestion,
    detect_vault_patterns,
    merge_suggestion,
)
from database import get_session
from models import LearningSuggestion, utc_now
from routers.vault import _serialize

router = APIRouter()


class ApproveBody(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    suggested_type: Optional[str] = None
    category_name: Optional[str] = None
    tags: Optional[str] = None
    project_id: Optional[str] = None


class MergeBody(BaseModel):
    target_id: Optional[str] = None
    additional_content: Optional[str] = None


def _serialize_suggestion(s: LearningSuggestion) -> dict:
    return {
        "id": s.id,
        "title": s.title,
        "content": s.content,
        "suggested_type": s.suggested_type,
        "category_name": s.category_name,
        "tags": s.tags,
        "confidence": s.confidence,
        "source_type": s.source_type,
        "source_id": s.source_id,
        "project_id": s.project_id,
        "duplicate_of_id": s.duplicate_of_id,
        "duplicate_of_title": s.duplicate_of_title,
        "status": s.status,
        "created_knowledge_id": s.created_knowledge_id,
        "created_at": s.created_at.isoformat(),
        "updated_at": s.updated_at.isoformat(),
    }


@router.get("/inbox")
def get_inbox(
    status: str = Query(default="pending"),
    session: Session = Depends(get_session),
):
    """Lista sugestoes do Knowledge Inbox e contadores por status."""
    all_rows = session.exec(
        select(LearningSuggestion).order_by(LearningSuggestion.created_at.desc())
    ).all()

    counts = {"pending": 0, "approved": 0, "merged": 0, "rejected": 0}
    for row in all_rows:
        if row.status in counts:
            counts[row.status] += 1

    if status == "all":
        filtered = all_rows
    else:
        filtered = [r for r in all_rows if r.status == status]

    return {
        "counts": counts,
        "items": [_serialize_suggestion(r) for r in filtered],
    }


@router.post("/analyze/conversation/{conversation_id}")
def analyze_conv_endpoint(
    conversation_id: str,
    session: Session = Depends(get_session),
):
    """Analisa uma conversa e envia fatos/decisoes relevantes para o Knowledge Inbox."""
    try:
        created = analyze_conversation(session, conversation_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))

    return {
        "created_count": len(created),
        "items": [_serialize_suggestion(s) for s in created],
    }


@router.post("/detect-patterns")
def detect_patterns_endpoint(session: Session = Depends(get_session)):
    """Escaneia o Cofre por padroes recorrentes (tags/preferencias) e envia ao Inbox."""
    created = detect_vault_patterns(session)
    return {
        "created_count": len(created),
        "items": [_serialize_suggestion(s) for s in created],
    }


@router.post("/inbox/{suggestion_id}/approve")
def approve_endpoint(
    suggestion_id: str,
    body: ApproveBody = ApproveBody(),
    session: Session = Depends(get_session),
):
    """Aprova uma sugestao do Inbox (com edicoes opcionais) e grava no Cofre."""
    sugg = session.get(LearningSuggestion, suggestion_id)
    if not sugg:
        raise HTTPException(status_code=404, detail="Sugestão não encontrada.")
    if sugg.status != "pending":
        raise HTTPException(status_code=400, detail=f"Sugestão já está '{sugg.status}'.")

    item = approve_suggestion(
        session,
        sugg,
        title=body.title,
        content=body.content,
        suggested_type=body.suggested_type,
        category_name=body.category_name,
        tags=body.tags,
        project_id=body.project_id,
    )
    return {
        "suggestion": _serialize_suggestion(sugg),
        "knowledge_item": _serialize(session, item),
    }


@router.post("/inbox/{suggestion_id}/merge")
def merge_endpoint(
    suggestion_id: str,
    body: MergeBody = MergeBody(),
    session: Session = Depends(get_session),
):
    """Mescla uma sugestao em um KnowledgeItem existente (evitando duplicidade)."""
    sugg = session.get(LearningSuggestion, suggestion_id)
    if not sugg:
        raise HTTPException(status_code=404, detail="Sugestão não encontrada.")
    if sugg.status != "pending":
        raise HTTPException(status_code=400, detail=f"Sugestão já está '{sugg.status}'.")

    try:
        item = merge_suggestion(
            session,
            sugg,
            target_id=body.target_id,
            additional_content=body.additional_content,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return {
        "suggestion": _serialize_suggestion(sugg),
        "knowledge_item": _serialize(session, item),
    }


@router.post("/inbox/{suggestion_id}/reject")
def reject_endpoint(
    suggestion_id: str,
    session: Session = Depends(get_session),
):
    """Rejeita uma sugestao do Inbox sem gravar no Cofre."""
    sugg = session.get(LearningSuggestion, suggestion_id)
    if not sugg:
        raise HTTPException(status_code=404, detail="Sugestão não encontrada.")
    sugg.status = "rejected"
    sugg.updated_at = utc_now()
    session.add(sugg)
    session.commit()
    return {"suggestion": _serialize_suggestion(sugg)}


@router.delete("/inbox/{suggestion_id}")
def delete_inbox_item(
    suggestion_id: str,
    session: Session = Depends(get_session),
):
    """Remove permanentemente um registro do Inbox."""
    sugg = session.get(LearningSuggestion, suggestion_id)
    if not sugg:
        raise HTTPException(status_code=404, detail="Sugestão não encontrada.")
    session.delete(sugg)
    session.commit()
    return {"deleted": True}
