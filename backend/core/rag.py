import os
import re
from typing import Dict, List, Optional, Tuple
from sqlmodel import Session, select, or_

from core.embeddings import semantic_search
from core.fts import STOPWORDS_PT_EN, search_fts
from core.processor import extrair_texto
from models import DocumentChunk, KnowledgeItem, KnowledgeLink


def _best_matching_chunk(
    session: Session,
    item_id: str,
    pergunta: str,
) -> Tuple[Optional[str], Optional[int]]:
    """
    Para documentos recuperados via FTS5/lexical, localiza o chunk mais relevante
    com seu numero de pagina exato (em vez de usar apenas a ficha resumida).
    """
    chunks = session.exec(
        select(DocumentChunk)
        .where(DocumentChunk.knowledge_id == item_id)
        .order_by(DocumentChunk.chunk_index.asc())
    ).all()
    if not chunks:
        return None, None

    tokens = [
        t.lower()
        for t in re.findall(r"[\wÀ-ÿ]+", pergunta or "", flags=re.UNICODE)
        if len(t) > 2 and t.lower() not in STOPWORDS_PT_EN
    ]
    if not tokens:
        return chunks[0].content, chunks[0].page_number

    best_chunk = chunks[0]
    best_hits = -1
    for ch in chunks:
        low = (ch.content or "").lower()
        hits = sum(low.count(tok) for tok in tokens)
        if hits > best_hits:
            best_hits = hits
            best_chunk = ch

    return best_chunk.content, best_chunk.page_number


def _get_item_text(item: KnowledgeItem, backend_root: str) -> str:
    if item.item_type == "document":
        texto_doc = item.content or ""
        if not texto_doc and item.source and not item.source.lower().endswith(".pdf"):
            full_path = (
                item.source
                if os.path.isabs(item.source)
                else os.path.join(backend_root, item.source)
            )
            if os.path.exists(full_path):
                texto_doc = extrair_texto(full_path)
        return texto_doc
    return item.content or ""


def hybrid_retrieve(
    session: Session,
    pergunta: str,
    project_id: Optional[str] = None,
    top_k: int = 3,
) -> Tuple[str, List[dict]]:
    """
    RAG 2.0 Hibrido (Sprint 4):
    1. Busca lexical via SQLite FTS5 (BM25 + sem acentos + sem stopwords)
    2. Busca semantica via Embeddings locais (cosine similarity + page_number)
    3. Fusao por Reciprocal Rank Fusion (RRF)
    4. Expansao de 1 salto no Grafo de Conhecimento (KnowledgeLink)
    """
    backend_root = os.path.dirname(os.path.dirname(__file__))

    # 1. Busca Lexical (FTS5)
    fts_matches = search_fts(
        session,
        query=pergunta,
        project_id=project_id,
        limit=top_k * 2,
        filter_stopwords=True,
    )
    fts_items = [item for item, _snip in fts_matches]

    # 2. Busca Semantica (Embeddings locais com corte relativo ao melhor score)
    raw_sem = semantic_search(
        session,
        query=pergunta,
        project_id=project_id,
        limit=top_k * 2,
    )
    if raw_sem:
        best_cos = raw_sem[0][1]
        sem_matches = [m for m in raw_sem if m[1] >= max(0.66, best_cos - 0.08)]
    else:
        sem_matches = []

    # 3. Fusao RRF (k=60)
    rrf_scores: Dict[str, float] = {}
    items_by_id: Dict[str, KnowledgeItem] = {}
    via_by_id: Dict[str, str] = {}
    chunk_by_id: Dict[str, Tuple[Optional[str], Optional[int]]] = {}

    for rank, item in enumerate(fts_items, start=1):
        rrf_scores[item.id] = rrf_scores.get(item.id, 0.0) + 1.0 / (60.0 + rank)
        items_by_id[item.id] = item
        via_by_id[item.id] = "direct"

    for rank, (item, _cos, chunk_text, page_num) in enumerate(sem_matches, start=1):
        rrf_scores[item.id] = rrf_scores.get(item.id, 0.0) + 1.0 / (60.0 + rank)
        items_by_id[item.id] = item
        if item.id in via_by_id:
            via_by_id[item.id] = "hybrid"
        else:
            via_by_id[item.id] = "semantic"
        chunk_by_id[item.id] = (chunk_text, page_num)

    # Fallback por palavras-chave relevantes caso FTS5 e Semantica retornem vazio
    if not rrf_scores:
        pergunta_limpa = re.sub(r"[^\w\s]", "", pergunta)
        palavras_chave = [
            p.lower()
            for p in pergunta_limpa.split()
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
                rrf_scores[item.id] = 0.01
                items_by_id[item.id] = item
                via_by_id[item.id] = "direct"
                if len(rrf_scores) >= top_k:
                    break

    if not rrf_scores:
        return "", []

    # Ordenar top_k itens primarios por RRF
    sorted_ids = sorted(rrf_scores.keys(), key=lambda iid: rrf_scores[iid], reverse=True)[:top_k]
    primary_items = [items_by_id[iid] for iid in sorted_ids]
    primary_ids = set(sorted_ids)
    primary_titles = {item.id: item.title for item in primary_items}

    # 4. Expansao de 1 salto no Grafo de Conhecimento (max 2 vizinhos, respeitando projeto)
    max_neighbors = 2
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
                if len(neighbor_entries) >= max_neighbors:
                    break
        if len(neighbor_entries) >= max_neighbors:
            break

    # 5. Montagem do contexto + fontes estruturadas
    sources: List[dict] = []
    partes = ["=== FONTES PRINCIPAIS (COFRE - BUSCA HÍBRIDA) ==="]
    for item in primary_items:
        chunk_text, page_num = chunk_by_id.get(item.id, (None, None))
        if not chunk_text and item.item_type == "document":
            chunk_text, page_num = _best_matching_chunk(session, item.id, pergunta)
        texto = (chunk_text or _get_item_text(item, backend_root))[:1800]
        page_label = f" | Página {page_num}" if page_num else ""
        partes.append(f"[{item.item_type.upper()}: {item.title}{page_label}]\n{texto}\n")
        sources.append({
            "id": item.id,
            "title": item.title,
            "item_type": item.item_type,
            "via": via_by_id.get(item.id, "direct"),
            "page_number": page_num,
        })

    if neighbor_entries:
        partes.append("=== CONTEXTO RELACIONADO (GRAFO DE CONHECIMENTO) ===")
        for neighbor, via_title, link_type in neighbor_entries:
            texto = _get_item_text(neighbor, backend_root)[:800]
            partes.append(
                f"[{neighbor.item_type.upper()}: {neighbor.title}] (Conectado a '{via_title}' via {link_type})\n{texto}\n"
            )
            sources.append({
                "id": neighbor.id,
                "title": neighbor.title,
                "item_type": neighbor.item_type,
                "via": "graph",
                "link_type": link_type,
                "page_number": None,
            })

    return "\n".join(partes), sources
