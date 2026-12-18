import json
import os
import re
from datetime import datetime, timezone
from typing import List, Optional, Tuple
from fastapi import APIRouter, Body, Depends, HTTPException
from sqlmodel import Session, select, or_
from pydantic import BaseModel

from database import get_session
from models import Conversation, Message, KnowledgeItem, KnowledgeLink
from config import SYSTEM_PROMPT, OLLAMA_BASE_URL, OLLAMA_MODEL
from core.ai.provider import OllamaProvider
from core.processor import extrair_texto
from core.fts import search_fts, STOPWORDS_PT_EN

router = APIRouter()

class ConversationCreate(BaseModel):
    title: str = "New Conversation"
    project_id: Optional[str] = None

class SendRequest(BaseModel):
    conversation_id: str
    content: str

class SendResponse(BaseModel):
    user_message: dict
    assistant_message: dict

def _get_item_text(item: KnowledgeItem, backend_root: str) -> str:
    if item.item_type == "document":
        texto_doc = item.content or ""
        if not texto_doc and item.source and not item.source.lower().endswith(".pdf"):
            full_path = item.source if os.path.isabs(item.source) else os.path.join(backend_root, item.source)
            if os.path.exists(full_path):
                texto_doc = extrair_texto(full_path)
        return texto_doc
    return item.content or ""


def _serialize_message(msg: Message) -> dict:
    try:
        sources = json.loads(msg.sources_json or "[]")
        if not isinstance(sources, list):
            sources = []
    except Exception:
        sources = []
    return {
        "id": msg.id,
        "conversation_id": msg.conversation_id,
        "role": msg.role,
        "content": msg.content,
        "sources": sources,
        "created_at": msg.created_at.isoformat(),
    }


def buscar_contexto_com_fontes(
    session: Session,
    pergunta: str,
    project_id: Optional[str] = None,
) -> Tuple[str, List[dict]]:
    """
    RAG local com FTS5 (BM25 + sem acentos) + expansao de 1 salto no grafo (KnowledgeLink).
    Quando project_id e informado, isola a busca ao contexto daquele projeto.
    Retorna (contexto_text, sources_list).
    """
    backend_root = os.path.dirname(os.path.dirname(__file__))

    # 1. Busca primaria via SQLite FTS5 (top 5, ignorando stopwords genericas)
    fts_matches = search_fts(
        session,
        query=pergunta,
        project_id=project_id,
        limit=5,
        filter_stopwords=True,
    )
    primary_items = [item for item, _snip in fts_matches]

    # Fallback por palavras-chave relevantes caso FTS5 nao retorne nada
    if not primary_items:
        pergunta_limpa = re.sub(r'[^\w\s]', '', pergunta)
        palavras_chave = [
            p.lower() for p in pergunta_limpa.split()
            if len(p) > 3 and p.lower() not in STOPWORDS_PT_EN
        ]
        if not palavras_chave:
            return "", []
        stmt = select(KnowledgeItem)
        if project_id:
            stmt = stmt.where(KnowledgeItem.project_id == project_id)
        for item in session.exec(stmt).all():
            texto = _get_item_text(item, backend_root)
            if any(p in f"{item.title} {texto}".lower() for p in palavras_chave):
                primary_items.append(item)
                if len(primary_items) >= 5:
                    break

    if not primary_items:
        return "", []

    primary_ids = {item.id for item in primary_items}
    primary_titles = {item.id: item.title for item in primary_items}

    # 2. Expansao de 1 salto pelo Grafo de Conhecimento (respeitando isolamento de projeto)
    neighbor_entries = []
    seen_neighbors = set()
    for p_item in primary_items:
        links = session.exec(
            select(KnowledgeLink).where(
                or_(KnowledgeLink.from_id == p_item.id, KnowledgeLink.to_id == p_item.id)
            )
        ).all()
        for link in links:
            other_id = link.to_id if link.from_id == p_item.id else link.from_id
            if other_id in primary_ids or other_id in seen_neighbors:
                continue
            neighbor = session.get(KnowledgeItem, other_id)
            if neighbor and (not project_id or neighbor.project_id == project_id):
                seen_neighbors.add(other_id)
                neighbor_entries.append((neighbor, primary_titles[p_item.id], link.link_type))
                if len(neighbor_entries) >= 5:
                    break
        if len(neighbor_entries) >= 5:
            break

    # 3. Montagem do contexto estruturado + metadados de fontes
    sources: List[dict] = []
    partes = ["=== FONTES PRINCIPAIS (COFRE) ==="]
    for item in primary_items:
        texto = _get_item_text(item, backend_root)[:8000]
        partes.append(f"[{item.item_type.upper()}: {item.title}]\n{texto}\n")
        sources.append({
            "id": item.id,
            "title": item.title,
            "item_type": item.item_type,
            "via": "direct",
        })

    if neighbor_entries:
        partes.append("=== CONTEXTO RELACIONADO (GRAFO DE CONHECIMENTO) ===")
        for neighbor, via_title, link_type in neighbor_entries:
            texto = _get_item_text(neighbor, backend_root)[:3000]
            partes.append(
                f"[{neighbor.item_type.upper()}: {neighbor.title}] (Conectado a '{via_title}' via {link_type})\n{texto}\n"
            )
            sources.append({
                "id": neighbor.id,
                "title": neighbor.title,
                "item_type": neighbor.item_type,
                "via": "graph",
                "link_type": link_type,
            })

    return "\n".join(partes), sources


