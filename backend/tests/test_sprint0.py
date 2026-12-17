import os
import sys
import tempfile
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient
from sqlmodel import SQLModel, Session, create_engine, select

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import database  # noqa: E402
import main  # noqa: E402
from models import KnowledgeLink, Message  # noqa: E402
from routers.chat import buscar_contexto_avancado  # noqa: E402


@pytest.fixture
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_jarbas.db"
    test_engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(test_engine)

    def override_get_session():
        with Session(test_engine) as session:
            yield session

    monkeypatch.setattr(database, "engine", test_engine)
    main.app.dependency_overrides[database.get_session] = override_get_session

    with TestClient(main.app) as c:
        yield c, test_engine

    main.app.dependency_overrides.clear()
    test_engine.dispose()


def test_health_and_official_acronym(client):
    c, _ = client
    res = c.get("/api/health")
    assert res.status_code == 200
    assert res.json()["status"] == "online"

    import config
    assert "Just A Rather Brilliant Autonomous System" in config.SYSTEM_PROMPT


def test_vault_crud_duplicate_tags_updated_at_and_orphan_links(client):
    c, test_engine = client

    # Create with duplicate tags -> must not fail IntegrityError
    r1 = c.post("/api/vault/", json={
        "title": "Nota A",
        "content": "Conteudo sobre fisica quantica",
        "item_type": "note",
        "category": "Physics",
        "tags": "python, Python, quantica, python",
    })
    assert r1.status_code == 200, r1.text
    item_a = r1.json()
    assert sorted(t.strip() for t in item_a["tags"].split(",")) == ["python", "quantica"]

    r2 = c.post("/api/vault/", json={
        "title": "Nota B",
        "content": "Relacionada",
        "item_type": "note",
        "category": "Physics",
    })
    item_b = r2.json()

    # Create link between A and B
    link_res = c.post("/api/vault/links", json={"from_id": item_a["id"], "to_id": item_b["id"], "link_type": "reference"})
    assert link_res.status_code == 200

    # Patch updates updated_at
    old_updated = item_a["updated_at"]
    patch_res = c.patch(f"/api/vault/{item_a['id']}", json={"title": "Nota A Editada"})
    assert patch_res.status_code == 200
    assert patch_res.json()["updated_at"] >= old_updated

    # Deleting item A must also remove KnowledgeLink rows
    del_res = c.delete(f"/api/vault/{item_a['id']}")
    assert del_res.status_code == 200
    with Session(test_engine) as s:
        remaining_links = s.exec(select(KnowledgeLink)).all()
        assert len(remaining_links) == 0


def test_chat_create_body_delete_and_rag_from_content(client):
    c, test_engine = client

    # Create conversation using JSON body (matching frontend client.ts)
    conv_res = c.post("/api/chat/conversations", json={"title": "Pesquisa Fissao"})
    assert conv_res.status_code == 200
    conv = conv_res.json()
    assert conv["title"] == "Pesquisa Fissao"

    # Insert a PDF-like document item whose text is in item.content (not on disk)
    doc_res = c.post("/api/vault/", json={
        "title": "manual_sobrevivencia.pdf",
        "content": "Para purificar agua em emergencia, ferva por pelo menos 3 minutos.",
        "item_type": "document",
        "source": "vault/documents/fake_nonexistent.pdf",
    })
    assert doc_res.status_code == 200

    # RAG must retrieve from item.content without failing on missing/binary PDF
    with Session(test_engine) as s:
        ctx = buscar_contexto_avancado(s, "Como purificar agua em emergencia?")
        assert "ferva por pelo menos 3 minutos" in ctx

    # Delete conversation must work and delete its messages
    del_res = c.delete(f"/api/chat/conversations/{conv['id']}")
    assert del_res.status_code == 200
    with Session(test_engine) as s:
        assert s.exec(select(Message).where(Message.conversation_id == conv["id"])).all() == []


def test_intelligence_process_item_no_sync_tags_bug(client):
    c, _ = client
    item = c.post("/api/vault/", json={
        "title": "Fissao Nuclear",
        "content": "A fissao nuclear divide nucleos pesados como o Uranio-235 liberando grande energia.",
        "item_type": "note",
    }).json()

    fake_ai = {
        "category": "Physics",
        "tags": ["nuclear", "uranium", "nuclear"],
        "facts": ["Uranio-235 sofre fissao liberando energia."],
    }

    with patch("routers.intelligence.process_knowledge_with_ollama", new=AsyncMock(return_value=fake_ai)):
        res = c.post(f"/api/intelligence/process/{item['id']}")
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["facts_created"] == 1
        assert data["item"]["category"] == "physics"


def test_document_upload_size_limit_and_delete(client, tmp_path, monkeypatch):
    c, _ = client
    from routers import documents as docs_router

    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir()
    monkeypatch.setattr(docs_router, "VAULT_DIR", str(upload_dir))
    monkeypatch.setattr(docs_router, "MAX_FILE_SIZE", 64)

    # Oversized upload -> 413 and no orphan file left on disk
    big_res = c.post(
        "/api/documents/upload",
        files={"file": ("grande.txt", b"a" * 128, "text/plain")},
        data={"category": "test", "tags": "big"},
    )
    assert big_res.status_code == 413
    assert list(upload_dir.iterdir()) == []

    # Valid upload -> 200
    ok_res = c.post(
        "/api/documents/upload",
        files={"file": ("pequeno.txt", b"conteudo valido", "text/plain")},
        data={"category": "test", "tags": "ok"},
    )
    assert ok_res.status_code == 200
    doc_id = ok_res.json()["id"]
    assert len(list(upload_dir.iterdir())) == 1

    # Delete removes item
    del_res = c.delete(f"/api/documents/{doc_id}")
    assert del_res.status_code == 200
