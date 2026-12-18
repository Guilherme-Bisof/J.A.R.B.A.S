import json
import numpy as np
from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select
from pydantic import BaseModel
from typing import Dict, List

from database import get_session
from models import Category, KnowledgeEmbedding, KnowledgeItem, KnowledgeLink, KnowledgeTagLink
from routers.vault import _sync_category, _sync_tags, _serialize
from core.ollama import process_knowledge_with_ollama, analyze_knowledge_with_ollama
from core.fts import upsert_fts_item
from core.embeddings import index_item_embeddings

router = APIRouter()

class AnalyzeRequest(BaseModel):
    question: str

@router.post("/process/{item_id}")
async def process_item(item_id: str, session: Session = Depends(get_session)):
    """
    Roda o motor de inteligência no item, usando Ollama local para ler o texto, 
    extrair categorias, tags e criar pílulas de conhecimento (fatos) linkadas.
    """
    item = session.get(KnowledgeItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item não encontrado no cofre.")
    
    # Previne processamento vazio
    if not item.content or len(item.content.strip()) < 10:
        raise HTTPException(status_code=400, detail="O texto é muito curto para ser processado.")
    
    # Enviar para a IA local 
    ai_result = await process_knowledge_with_ollama(item.content)
    
    # Atualizar a Categoria do Documento
    new_cat_id = _sync_category(session, ai_result["category"])
    item.category_id = new_cat_id
    
    # Atualizar as Tags do Documento
    new_tags = ai_result["tags"]
    if new_tags:
        tags_str = ", ".join(new_tags)
        _sync_tags(session, item.id, tags_str)
    session.add(item)
    session.commit()
    session.refresh(item)
    
    # Criar pílulas de Fatos
    facts_created = 0
    created_fact_items = []
    # Cria novas notas baseadas nos fatos extraídos
    for fact in ai_result.get("facts", []):
        fact_item = KnowledgeItem(
            title="Fato Extraído",
            content=fact,
            item_type="fact",
            source="JARBAS Intelligence",
            importance=item.importance
        )
        session.add(fact_item)
        session.flush() # obtemos ID
        created_fact_items.append(fact_item)
        
        # Link como child do item original
        link = KnowledgeLink(from_id=item.id, to_id=fact_item.id, link_type="child")
        session.add(link)
        facts_created += 1

    session.commit()
    session.refresh(item)

    # Atualiza indice FTS5 do item e dos novos fatos
    upsert_fts_item(session, item)
    for fi in created_fact_items:
        upsert_fts_item(session, fi)
    
    # Após processar e sincronizar as novas tags, roda o motor de relacionamento para conectar a teia
    _run_global_relationships(session)

    # Retorna o item atualizado com as novas propriedades
    return {
        "message": "Processamento concluído com sucesso",
        "facts_created": facts_created,
        "item": _serialize(session, item)
    }

@router.post("/analyze/{item_id}")
async def analyze_item(item_id: str, req: AnalyzeRequest, session: Session = Depends(get_session)):
    """
    Roda o motor de inteligência no item para responder a uma pergunta específica.
    """
    item = session.get(KnowledgeItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item não encontrado no cofre.")
    
    if not item.content or len(item.content.strip()) < 10:
        raise HTTPException(status_code=400, detail="O texto é muito curto para ser analisado.")
    
    try:
        answer = await analyze_knowledge_with_ollama(item.content, req.question)
        return {"answer": answer}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

def _run_global_relationships(session: Session, reset_related: bool = True) -> int:
    """
    Motor de Relacionamento Inteligente:
    - Limpa links 'related' antigos antes de recalcular (sem tocar em wikilink/reference/child/parent).
    - NUNCA conecta itens apenas por estarem na categoria padrao 'general'.
    - Conecta apenas quando ha:
        (a) alta similaridade semantica real via embeddings (cosine >= 0.72), OU
        (b) >= 2 tags especificas compartilhadas, OU
        (c) mesma categoria especifica (!= 'general') E >= 1 tag compartilhada.
    """
    items = session.exec(select(KnowledgeItem)).all()
    tag_links = session.exec(select(KnowledgeTagLink)).all()

    if reset_related:
        old_related = session.exec(
            select(KnowledgeLink).where(KnowledgeLink.link_type == "related")
        ).all()
        for old in old_related:
            session.delete(old)
        session.commit()

    existing_links = session.exec(select(KnowledgeLink)).all()

    # Identificar id da categoria padrao 'general' (nunca usar como criterio de conexao)
    general_cat = session.exec(select(Category).where(Category.name == "general")).first()
    general_cat_id = general_cat.id if general_cat else None

    # Mapa de item_id -> set de tag_ids
    item_tags = {item.id: set() for item in items}
    for tl in tag_links:
        if tl.knowledge_id in item_tags:
            item_tags[tl.knowledge_id].add(tl.tag_id)

    # Mapa de item_id -> vetor normalizado medio (se houver embeddings)
    emb_rows = session.exec(select(KnowledgeEmbedding)).all()
    raw_vecs: Dict[str, List[np.ndarray]] = {}
    for row in emb_rows:
        try:
            v = np.asarray(json.loads(row.vector_json), dtype=np.float32)
            n = float(np.linalg.norm(v))
            if n > 0.0:
                raw_vecs.setdefault(row.knowledge_id, []).append(v / n)
        except Exception:
            continue

    item_vecs: Dict[str, np.ndarray] = {}
    for iid, vecs in raw_vecs.items():
        mean_v = np.mean(vecs, axis=0)
        n = float(np.linalg.norm(mean_v))
        if n > 0.0:
            item_vecs[iid] = mean_v / n

    # Conjunto de links existentes para busca rapida
    linked_pairs = set()
    for link in existing_links:
        pair = tuple(sorted([link.from_id, link.to_id]))
        linked_pairs.add(pair)

    new_links_count = 0

    for i in range(len(items)):
        for j in range(i + 1, len(items)):
            item_a = items[i]
            item_b = items[j]

            pair = tuple(sorted([item_a.id, item_b.id]))
            if pair in linked_pairs:
                continue

            tags_a = item_tags.get(item_a.id, set())
            tags_b = item_tags.get(item_b.id, set())
            shared_tags = len(tags_a.intersection(tags_b))

            same_specific_category = (
                item_a.category_id is not None
                and item_a.category_id == item_b.category_id
                and item_a.category_id != general_cat_id
            )

            sem_score = 0.0
            vec_a = item_vecs.get(item_a.id)
            vec_b = item_vecs.get(item_b.id)
            if vec_a is not None and vec_b is not None and vec_a.shape == vec_b.shape:
                sem_score = float(np.dot(vec_a, vec_b))

            is_related = (
                sem_score >= 0.72
                or shared_tags >= 2
                or (same_specific_category and shared_tags >= 1)
            )

            if is_related:
                new_link = KnowledgeLink(from_id=item_a.id, to_id=item_b.id, link_type="related")
                session.add(new_link)
                linked_pairs.add(pair)
                new_links_count += 1

    session.commit()
    return new_links_count

@router.post("/relationships/global")
async def global_relationships(session: Session = Depends(get_session)):
    """
    Roda o Relationship Engine em todo o cofre via botão manual.
    """
    new_links_count = _run_global_relationships(session)
    return {"message": "Motor de Relacionamento concluído", "new_connections": new_links_count}


@router.post("/embeddings/reindex")
def reindex_all_embeddings(session: Session = Depends(get_session)):
    """
    Gera ou atualiza vetores de embedding locais (Ollama nomic-embed-text) para todos os itens do Cofre.
    """
    items = session.exec(select(KnowledgeItem)).all()
    indexed_items = 0
    total_vectors = 0
    for item in items:
        count = index_item_embeddings(session, item)
        if count > 0:
            indexed_items += 1
            total_vectors += count
    return {
        "message": "Indexação vetorial concluída",
        "total_items": len(items),
        "indexed_items": indexed_items,
        "total_vectors": total_vectors,
    }

