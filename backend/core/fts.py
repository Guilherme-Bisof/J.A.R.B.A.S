import re
from typing import List, Optional, Tuple
from sqlalchemy import text
from sqlmodel import Session, select

from models import KnowledgeItem, Tag, KnowledgeTagLink, Category, DocumentChunk


def _get_item_tags_str(session: Session, item_id: str) -> str:
    tags = session.exec(
        select(Tag).join(KnowledgeTagLink).where(KnowledgeTagLink.knowledge_id == item_id)
    ).all()
    return ", ".join(t.name for t in tags)


def _get_fts_indexable_content(session: Session, item: KnowledgeItem) -> str:
    """
    Para documentos com chunks, indexa o texto completo de todos os chunks no FTS5
    mantendo KnowledgeItem.content leve na interface.
    """
    if item.item_type == "document":
        chunks = session.exec(
            select(DocumentChunk)
            .where(DocumentChunk.knowledge_id == item.id)
            .order_by(DocumentChunk.chunk_index.asc())
        ).all()
        if chunks:
            chunks_text = "\n".join(c.content for c in chunks if c.content)
            return f"{item.content or ''}\n{chunks_text}".strip()
    return item.content or ""


def init_fts(engine) -> None:
    """
    Cria a tabela virtual SQLite FTS5 (unicode61 sem acentos) se nao existir
    e sincroniza itens que ainda nao estejam indexados.
    """
    with engine.begin() as conn:
        conn.execute(text("""
            CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
                item_id UNINDEXED,
                title,
                content,
                tags,
                tokenize='unicode61 remove_diacritics 2'
            );
        """))

    with Session(engine) as session:
        existing_ids = {
            row[0]
            for row in session.exec(text("SELECT item_id FROM knowledge_fts")).all()
        }
        all_items = session.exec(select(KnowledgeItem)).all()
        changed = False
        for item in all_items:
            if item.id not in existing_ids:
                tags_str = _get_item_tags_str(session, item.id)
                session.exec(
                    text(
                        "INSERT INTO knowledge_fts (item_id, title, content, tags) "
                        "VALUES (:item_id, :title, :content, :tags)"
                    ),
                    params={
                        "item_id": item.id,
                        "title": item.title or "",
                        "content": _get_fts_indexable_content(session, item),
                        "tags": tags_str,
                    },
                )
                changed = True
        if changed:
            session.commit()


def upsert_fts_item(session: Session, item: KnowledgeItem, tags_str: Optional[str] = None) -> None:
    """Atualiza ou insere um KnowledgeItem no indice FTS5."""
    if tags_str is None:
        tags_str = _get_item_tags_str(session, item.id)

    session.exec(
        text("DELETE FROM knowledge_fts WHERE item_id = :item_id"),
        params={"item_id": item.id},
    )
    session.exec(
        text(
            "INSERT INTO knowledge_fts (item_id, title, content, tags) "
            "VALUES (:item_id, :title, :content, :tags)"
        ),
        params={
            "item_id": item.id,
            "title": item.title or "",
            "content": _get_fts_indexable_content(session, item),
            "tags": tags_str or "",
        },
    )
    session.commit()


def delete_fts_item(session: Session, item_id: str) -> None:
    """Remove um item do indice FTS5."""
    session.exec(
        text("DELETE FROM knowledge_fts WHERE item_id = :item_id"),
        params={"item_id": item_id},
    )
    session.commit()


STOPWORDS_PT_EN = {
    "como", "para", "qual", "quais", "quem", "onde", "quando", "porque", "por",
    "uma", "uns", "umas", "com", "sem", "sobre", "entre", "isso", "isto", "esse",
    "essa", "este", "esta", "eles", "elas", "voce", "voces", "mais", "menos",
    "muito", "muita", "pelo", "pela", "pelos", "pelas", "pode", "posso", "fazer",
    "faz", "calcula", "calcular", "explica", "explique", "diga", "fale", "quero",
    "saber", "tambem", "aqui", "hoje", "agora", "seus", "suas", "nosso", "nossa",
    "the", "and", "for", "with", "that", "this", "from", "what", "how", "why",
}


