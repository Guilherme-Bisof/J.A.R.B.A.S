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
from routers.chat import buscar_contexto_com_fontes  # noqa: E402


@pytest.fixture
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_sprint2.db"
    test_engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(test_engine)
    init_fts(test_engine)

    def override_get_session():
        with Session(test_engine) as session:
            yield session

    monkeypatch.setattr(database, "engine", test_engine)
    main.app.dependency_overrides[database.get_session] = override_get_session

    with TestClient(main.app) as c:
        yield c

    main.app.dependency_overrides.clear()
    test_engine.dispose()


def test_project_workspace_isolation_and_safe_delete(client):
    proj_a = client.post("/api/projects/", json={
        "name": "ConnectU",
        "description": "Plataforma web",
        "status": "active",
    }).json()

    proj_b = client.post("/api/projects/", json={
        "name": "Shardwalker",
        "description": "Jogo e engine",
        "status": "active",
    }).json()

    item_a = client.post("/api/vault/", json={
        "title": "Arquitetura ConnectU",
        "content": "Stack oficial usa Next.js e PostgreSQL para autenticacao.",
        "item_type": "note",
        "project_id": proj_a["id"],
    }).json()

    client.post("/api/vault/", json={
        "title": "Arquitetura Shardwalker",
        "content": "Stack oficial usa Godot e shaders customizados.",
        "item_type": "note",
        "project_id": proj_b["id"],
    })

    conv_a = client.post("/api/chat/conversations", json={
        "title": "Duvida ConnectU",
        "project_id": proj_a["id"],
    }).json()
    assert conv_a["project_id"] == proj_a["id"]

    # Workspace do ConnectU deve listar apenas itens e conversas do ConnectU
    ws = client.get(f"/api/projects/{proj_a['id']}/workspace")
    assert ws.status_code == 200
    ws_data = ws.json()
    assert ws_data["counts"]["total"] == 1
    assert ws_data["counts"]["note"] == 1
    assert ws_data["counts"]["conversations"] == 1
    assert ws_data["items"][0]["id"] == item_a["id"]

    # RAG isolado no ConnectU NAO pode vazar conteudo do Shardwalker
    with Session(database.engine) as s:
        ctx, sources = buscar_contexto_com_fontes(s, "Qual e a stack oficial?", project_id=proj_a["id"])
        assert "Next.js" in ctx
        assert "Godot" not in ctx
        assert len(sources) == 1
        assert sources[0]["id"] == item_a["id"]

    # Deletar projeto desvincula item sem apagar o conhecimento
    del_res = client.delete(f"/api/projects/{proj_a['id']}")
    assert del_res.status_code == 200
    item_after = client.get(f"/api/vault/{item_a['id']}").json()
    assert item_after["project_id"] is None
