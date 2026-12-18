import os
import shutil
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from sqlmodel import Session, select, or_
from typing import Optional
from datetime import datetime, timezone

from database import get_session
from models import KnowledgeItem, Tag, KnowledgeTagLink, KnowledgeLink, Category, DocumentChunk
from routers.vault import _sync_tags, _sync_category, _serialize
from core.fts import upsert_fts_item, delete_fts_item
from core.wikilinks import sync_wikilinks
from core.extractors import extract_document_pages, pages_to_full_text, chunk_pages
from core.embeddings import index_item_embeddings, delete_item_embeddings

router = APIRouter()

VAULT_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "vault", "documents")
os.makedirs(VAULT_DIR, exist_ok=True)

ALLOWED_EXTENSIONS = {
    ".pdf", ".docx", ".xlsx", ".txt", ".md", ".csv", ".json", ".py", ".js", ".ts", ".html", ".css"
}
MAX_FILE_SIZE = 20 * 1024 * 1024  # 20MB

@router.post("/upload")
def upload_document(
    file: UploadFile = File(...),
    category: str = Form("general"),
    tags: str = Form(""),
    session: Session = Depends(get_session)
):
    """Faz upload de um documento, extrai o texto e salva no Cofre como KnowledgeItem."""
    if not file.filename:
        raise HTTPException(status_code=400, detail="Nome de arquivo inválido.")
    
    # Validar extensão
    _, ext = os.path.splitext(file.filename.lower())
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400, 
            detail=f"Extensão '{ext}' não suportada. Use: {', '.join(ALLOWED_EXTENSIONS)}"
        )
    
    # Salvar arquivo no disco respeitando MAX_FILE_SIZE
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
    
    # Extrair texto pagina por pagina e gerar chunks (Sprint 3)
    pages = extract_document_pages(filepath, ext)
    extracted_text = pages_to_full_text(pages)
    chunks_data = chunk_pages(pages)
    
    # Encontrar ou criar a categoria
    cat_id = _sync_category(session, category)
    
    # Criar o KnowledgeItem do tipo "document"
    item = KnowledgeItem(
        title=file.filename,
        content=extracted_text,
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
    
    # Sincronizar tags, wikilinks, indice FTS5 e embeddings locais
    if tags:
        _sync_tags(session, item.id, tags)
    sync_wikilinks(session, item)
    upsert_fts_item(session, item)
    index_item_embeddings(session, item)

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

@router.get("/{item_id}/chunks")
def get_document_chunks(item_id: str, session: Session = Depends(get_session)):
    """Retorna os chunks e metadados de pagina de um documento."""
    item = session.get(KnowledgeItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Documento não encontrado.")

    chunks = session.exec(
        select(DocumentChunk)
        .where(DocumentChunk.knowledge_id == item_id)
        .order_by(DocumentChunk.chunk_index.asc())
    ).all()

    pages = {c.page_number for c in chunks if c.page_number is not None}
    _, ext = os.path.splitext((item.title or "").lower())

    return {
        "item_id": item.id,
        "title": item.title,
        "extension": ext or "unknown",
        "source": item.source,
        "total_pages": len(pages) if pages else (1 if chunks else 0),
        "total_chunks": len(chunks),
        "chunks": [
            {
                "id": c.id,
                "chunk_index": c.chunk_index,
                "page_number": c.page_number,
                "content": c.content,
                "char_count": c.char_count,
            }
            for c in chunks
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
    
    # Deletar arquivo físico (se existir)
    if item.source and item.source.startswith("vault/"):
        full_path = os.path.join(os.path.dirname(os.path.dirname(__file__)), item.source)
        if os.path.exists(full_path):
            os.remove(full_path)
    
    # Deletar embeddings e chunks do documento
    delete_item_embeddings(session, item_id)
    chunks = session.exec(select(DocumentChunk).where(DocumentChunk.knowledge_id == item_id)).all()
    for ch in chunks:
        session.delete(ch)

    # Deletar links de tags
    links = session.exec(select(KnowledgeTagLink).where(KnowledgeTagLink.knowledge_id == item_id)).all()
    for link in links:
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
    return {"message": "Documento removido do cofre com sucesso."}
