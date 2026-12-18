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
    db_file = tmp_path / "test_sprint1.db"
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


def test_fts5_diacritic_insensitive_search_ranking_and_snippets(client):
    # Item 1: match no corpo
    r1 = client.post("/api/vault/", json={
        "title": "Guia Geral",
        "content": "Em situacoes extremas, a purificação de água por fervura salva vidas.",
        "item_type": "note",
        "category": "survival",
        "tags": "emergencia, campo",
    })
    assert r1.status_code == 200

    # Item 2: match no titulo (deve ranquear acima pelo peso BM25 do titulo)
    r2 = client.post("/api/vault/", json={
        "title": "Purificação de Água",
        "content": "Ferva a água por 3 minutos ou use hipoclorito.",
        "item_type": "document",
        "category": "survival",
        "tags": "agua, emergencia",
    })
    assert r2.status_code == 200
    doc_id = r2.json()["id"]

    # Busca sem acento deve encontrar ambos, com "Purificação de Água" em primeiro
    res = client.get("/api/vault/search", params={"q": "purificacao agua"})
    assert res.status_code == 200
    items = res.json()
    assert len(items) == 2
    assert items[0]["id"] == doc_id
    assert "<mark>" in (items[0]["snippet"] or "")

    # Filtro combinado por item_type
    res_doc = client.get("/api/vault/search", params={"q": "agua", "item_type": "document"})
    assert len(res_doc.json()) == 1
    assert res_doc.json()[0]["id"] == doc_id

    # Filtro combinado por tag
    res_tag = client.get("/api/vault/search", params={"tag": "campo"})
    assert len(res_tag.json()) == 1
    assert res_tag.json()[0]["title"] == "Guia Geral"

    # Deletar remove tambem do indice FTS5
    client.delete(f"/api/vault/{doc_id}")
    res_after = client.get("/api/vault/search", params={"q": "hipoclorito"})
    assert res_after.json() == []


def test_wikilinks_auto_sync_backlinks_and_manual_preservation(client):
    target = client.post("/api/vault/", json={
        "title": "Teoria da Relatividade",
        "content": "Espaco-tempo curvo.",
        "item_type": "note",
    }).json()

    other = client.post("/api/vault/", json={
        "title": "Física Moderna",
        "content": "Base da fisica contemporanea.",
        "item_type": "note",
    }).json()

    # Cria nota referenciando [[Teoria da Relatividade]] via wikilink
    einstein = client.post("/api/vault/", json={
        "title": "Albert Einstein",
        "content": "Desenvolveu a [[Teoria da Relatividade|Relatividade Geral]].",
        "item_type": "note",
    }).json()

    # Verifica backlink automatico na nota alvo
    target_links = client.get(f"/api/vault/{target['id']}/links").json()
    assert len(target_links) == 1
    assert target_links[0]["link_type"] == "wikilink"
    assert target_links[0]["linked_title"] == "Albert Einstein"

    # Cria tambem um link manual para "Física Moderna"
    manual = client.post("/api/vault/links", json={
        "from_id": einstein["id"],
        "to_id": other["id"],
        "link_type": "reference",
    })
    assert manual.status_code == 200

    # Edita Einstein removendo o [[Teoria da Relatividade]] -> wikilink sai, manual fica!
    upd = client.patch(f"/api/vault/{einstein['id']}", json={
        "content": "Texto atualizado sem wikilinks.",
    })
    assert upd.status_code == 200

    einstein_links = client.get(f"/api/vault/{einstein['id']}/links").json()
    assert len(einstein_links) == 1
    assert einstein_links[0]["link_type"] == "reference"
    assert einstein_links[0]["to_id"] == other["id"]


def test_vault_graph_and_chat_rag_1hop_expansion(client):
    from routers.chat import buscar_contexto_avancado

    a = client.post("/api/vault/", json={
        "title": "Fissao Nuclear",
        "content": "Divisao de nucleos pesados como Uranio-235.",
        "item_type": "note",
        "category": "fisica",
        "tags": "energia, nuclear",
    }).json()

    b = client.post("/api/vault/", json={
        "title": "Fusao Nuclear",
        "content": "Uniao de Deuterio e Tritio no nucleo estelar.",
        "item_type": "note",
        "category": "fisica",
        "tags": "energia, plasma",
    }).json()

    # Roda Mapear Cerebro -> cria link related
    rel = client.post("/api/intelligence/relationships/global")
    assert rel.status_code == 200
    assert rel.json()["new_connections"] == 1

    # Endpoint /api/vault/graph retorna 2 nos e 1 aresta com degree=1
    graph = client.get("/api/vault/graph")
    assert graph.status_code == 200
    gdata = graph.json()
    assert len(gdata["nodes"]) == 2
    assert len(gdata["edges"]) == 1
    assert all(n["degree"] == 1 for n in gdata["nodes"])

    # RAG do Chat pergunta apenas sobre Fissao -> deve puxar Fusao via 1 salto no grafo!
    with Session(database.engine) as s:
        ctx = buscar_contexto_avancado(s, "Como funciona a fissao do uranio?")
        assert "Fissao Nuclear" in ctx
        assert "Fusao Nuclear" in ctx
        assert "GRAFO DE CONHECIMENTO" in ctx
