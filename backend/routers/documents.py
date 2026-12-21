import mimetypes
import os
import threading
from datetime import datetime, timezone
from typing import Dict, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from sqlmodel import Session, or_, select

import database
from database import get_session
from models import (
    Category,
    DocumentChunk,
    KnowledgeItem,
    KnowledgeLink,
    KnowledgeTagLink,
    Tag,
)
from routers.vault import _serialize, _sync_category, _sync_tags
from core.embeddings import delete_item_embeddings, index_item_embeddings
from core.extractors import chunk_pages, extract_document_pages, pages_to_full_text
from core.fts import delete_fts_item, upsert_fts_item
from core.wikilinks import sync_wikilinks

router = APIRouter()

VAULT_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "vault", "documents")
os.makedirs(VAULT_DIR, exist_ok=True)

ALLOWED_EXTENSIONS = {
    ".pdf", ".docx", ".xlsx", ".txt", ".md", ".csv", ".json", ".py", ".js", ".ts", ".html", ".css"
}
MAX_FILE_SIZE = 20 * 1024 * 1024  # 20MB
PREVIEW_CHAR_LIMIT = 600

# Estado em memoria da indexacao de embeddings em segundo plano
_indexing_status: Dict[str, str] = {}


def _format_size(num_bytes: int) -> str:
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.1f} MB"
    if num_bytes >= 1024:
        return f"{num_bytes / 1024:.1f} KB"
    return f"{num_bytes} B"


def _build_document_summary_card(
    ext: str,
    total_pages: int,
    total_chunks: int,
    size_bytes: int,
    extracted_text: str,
) -> str:
    """
    Cria uma ficha leve para KnowledgeItem.content em vez de duplicar o PDF inteiro.
    O texto completo fica apenas em DocumentChunk e no indice FTS5/vetorial.
    """
    clean_preview = (extracted_text or "").strip()
    if len(clean_preview) > PREVIEW_CHAR_LIMIT:
        clean_preview = clean_preview[:PREVIEW_CHAR_LIMIT].rstrip() + "..."

    header = (
        f"**Documento {ext.upper()}** · {total_pages} página(s) · "
        f"{total_chunks} trecho(s) indexado(s) · {_format_size(size_bytes)}"
    )
    if clean_preview:
        return f"{header}\n\n> Prévia inicial:\n{clean_preview}"
    return header


def _resolve_document_path(source: str) -> Optional[str]:
    if not source:
        return None
    if os.path.isabs(source):
        return source if os.path.exists(source) else None
    backend_root = os.path.dirname(os.path.dirname(__file__))
    candidate = os.path.join(backend_root, source)
    if os.path.exists(candidate):
        return candidate
    basename_candidate = os.path.join(VAULT_DIR, os.path.basename(source))
    if os.path.exists(basename_candidate):
        return basename_candidate
    return None


def _bg_index_embeddings(item_id: str) -> None:
    """Indexa embeddings de todos os chunks em segundo plano sem travar o upload."""
    _indexing_status[item_id] = "indexing"
    try:
        with Session(database.engine) as bg_session:
            item = bg_session.get(KnowledgeItem, item_id)
            if item:
                index_item_embeddings(bg_session, item)
        _indexing_status[item_id] = "ready"
    except Exception:
        _indexing_status[item_id] = "ready"


@router.post("/upload")
def upload_document(
    file: UploadFile = File(...),
    category: str = Form("general"),
    tags: str = Form(""),
    session: Session = Depends(get_session),
):
    """
    Faz upload de documento:
    - Salva o arquivo original em disco
    - Armazena ficha leve em KnowledgeItem.content (sem despejar o PDF inteiro)
    - Salva texto completo fatiado por pagina em DocumentChunk + FTS5
    - Dispara indexacao vetorial (embeddings) em segundo plano sem travar a UI
    """
    if not file.filename:
        raise HTTPException(status_code=400, detail="Nome de arquivo inválido.")

    _, ext = os.path.splitext(file.filename.lower())
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Extensão '{ext}' não suportada. Use: {', '.join(ALLOWED_EXTENSIONS)}",
        )

    safe_name = f"{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}_{file.filename}"
    filepath = os.path.join(VAULT_DIR, safe_name)

    bytes_written = 0
    try:
        with open(filepath, "wb") as buffer:
            while True:
                chunk = file.file.read(1024 * 1024)
                if not chunk:
                    break
                bytes_written += len(chunk)
                if bytes_written > MAX_FILE_SIZE:
                    raise HTTPException(
                        status_code=413,
                        detail=f"Arquivo excede o limite máximo de {MAX_FILE_SIZE // (1024 * 1024)}MB.",
                    )
                buffer.write(chunk)
    except HTTPException:
        if os.path.exists(filepath):
            os.remove(filepath)
        raise

    # Extrair texto pagina por pagina e gerar chunks
    pages = extract_document_pages(filepath, ext)
    extracted_text = pages_to_full_text(pages)
    chunks_data = chunk_pages(pages)
    unique_pages = {ch["page_number"] for ch in chunks_data if ch.get("page_number") is not None}
    total_pages = len(unique_pages) if unique_pages else (1 if chunks_data else 0)

    cat_id = _sync_category(session, category)

    lightweight_content = _build_document_summary_card(
        ext=ext,
        total_pages=total_pages,
        total_chunks=len(chunks_data),
        size_bytes=bytes_written,
        extracted_text=extracted_text,
    )

    item = KnowledgeItem(
        title=file.filename,
        content=lightweight_content,
        item_type="document",
        category_id=cat_id,
        source=f"vault/documents/{safe_name}",
        importance=5,
    )
    session.add(item)
    session.commit()
    session.refresh(item)

    # Persistir DocumentChunks com numero de pagina
    for ch in chunks_data:
        session.add(
            DocumentChunk(
                knowledge_id=item.id,
                chunk_index=ch["chunk_index"],
                page_number=ch["page_number"],
                content=ch["content"],
                char_count=ch["char_count"],
            )
        )
    session.commit()

    if tags:
        _sync_tags(session, item.id, tags)
    sync_wikilinks(session, item)
    # FTS5 indexa todos os chunks do documento (busca offline ate a ultima pagina)
    upsert_fts_item(session, item)

    # Embeddings rodam em background para nao travar upload de PDFs grandes
    _indexing_status[item.id] = "indexing"
    threading.Thread(target=_bg_index_embeddings, args=(item.id,), daemon=True).start()

    return _serialize(session, item)


