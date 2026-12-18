import json
import os
import sys
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlmodel import SQLModel, Session, create_engine, select

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import database  # noqa: E402
import main  # noqa: E402
from core.fts import init_fts  # noqa: E402
from core.rag import hybrid_retrieve  # noqa: E402
from models import KnowledgeEmbedding, Message  # noqa: E402


@pytest.fixture
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_sprint4.db"
    test_engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(test_engine)
    init_fts(test_engine)

    def override_get_session():
        with Session(test_engine) as session:
            yield session

    monkeypatch.setattr(database, "engine", test_engine)
    main.app.dependency_overrides[database.get_session] = override_get_session

    with TestClient(main.app) as c:
        yield c, test_engine

    main.app.dependency_overrides.clear()
    test_engine.dispose()


def test_semantic_search_rrf_without_keyword_overlap_and_sse_stream(client):
    c, test_engine = client

    # Mock deterministico de embeddings:
    # "ferver liquido" e "descontaminar agua" apontam na mesma direcao [1, 0, 0]
    # "motores eletricos" aponta em direcao ortogonal [0, 1, 0]
    def fake_embed(text: str, model: str = "nomic-embed-text"):
        low = text.lower()
        if "ferver" in low or "descontaminar" in low or "potavel" in low:
            return [1.0, 0.0, 0.0]
        return [0.0, 1.0, 0.0]

    with patch("core.embeddings.generate_embedding", side_effect=fake_embed):
        item_agua = c.post("/api/vault/", json={
            "title": "Guia de Sobrevivencia",
            "content": "Ferver o liquido por 3 minutos elimina patogenos.",
            "item_type": "note",
            "category": "survival",
        }).json()

        c.post("/api/vault/", json={
            "title": "Motores Eletricos",
            "content": "Rotacao sincrona depende da frequencia.",
            "item_type": "note",
            "category": "engenharia",
        })

        # Verifica se embeddings foram salvos no SQLite
        with Session(test_engine) as s:
            embs = s.exec(select(KnowledgeEmbedding)).all()
            assert len(embs) == 2

            # Consulta SEM palavras em comum ("descontaminar potavel") -> deve achar via semantica!
            ctx, sources = hybrid_retrieve(s, "como descontaminar bebida potavel?")
            assert "Guia de Sobrevivencia" in ctx
            assert len(sources) == 1
            assert sources[0]["id"] == item_agua["id"]
            assert sources[0]["via"] == "semantic"

        # Testa endpoint de Streaming SSE (/api/chat/send/stream)
        conv = c.post("/api/chat/conversations", json={"title": "Stream Test"}).json()

        with patch(
            "core.ai.provider.OllamaProvider.stream_chat_response",
            return_value=iter(["Ferva ", "por ", "3 minutos."]),
        ):
            res = c.post(
                "/api/chat/send/stream",
                json={"conversation_id": conv["id"], "content": "como descontaminar bebida potavel?"},
            )
            assert res.status_code == 200
            assert "text/event-stream" in res.headers["content-type"]

            events = []
            for block in res.text.strip().split("\n\n"):
                if block.startswith("data:"):
                    events.append(json.loads(block[5:].strip()))

            types = [e["type"] for e in events]
            assert types[0] == "meta"
            assert types.count("token") == 3
            assert types[-1] == "done"
            assert events[-1]["assistant_message"]["content"] == "Ferva por 3 minutos."
            assert events[-1]["assistant_message"]["sources"][0]["via"] == "semantic"

        # Confirma persistencia da mensagem no SQLite
        with Session(test_engine) as s:
            msgs = s.exec(select(Message).where(Message.conversation_id == conv["id"])).all()
            assert len(msgs) == 2
