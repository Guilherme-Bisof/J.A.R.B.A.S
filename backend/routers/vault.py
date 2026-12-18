import os
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlmodel import Session, select, or_
from pydantic import BaseModel
from typing import List, Optional
from datetime import datetime, timezone

from database import get_session
from models import KnowledgeItem, Tag, KnowledgeTagLink, KnowledgeLink, Category, DocumentChunk
from core.fts import upsert_fts_item, delete_fts_item, search_fts
from core.wikilinks import sync_wikilinks
from core.embeddings import index_item_embeddings, delete_item_embeddings

router = APIRouter()

class VaultItemCreate(BaseModel):
    title: str
    content: str = ""
    item_type: str = "note"
    category: str = "general"
    tags: str = ""
    source: str = "manual"
    importance: int = 5
    project_id: Optional[str] = None

class VaultItemUpdate(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    item_type: Optional[str] = None
    category: Optional[str] = None
    tags: Optional[str] = None
    source: Optional[str] = None
    importance: Optional[int] = None
    project_id: Optional[str] = None

class VaultItemRead(BaseModel):
    id: str
    title: str
    content: str
    item_type: str
    category: str
    source: str
    importance: int
    project_id: Optional[str]
    created_at: datetime
    updated_at: datetime
    tags: str
    snippet: Optional[str] = None

def _sync_tags(session: Session, knowledge_id: str, tags_str: str):
    # 1. Deletar links antigos
    links = session.exec(select(KnowledgeTagLink).where(KnowledgeTagLink.knowledge_id == knowledge_id)).all()
    for link in links:
        session.delete(link)
    session.commit()

    if not tags_str:
        return

    # 2. Criar novos links e novas tags se não existirem (deduplicadas)
    tag_names = list(dict.fromkeys(t.strip().lower() for t in tags_str.split(",") if t.strip()))
    for name in tag_names:
        tag = session.exec(select(Tag).where(Tag.name == name)).first()
        if not tag:
            tag = Tag(name=name)
            session.add(tag)
            session.commit()
            session.refresh(tag)
        
        link = KnowledgeTagLink(knowledge_id=knowledge_id, tag_id=tag.id)
        session.add(link)
    session.commit()

def _get_tags_str(session: Session, knowledge_id: str) -> str:
    tags = session.exec(
        select(Tag).join(KnowledgeTagLink).where(KnowledgeTagLink.knowledge_id == knowledge_id)
    ).all()
    return ", ".join([t.name for t in tags])

def _get_category_str(session: Session, category_id: Optional[str]) -> str:
    if not category_id:
        return "general"
    cat = session.get(Category, category_id)
    return cat.name if cat else "general"

def _sync_category(session: Session, category_name: str) -> str:
    if not category_name:
        category_name = "general"
    
    cat_name_lower = category_name.strip().lower()
    cat = session.exec(select(Category).where(Category.name == cat_name_lower)).first()
    if not cat:
        cat = Category(name=cat_name_lower)
        session.add(cat)
        session.commit()
        session.refresh(cat)
    return cat.id

def _serialize(session: Session, item: KnowledgeItem, snippet: Optional[str] = None) -> VaultItemRead:
    tags_str = _get_tags_str(session, item.id)
    cat_str = _get_category_str(session, item.category_id)
    return VaultItemRead(**item.model_dump(), tags=tags_str, category=cat_str, snippet=snippet)

class GraphNode(BaseModel):
    id: str
    title: str
    item_type: str
    category: str
    importance: int
    degree: int

class GraphEdge(BaseModel):
    id: str
    source: str
    target: str
    link_type: str

class GraphResponse(BaseModel):
    nodes: List[GraphNode]
    edges: List[GraphEdge]

@router.get("/graph", response_model=GraphResponse)
def get_vault_graph(session: Session = Depends(get_session)):
    """Retorna nos (KnowledgeItem) e arestas (KnowledgeLink) para o Graph View."""
    items = session.exec(select(KnowledgeItem)).all()
    links = session.exec(select(KnowledgeLink)).all()

    valid_ids = {item.id for item in items}
    degree_map = {item.id: 0 for item in items}
    edges: List[GraphEdge] = []

    for link in links:
        if link.from_id in valid_ids and link.to_id in valid_ids:
            degree_map[link.from_id] += 1
            degree_map[link.to_id] += 1
            edges.append(GraphEdge(
                id=link.id,
                source=link.from_id,
                target=link.to_id,
                link_type=link.link_type,
            ))

    nodes = [
        GraphNode(
            id=item.id,
            title=item.title,
            item_type=item.item_type,
            category=_get_category_str(session, item.category_id),
            importance=item.importance,
            degree=degree_map.get(item.id, 0),
        )
        for item in items
    ]
    return GraphResponse(nodes=nodes, edges=edges)

@router.get("/search", response_model=List[VaultItemRead])
def search_vault_items(
    q: str = "",
    item_type: Optional[str] = None,
    category: Optional[str] = None,
    tag: Optional[str] = None,
    project_id: Optional[str] = None,
    limit: int = Query(default=50, ge=1, le=200),
    session: Session = Depends(get_session),
):
    """Busca global offline via SQLite FTS5 (BM25 + snippet) combinada com filtros."""
    matches = search_fts(
        session=session,
        query=q,
        item_type=item_type,
        category=category,
        tag=tag,
        project_id=project_id,
        limit=limit,
    )
    return [_serialize(session, item, snippet=snip) for item, snip in matches]

@router.get("/", response_model=List[VaultItemRead])
def get_vault_items(
    item_type: Optional[str] = None,
    category: Optional[str] = None,
    tag: Optional[str] = None,
    project_id: Optional[str] = None,
    session: Session = Depends(get_session)
):
    matches = search_fts(
        session=session,
        query="",
        item_type=item_type,
        category=category,
        tag=tag,
        project_id=project_id,
        limit=500,
    )
    return [_serialize(session, item) for item, _ in matches]

@router.get("/{item_id}", response_model=VaultItemRead)
def get_vault_item(item_id: str, session: Session = Depends(get_session)):
    item = session.get(KnowledgeItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item não encontrado no cofre.")
    return _serialize(session, item)

@router.post("/", response_model=VaultItemRead)
def create_vault_item(item_data: VaultItemCreate, session: Session = Depends(get_session)):
    # Encontrar ou criar a categoria
    cat_id = _sync_category(session, item_data.category)
    
    # Criar item sem os campos extras
    item_dict = item_data.model_dump(exclude={"tags", "category"})
    item = KnowledgeItem(**item_dict, category_id=cat_id)
    
    session.add(item)
    session.commit()
    session.refresh(item)
    
    _sync_tags(session, item.id, item_data.tags)
    sync_wikilinks(session, item)
    upsert_fts_item(session, item)
    index_item_embeddings(session, item)
    return _serialize(session, item)

@router.patch("/{item_id}", response_model=VaultItemRead)
def update_vault_item(item_id: str, item_data: VaultItemUpdate, session: Session = Depends(get_session)):
    item = session.get(KnowledgeItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item não encontrado no cofre.")
    
    # Se mandou nova categoria
    if item_data.category is not None:
        cat_id = _sync_category(session, item_data.category)
        item.category_id = cat_id
        
    update_data = item_data.model_dump(exclude_unset=True, exclude={"tags", "category"})
    for key, val in update_data.items():
        setattr(item, key, val)
    item.updated_at = datetime.now(timezone.utc)
        
    session.add(item)
    session.commit()
    session.refresh(item)
    
    if item_data.tags is not None:
        _sync_tags(session, item.id, item_data.tags)

    sync_wikilinks(session, item)
    upsert_fts_item(session, item)
    index_item_embeddings(session, item)
    return _serialize(session, item)

@router.delete("/{item_id}")
def delete_vault_item(item_id: str, session: Session = Depends(get_session)):
    item = session.get(KnowledgeItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item não encontrado no cofre.")
    
    # Remover arquivo físico se for documento armazenado no cofre
    if item.item_type == "document" and item.source and item.source.startswith("vault/"):
        full_path = os.path.join(os.path.dirname(os.path.dirname(__file__)), item.source)
        if os.path.exists(full_path):
            os.remove(full_path)

    # Deletar embeddings e chunks se existirem
    delete_item_embeddings(session, item_id)
    doc_chunks = session.exec(select(DocumentChunk).where(DocumentChunk.knowledge_id == item_id)).all()
    for ch in doc_chunks:
        session.delete(ch)

    # Deletar links de tags
    tag_links = session.exec(select(KnowledgeTagLink).where(KnowledgeTagLink.knowledge_id == item_id)).all()
    for link in tag_links:
        session.delete(link)

    # Deletar links bidirecionais
    knowledge_links = session.exec(
        select(KnowledgeLink).where(or_(KnowledgeLink.from_id == item_id, KnowledgeLink.to_id == item_id))
    ).all()
    for link in knowledge_links:
        session.delete(link)

    session.delete(item)
    session.commit()
    delete_fts_item(session, item_id)
    return {"message": "Item removido do cofre com sucesso."}
