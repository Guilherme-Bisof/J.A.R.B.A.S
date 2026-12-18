import json
from typing import List, Optional, Tuple
import httpx
import numpy as np
from sqlmodel import Session, select

from config import OLLAMA_BASE_URL, OLLAMA_EMBED_MODEL
from models import DocumentChunk, KnowledgeEmbedding, KnowledgeItem


def generate_embedding(text: str, model: str = OLLAMA_EMBED_MODEL) -> Optional[List[float]]:
    """
    Gera vetor de embedding usando Ollama local (/api/embed).
    Retorna None silenciosamente se o Ollama ou o modelo nao estiver disponivel
    (garantindo operacao offline/testes sem quebrar CRUD).
    """
    cleaned = (text or "").strip()
    if not cleaned:
        return None
    truncated = cleaned[:4000]
    base = OLLAMA_BASE_URL.rstrip("/")

    try:
        timeout = httpx.Timeout(12.0, connect=1.0)
        resp = httpx.post(
            f"{base}/api/embed",
            json={"model": model, "input": truncated, "keep_alive": "30m"},
            timeout=timeout,
        )
        if resp.status_code == 200:
            data = resp.json()
            embs = data.get("embeddings")
            if isinstance(embs, list) and embs and isinstance(embs[0], list):
                return embs[0]
        # Fallback para versoes mais antigas do Ollama (/api/embeddings)
        resp2 = httpx.post(
            f"{base}/api/embeddings",
            json={"model": model, "prompt": truncated},
            timeout=timeout,
        )
        if resp2.status_code == 200:
            vec = resp2.json().get("embedding")
            if isinstance(vec, list) and vec:
                return vec
    except Exception:
        return None

    return None


def delete_item_embeddings(session: Session, knowledge_id: str) -> None:
    rows = session.exec(
        select(KnowledgeEmbedding).where(KnowledgeEmbedding.knowledge_id == knowledge_id)
    ).all()
    for row in rows:
        session.delete(row)
    session.commit()


def index_item_embeddings(
    session: Session,
    item: KnowledgeItem,
    model: str = OLLAMA_EMBED_MODEL,
) -> int:
    """
    Gera e persiste embeddings para um KnowledgeItem.
    Se o item tiver DocumentChunks, indexa cada chunk preservando page_number;
    caso contrario, indexa titulo + conteudo do item.
    """
    delete_item_embeddings(session, item.id)

    chunks = session.exec(
        select(DocumentChunk)
        .where(DocumentChunk.knowledge_id == item.id)
        .order_by(DocumentChunk.chunk_index.asc())
    ).all()

    created = 0
    if chunks:
        for ch in chunks:
            vec = generate_embedding(f"{item.title}\n{ch.content}", model=model)
            if not vec:
                continue
            session.add(
                KnowledgeEmbedding(
                    knowledge_id=item.id,
                    chunk_id=ch.id,
                    page_number=ch.page_number,
                    model=model,
                    vector_json=json.dumps(vec),
                )
            )
            created += 1
    else:
        vec = generate_embedding(f"{item.title}\n{item.content or ''}", model=model)
        if vec:
            session.add(
                KnowledgeEmbedding(
                    knowledge_id=item.id,
                    chunk_id=None,
                    page_number=None,
                    model=model,
                    vector_json=json.dumps(vec),
                )
            )
            created += 1

    if created > 0:
        session.commit()
    return created


def semantic_search(
    session: Session,
    query: str,
    project_id: Optional[str] = None,
    limit: int = 5,
    min_score: float = 0.66,
    model: str = OLLAMA_EMBED_MODEL,
) -> List[Tuple[KnowledgeItem, float, Optional[str], Optional[int]]]:
    """
    Busca semantica local por similaridade de cosseno via NumPy sobre KnowledgeEmbedding.
    Retorna lista ordenada de (KnowledgeItem, cosine_score, chunk_text | None, page_number | None).
    """
    q_vec_list = generate_embedding(query, model=model)
    if not q_vec_list:
        return []

    q_vec = np.asarray(q_vec_list, dtype=np.float32)
    q_norm = float(np.linalg.norm(q_vec))
    if q_norm == 0.0:
        return []
    q_vec = q_vec / q_norm

    emb_rows = session.exec(select(KnowledgeEmbedding)).all()
    if not emb_rows:
        return []

    # Cache de itens para evitar queries repetidas
    items_cache = {
        it.id: it for it in session.exec(select(KnowledgeItem)).all()
    }

    best_by_item: dict = {}
    for row in emb_rows:
        item = items_cache.get(row.knowledge_id)
        if not item:
            continue
        if project_id and item.project_id != project_id:
            continue

        try:
            vec = np.asarray(json.loads(row.vector_json), dtype=np.float32)
        except Exception:
            continue
        if vec.shape != q_vec.shape:
            continue
        norm = float(np.linalg.norm(vec))
        if norm == 0.0:
            continue

        score = float(np.dot(q_vec, vec / norm))
        if score < min_score:
            continue

        prev = best_by_item.get(item.id)
        if prev is None or score > prev[1]:
            chunk_text = None
            if row.chunk_id:
                ch = session.get(DocumentChunk, row.chunk_id)
                if ch:
                    chunk_text = ch.content
            best_by_item[item.id] = (item, score, chunk_text, row.page_number)

    ranked = sorted(best_by_item.values(), key=lambda x: x[1], reverse=True)
    return ranked[:limit]
