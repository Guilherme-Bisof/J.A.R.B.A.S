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
from core import learning as learning_core  # noqa: E402
from core.fts import init_fts  # noqa: E402
from models import Conversation, Message  # noqa: E402


@pytest.fixture
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_sprint5.db"
    test_engine = create_engine(
        f"sqlite:///{db_file}", connect_args={"check_same_thread": False}
    )
    SQLModel.metadata.create_all(test_engine)
    init_fts(test_engine)

    def override_get_session():
        with Session(test_engine) as session:
            yield session

    monkeypatch.setattr(database, "engine", test_engine)
    # Desativa chamada real ao Ollama para teste deterministico 100% offline
    monkeypatch.setattr(learning_core, "_llm_extract_from_messages", lambda msgs: [])
    main.app.dependency_overrides[database.get_session] = override_get_session

    with TestClient(main.app) as c:
        yield c, test_engine

    main.app.dependency_overrides.clear()
    test_engine.dispose()


def test_learning_engine_inbox_approve_merge_reject_and_patterns(client):
    c, test_engine = client

    # 1. Cria conversa com declaracoes duraveis
    with Session(test_engine) as s:
        conv = Conversation(title="Sessao Arquitetura")
        s.add(conv)
        s.commit()
        s.refresh(conv)
        conv_id = conv.id

        s.add(
            Message(
                conversation_id=conv_id,
                role="user",
                content="Estou desenvolvendo um projeto chamado Shardwalker em Rust e TypeScript.",
            )
        )
        s.add(
            Message(
                conversation_id=conv_id,
                role="user",
                content="Eu prefiro usar TypeScript e Tailwind sem glassmorphism nos meus frontends.",
            )
        )
        s.add(
            Message(
                conversation_id=conv_id,
                role="user",
                content="Decidimos usar SQLite com FTS5 como banco local inicial.",
            )
        )
        s.commit()

    # 2. Analisar conversa -> cria sugestoes pendentes sem gravar direto no Cofre
    res = c.post(f"/api/learning/analyze/conversation/{conv_id}")
    assert res.status_code == 200, res.text
    payload = res.json()
    assert payload["created_count"] == 3

    vault_before = c.get("/api/vault/").json()
    assert len(vault_before) == 0

    inbox = c.get("/api/learning/inbox?status=pending").json()
    assert inbox["counts"]["pending"] == 3
    first_id = inbox["items"][0]["id"]
    second_id = inbox["items"][1]["id"]

    # 3. Aprovar primeira sugestao com edicao do usuario -> promove para o Cofre
    app_res = c.post(
        f"/api/learning/inbox/{first_id}/approve",
        json={"title": "Projeto Shardwalker", "tags": "rust, typescript"},
    )
    assert app_res.status_code == 200, app_res.text
    created_item = app_res.json()["knowledge_item"]
    assert created_item["title"] == "Projeto Shardwalker"

    # 4. Rejeitar segunda sugestao -> nao grava no Cofre
    rej_res = c.post(f"/api/learning/inbox/{second_id}/reject")
    assert rej_res.status_code == 200
    assert rej_res.json()["suggestion"]["status"] == "rejected"

    # 5. Deteccao de duplicidade + Merge
    with Session(test_engine) as s:
        conv2 = Conversation(title="Atualizacao Shardwalker")
        s.add(conv2)
        s.commit()
        s.refresh(conv2)
        s.add(
            Message(
                conversation_id=conv2.id,
                role="user",
                content="Shardwalker agora usa WebGPU para renderizacao.",
            )
        )
        s.commit()
        conv2_id = conv2.id

    # Simula extracao com titulo igual ao item existente para validar detector de duplicidade
    with Session(test_engine) as s:
        dup_id, dup_title = learning_core.find_potential_duplicate(
            s, "Projeto Shardwalker", "Shardwalker agora usa WebGPU."
        )
        assert dup_id == created_item["id"]
        assert dup_title == "Projeto Shardwalker"

        from models import LearningSuggestion

        dup_sugg = LearningSuggestion(
            title="Projeto Shardwalker",
            content="Shardwalker agora usa WebGPU para renderizacao.",
            suggested_type="memory",
            category_name="projetos",
            tags="webgpu",
            source_type="conversation",
            source_id=conv2_id,
            duplicate_of_id=dup_id,
            duplicate_of_title=dup_title,
            status="pending",
        )
        s.add(dup_sugg)
        s.commit()
        s.refresh(dup_sugg)
        dup_sugg_id = dup_sugg.id

    merge_res = c.post(f"/api/learning/inbox/{dup_sugg_id}/merge", json={})
    assert merge_res.status_code == 200, merge_res.text
    merged_item = merge_res.json()["knowledge_item"]
    assert "WebGPU" in merged_item["content"]
    assert merge_res.json()["suggestion"]["status"] == "merged"

    # 6. Detectar padroes recorrentes (>= 3 itens com mesma tag)
    for i in range(3):
        c.post(
            "/api/vault/",
            json={
                "title": f"Nota Python {i}",
                "content": f"Conteudo tecnico {i}",
                "item_type": "note",
                "tags": "python",
            },
        )
    pat_res = c.post("/api/learning/detect-patterns")
    assert pat_res.status_code == 200
    assert pat_res.json()["created_count"] >= 1
    assert any("python" in it["title"].lower() for it in pat_res.json()["items"])