def _build_fts_query(raw_query: str, filter_stopwords: bool = False) -> str:
    """Converte a query do usuario em tokens FTS5 seguros com busca por prefixo."""
    tokens = re.findall(r"[\wÀ-ÿ]+", raw_query.strip(), flags=re.UNICODE)
    if filter_stopwords:
        tokens = [t for t in tokens if len(t) > 2 and t.lower() not in STOPWORDS_PT_EN]
    if not tokens:
        return ""
    # Aspas evitam erro de sintaxe com palavras reservadas (AND, OR, NOT) e * habilita prefix match
    return " ".join(f'"{t}"*' for t in tokens)


def search_fts(
    session: Session,
    query: str = "",
    item_type: Optional[str] = None,
    category: Optional[str] = None,
    tag: Optional[str] = None,
    project_id: Optional[str] = None,
    limit: int = 50,
    filter_stopwords: bool = False,
) -> List[Tuple[KnowledgeItem, Optional[str]]]:
    """
    Executa busca offline combinando FTS5 (BM25 + snippet) com filtros SQL.
    Retorna lista de tuplas (KnowledgeItem, snippet_html | None).
    """
    fts_query = _build_fts_query(query, filter_stopwords=filter_stopwords)

    # Resolver filtros auxiliares
    cat_id: Optional[str] = None
    if category and category.strip().lower() not in ("all", ""):
        cat = session.exec(
            select(Category).where(Category.name == category.strip().lower())
        ).first()
        if not cat:
            return []
        cat_id = cat.id

    tag_item_ids: Optional[set] = None
    if tag and tag.strip().lower() not in ("all", ""):
        tag_obj = session.exec(
            select(Tag).where(Tag.name == tag.strip().lower())
        ).first()
        if not tag_obj:
            return []
        tag_links = session.exec(
            select(KnowledgeTagLink).where(KnowledgeTagLink.tag_id == tag_obj.id)
        ).all()
        tag_item_ids = {tl.knowledge_id for tl in tag_links}
        if not tag_item_ids:
            return []

    if fts_query:
        rows = session.exec(
            text("""
                SELECT
                    item_id,
                    snippet(knowledge_fts, 2, '<mark>', '</mark>', '...', 24) AS snip,
                    bm25(knowledge_fts, 0.0, 10.0, 1.0, 3.0) AS score
                FROM knowledge_fts
                WHERE knowledge_fts MATCH :q
                ORDER BY score ASC
                LIMIT :lim
            """),
            params={"q": fts_query, "lim": limit * 3},
        ).all()

        results: List[Tuple[KnowledgeItem, Optional[str]]] = []
        for item_id, snip, _score in rows:
            item = session.get(KnowledgeItem, item_id)
            if not item:
                continue
            if item_type and item_type != "all" and item.item_type != item_type:
                continue
            if cat_id and item.category_id != cat_id:
                continue
            if project_id and item.project_id != project_id:
                continue
            if tag_item_ids is not None and item.id not in tag_item_ids:
                continue
            results.append((item, snip))
            if len(results) >= limit:
                break
        return results

    # Sem query textual: aplicar apenas filtros ordenados por updated_at DESC
    stmt = select(KnowledgeItem)
    if item_type and item_type != "all":
        stmt = stmt.where(KnowledgeItem.item_type == item_type)
    if cat_id:
        stmt = stmt.where(KnowledgeItem.category_id == cat_id)
    if project_id:
        stmt = stmt.where(KnowledgeItem.project_id == project_id)

    items = session.exec(stmt.order_by(KnowledgeItem.updated_at.desc())).all()
    if tag_item_ids is not None:
        items = [i for i in items if i.id in tag_item_ids]

    return [(item, None) for item in items[:limit]]
