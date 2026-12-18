import io
import os
import sys

import pytest
from docx import Document as DocxDocument
from fastapi.testclient import TestClient
from openpyxl import Workbook
from sqlmodel import SQLModel, Session, create_engine, select

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import database  # noqa: E402
import main  # noqa: E402
from core.fts import init_fts  # noqa: E402
from models import DocumentChunk  # noqa: E402


@pytest.fixture
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_sprint3.db"
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir()

    test_engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(test_engine)
    init_fts(test_engine)

    def override_get_session():
        with Session(test_engine) as session:
            yield session

    from routers import documents as docs_router

    monkeypatch.setattr(database, "engine", test_engine)
    monkeypatch.setattr(docs_router, "VAULT_DIR", str(upload_dir))
    main.app.dependency_overrides[database.get_session] = override_get_session

    with TestClient(main.app) as c:
        yield c, test_engine

    main.app.dependency_overrides.clear()
    test_engine.dispose()


def test_docx_xlsx_and_large_txt_chunking(client):
    c, test_engine = client

    # 1. Upload .docx real
    doc = DocxDocument()
    doc.add_paragraph("Manual de Sobrevivencia Offline")
    doc.add_paragraph("Filtre a agua com pano limpo e ferva por 3 minutos.")
    docx_buf = io.BytesIO()
    doc.save(docx_buf)
    docx_buf.seek(0)

    r_docx = c.post(
        "/api/documents/upload",
        files={"file": ("manual.docx", docx_buf.read(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        data={"category": "survival", "tags": "agua, manual"},
    )
    assert r_docx.status_code == 200, r_docx.text
    docx_item = r_docx.json()
    assert "ferva por 3 minutos" in docx_item["content"]

    chunks_res = c.get(f"/api/documents/{docx_item['id']}/chunks")
    assert chunks_res.status_code == 200
    cdata = chunks_res.json()
    assert cdata["extension"] == ".docx"
    assert cdata["total_chunks"] == 1
    assert cdata["chunks"][0]["page_number"] == 1

    # 2. Upload .xlsx real com 2 abas
    wb = Workbook()
    ws1 = wb.active
    ws1.title = "Componentes"
    ws1.append(["Item", "Modelo"])
    ws1.append(["GPU", "RTX 5060 8GB"])
    ws2 = wb.create_sheet("Upgrades")
    ws2.append(["Meta", "32GB RAM"])
    xlsx_buf = io.BytesIO()
    wb.save(xlsx_buf)
    xlsx_buf.seek(0)

    r_xlsx = c.post(
        "/api/documents/upload",
        files={"file": ("hardware.xlsx", xlsx_buf.read(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        data={"category": "hardware", "tags": "pc, gpu"},
    )
    assert r_xlsx.status_code == 200, r_xlsx.text
    xlsx_item = r_xlsx.json()
    assert "RTX 5060 8GB" in xlsx_item["content"]
    assert "32GB RAM" in xlsx_item["content"]

    xlsx_chunks = c.get(f"/api/documents/{xlsx_item['id']}/chunks").json()
    assert xlsx_chunks["total_pages"] == 2
    assert xlsx_chunks["total_chunks"] == 2

    # 3. Upload .txt grande (> 2000 chars) -> gera multiplos chunks e limpa ao deletar
    big_txt = ("Protocolo de energia solar local-first. " * 60).encode("utf-8")
    r_txt = c.post(
        "/api/documents/upload",
        files={"file": ("solar.txt", big_txt, "text/plain")},
        data={"category": "energia", "tags": "solar"},
    )
    assert r_txt.status_code == 200
    txt_id = r_txt.json()["id"]
    txt_chunks = c.get(f"/api/documents/{txt_id}/chunks").json()
    assert txt_chunks["total_chunks"] >= 3

    # Deletar limpa DocumentChunk no banco
    del_res = c.delete(f"/api/documents/{txt_id}")
    assert del_res.status_code == 200
    with Session(test_engine) as s:
        leftover = s.exec(select(DocumentChunk).where(DocumentChunk.knowledge_id == txt_id)).all()
        assert leftover == []