def buscar_contexto_avancado(session: Session, pergunta: str, project_id: Optional[str] = None) -> str:
    contexto, _sources = buscar_contexto_com_fontes(session, pergunta, project_id=project_id)
    return contexto

#  ROTAS DO CHAT 

@router.get("/conversations")
def get_conversations(project_id: Optional[str] = None, session: Session = Depends(get_session)):
    stmt = select(Conversation)
    if project_id:
        stmt = stmt.where(Conversation.project_id == project_id)
    return session.exec(stmt.order_by(Conversation.updated_at.desc())).all()

@router.post("/conversations")
def create_conversation(
    data: Optional[ConversationCreate] = Body(default=None),
    title: Optional[str] = None,
    project_id: Optional[str] = None,
    session: Session = Depends(get_session),
):
    resolved_title = (data.title if data and data.title else None) or title or "New Conversation"
    resolved_project_id = (data.project_id if data and data.project_id is not None else None) or project_id
    conv = Conversation(title=resolved_title, project_id=resolved_project_id)
    session.add(conv)
    session.commit()
    session.refresh(conv)
    return conv

@router.delete("/conversations/{conv_id}")
def delete_conversation(conv_id: str, session: Session = Depends(get_session)):
    conv = session.get(Conversation, conv_id)
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")

    msgs = session.exec(select(Message).where(Message.conversation_id == conv_id)).all()
    for msg in msgs:
        session.delete(msg)

    session.delete(conv)
    session.commit()
    return {"message": "Conversation deleted"}

@router.get("/conversations/{conv_id}/messages")
def get_messages(conv_id: str, session: Session = Depends(get_session)):
    msgs = session.exec(
        select(Message).where(Message.conversation_id == conv_id).order_by(Message.created_at.asc())
    ).all()
    return [_serialize_message(m) for m in msgs]

@router.post("/send", response_model=SendResponse)
def send_message(req: SendRequest, session: Session = Depends(get_session)):
    conv = session.get(Conversation, req.conversation_id)
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")

    user_msg = Message(conversation_id=conv.id, role="user", content=req.content)
    session.add(user_msg)
    session.commit()
    session.refresh(user_msg)

    history = session.exec(select(Message).where(Message.conversation_id == conv.id).order_by(Message.created_at.asc())).all()
    ai_messages = [{"role": msg.role, "content": msg.content} for msg in history]

    contexto_text, sources = buscar_contexto_com_fontes(
        session, req.content, project_id=conv.project_id
    )
    
    if contexto_text:
        pergunta_original = ai_messages[-1]["content"]
        pacote_hibrido = f"""CONTEXTO DO COFRE PESSOAL DO USUÁRIO (OPCIONAL — USE SE FOR RELEVANTE):
{contexto_text}
---
INSTRUÇÕES:
1. Se o contexto acima realmente ajudar a responder à pergunta, priorize essas informações e cite o título da fonte.
2. Se o contexto acima NÃO tiver relação direta com a pergunta (ou for insuficiente), ignore o contexto e responda normalmente usando seu conhecimento geral de forma clara, didática e completa.

PERGUNTA DO USUÁRIO:
{pergunta_original}"""
        
        ai_messages[-1]["content"] = pacote_hibrido

    provider = OllamaProvider(base_url=OLLAMA_BASE_URL, model=OLLAMA_MODEL)
    ai_content = provider.generate_chat_response(messages=ai_messages, system_prompt=SYSTEM_PROMPT)

    asst_msg = Message(
        conversation_id=conv.id,
        role="assistant",
        content=ai_content,
        sources_json=json.dumps(sources, ensure_ascii=False),
    )
    session.add(asst_msg)
    
    if conv.title == "New Conversation":
        conv.title = req.content[:40] + ("..." if len(req.content) > 40 else "")
    conv.updated_at = datetime.now(timezone.utc)
    session.add(conv)

    session.commit()
    session.refresh(asst_msg)

    return SendResponse(
        user_message=_serialize_message(user_msg),
        assistant_message=_serialize_message(asst_msg),
    )