@router.get("/list")
def list_documents(session: Session = Depends(get_session)):
    """Lista todos os documentos do cofre."""
    items = session.exec(
        select(KnowledgeItem)
        .where(KnowledgeItem.item_type == "document")
        .order_by(KnowledgeItem.updated_at.desc())
    ).all()
    return [_serialize(session, item) for item in items]


@router.get("/{item_id}/file")
def get_document_file(item_id: str, session: Session = Depends(get_session)):
    """Serve o arquivo original do documento para visualizacao embutida (PDF/TXT/etc.)."""
    item = session.get(KnowledgeItem, item_id)
    if not item or item.item_type != "document":
        raise HTTPException(status_code=404, detail="Documento não encontrado.")

    full_path = _resolve_document_path(item.source)
    if not full_path:
        raise HTTPException(status_code=404, detail="Arquivo físico não encontrado no disco.")

    media_type, _ = mimetypes.guess_type(item.title or full_path)
    return FileResponse(
        path=full_path,
        media_type=media_type or "application/octet-stream",
        filename=item.title,
        content_disposition_type="inline",
    )


@router.get("/{item_id}/chunks")
def get_document_chunks(
    item_id: str,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=200),
    q: str = Query(default=""),
    session: Session = Depends(get_session),
):
    """Retorna os chunks paginados (com filtro opcional por texto ou numero da pagina)."""
    item = session.get(KnowledgeItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Documento não encontrado.")

    all_chunks = session.exec(
        select(DocumentChunk)
        .where(DocumentChunk.knowledge_id == item_id)
        .order_by(DocumentChunk.chunk_index.asc())
    ).all()

    pages = {c.page_number for c in all_chunks if c.page_number is not None}
    _, ext = os.path.splitext((item.title or "").lower())

    query_clean = (q or "").strip().lower()
    if query_clean:
        if query_clean.isdigit():
            page_target = int(query_clean)
            filtered = [c for c in all_chunks if c.page_number == page_target]
        else:
            filtered = [c for c in all_chunks if query_clean in (c.content or "").lower()]
    else:
        filtered = all_chunks

    page_slice = filtered[offset : offset + limit]
    full_path = _resolve_document_path(item.source)

    return {
        "item_id": item.id,
        "title": item.title,
        "extension": ext or "unknown",
        "source": item.source,
        "file_exists": bool(full_path),
        "indexing_status": _indexing_status.get(item.id, "ready"),
        "total_pages": len(pages) if pages else (1 if all_chunks else 0),
        "total_chunks": len(all_chunks),
        "filtered_chunks": len(filtered),
        "offset": offset,
        "limit": limit,
        "has_more": (offset + limit) < len(filtered),
        "chunks": [
            {
                "id": c.id,
                "chunk_index": c.chunk_index,
                "page_number": c.page_number,
                "content": c.content,
                "char_count": c.char_count,
            }
            for c in page_slice
        ],
    }


@router.delete("/{item_id}")
def delete_document(item_id: str, session: Session = Depends(get_session)):
    """Deleta um documento e seu arquivo físico do cofre."""
    item = session.get(KnowledgeItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Documento não encontrado.")
    if item.item_type != "document":
        raise HTTPException(status_code=400, detail="Este item não é um documento.")

    full_path = _resolve_document_path(item.source)
    if full_path and os.path.exists(full_path):
        os.remove(full_path)

    _indexing_status.pop(item_id, None)
    delete_item_embeddings(session, item_id)
    chunks = session.exec(select(DocumentChunk).where(DocumentChunk.knowledge_id == item_id)).all()
    for ch in chunks:
        session.delete(ch)

    links = session.exec(select(KnowledgeTagLink).where(KnowledgeTagLink.knowledge_id == item_id)).all()
    for link in links:
        session.delete(link)

    knowledge_links = session.exec(
        select(KnowledgeLink).where(or_(KnowledgeLink.from_id == item_id, KnowledgeLink.to_id == item_id))
    ).all()
    for link in knowledge_links:
        session.delete(link)

    session.delete(item)
    session.commit()
    delete_fts_item(session, item_id)
    return {"message": "Documento removido do cofre com sucesso."}
