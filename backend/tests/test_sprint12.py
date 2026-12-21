import os
import sys

import pytest
from fastapi.testclient import TestClient
from sqlmodel import SQLModel, Session, create_engine

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import database  # noqa: E402
import main  # noqa: E402
from core.fts import init_fts  # noqa: E402


@pytest.fixture
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_sprint12.db"
    test_engine = create_engine(
        f"sqlite:///{db_file}", connect_args={"check_same_thread": False}
    )
    SQLModel.metadata.create_all(test_engine)
    init_fts(test_engine)

    def override_get_session():
        with Session(test_engine) as session:
            yield session

    monkeypatch.setattr(database, "engine", test_engine)
    main.app.dependency_overrides[database.get_session] = override_get_session

    with TestClient(main.app) as c:
        yield c, tmp_path

    main.app.dependency_overrides.clear()
    test_engine.dispose()


def test_canvas_templates_backup_and_obsidian_export(client):
    c, tmp_path = client

    # 1. Canvas Visual CRUD
    cv = c.post(
        "/api/ecosystem/canvases",
        json={
            "name": "Arquitetura JARBAS",
            "nodes": [{"id": "n1", "title": "Core", "content": "LLM", "x": 50, "y": 50}],
            "edges": [],
        },
    )
    assert cv.status_code == 200, cv.text
    cv_id = cv.json()["id"]

    upd = c.put(
        f"/api/ecosystem/canvases/{cv_id}",
        json={
            "nodes": [
                {"id": "n1", "title": "Core", "content": "LLM", "x": 50, "y": 50},
                {"id": "n2", "title": "Vault", "content": "FTS5", "x": 300, "y": 50},
            ],
            "edges": [{"id": "e1", "from": "n1", "to": "n2"}],
        },
    )
    assert upd.status_code == 200
    assert len(upd.json()["edges"]) == 1

    # 2. Templates oficiais (6 pre-carregados) + aplicar criando nota no Cofre
    tpls = c.get("/api/ecosystem/templates")
    assert tpls.status_code == 200
    assert len(tpls.json()) == 6
    first_tpl_id = tpls.json()[0]["id"]

    applied = c.post(
        f"/api/ecosystem/templates/{first_tpl_id}/apply",
        json={"title": "Minha Nota via Template", "extra_tags": "sprint12"},
    )
    assert applied.status_code == 200, applied.text
    assert applied.json()["title"] == "Minha Nota via Template"

    # 3. Backup JSON completo
    bkp = c.get("/api/ecosystem/export/json")
    assert bkp.status_code == 200
    assert bkp.json()["counts"]["items"] == 1
    assert bkp.json()["counts"]["canvases"] == 1

    # 4. Exportacao Markdown para Obsidian protegida pelo Security Engine
    out_dir = tmp_path / "obsidian_export"
    out_dir.mkdir()
    blocked = c.post("/api/ecosystem/export/obsidian", json={"target_dir": str(out_dir)})
    assert blocked.status_code == 403

    c.post("/api/desktop/security/paths", json={"path": str(out_dir), "label": "Obsidian Export"})
    exp = c.post("/api/ecosystem/export/obsidian", json={"target_dir": str(out_dir)})
    assert exp.status_code == 200, exp.text
    assert exp.json()["exported_count"] == 1
    md_files = list(out_dir.glob("*.md"))
    assert len(md_files) == 1
    assert "title:" in md_files[0].read_text(encoding="utf-8")
