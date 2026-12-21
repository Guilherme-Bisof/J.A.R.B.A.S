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
    db_file = tmp_path / "test_sprint10.db"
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
        yield c

    main.app.dependency_overrides.clear()
    test_engine.dispose()


def test_mobile_pairing_token_rotation_and_offline_sync_bundle(client):
    c = client

    # 1. Obter informacoes de pareamento
    pair = c.get("/api/mobile/pairing")
    assert pair.status_code == 200
    pdata = pair.json()
    token1 = pdata["token"]
    assert token1 and "pair_token=" in pdata["pairing_url"]

    # 2. Validar token correto (200) e incorreto (401)
    assert c.post("/api/mobile/verify", json={"token": token1}).status_code == 200
    assert c.post("/api/mobile/verify", json={"token": "token_falso"}).status_code == 401

    # 3. Rotacionar token revoga o anterior
    rot = c.post("/api/mobile/pairing/rotate-token")
    assert rot.status_code == 200
    token2 = rot.json()["token"]
    assert token2 != token1
    assert c.post("/api/mobile/verify", json={"token": token1}).status_code == 401
    assert c.post("/api/mobile/verify", json={"token": token2}).status_code == 200

    # 4. Criar item de sobrevivencia e baixar sync-bundle offline
    c.post(
        "/api/vault/",
        json={
            "title": "Purificacao de Agua de Emergencia",
            "content": "Ferva a agua por pelo menos 3 minutos.",
            "item_type": "note",
            "category": "sobrevivencia",
            "tags": "emergencia, agua",
        },
    )
    bundle = c.get("/api/mobile/sync-bundle")
    assert bundle.status_code == 200
    bdata = bundle.json()
    assert bdata["counts"]["items"] == 1
    assert any("Purificacao" in it["title"] for it in bdata["items"])
