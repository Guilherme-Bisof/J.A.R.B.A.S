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
from core import agents_engine  # noqa: E402
from core.fts import init_fts  # noqa: E402


@pytest.fixture
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_sprint11.db"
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


def test_specialized_agents_and_scheduler_with_kill_switch(client, monkeypatch):
    c = client

    # 1. Lista os 6 agentes especializados
    ag = c.get("/api/agents/")
    assert ag.status_code == 200
    ids = {a["id"] for a in ag.json()}
    assert ids == {"programmer", "researcher", "analyst", "planner", "survival", "knowledge"}

    # Mock deterministico do OllamaProvider para testar sem depender da GPU
    class FakeProvider:
        def __init__(self, *args, **kwargs):
            pass

        def generate_chat_response(self, messages, system_prompt):
            assert "Programmer Agent" in system_prompt
            return "Refatore em camadas: router -> service -> repository."

    monkeypatch.setattr(agents_engine, "OllamaProvider", FakeProvider)

    # 2. Executa Programmer Agent e envia resultado ao Knowledge Inbox
    run_res = c.post(
        "/api/agents/programmer/run",
        json={"prompt": "Como estruturar o backend em camadas?", "save_to_inbox": True},
    )
    assert run_res.status_code == 200, run_res.text
    rdata = run_res.json()
    assert "Refatore em camadas" in rdata["answer"]
    assert rdata["inbox_suggestion_id"] is not None

    inbox = c.get("/api/learning/inbox?status=pending").json()
    assert inbox["counts"]["pending"] == 1

    # 3. Cria tarefa agendada (pattern_scan) e executa sob demanda
    sc_res = c.post(
        "/api/agents/schedules",
        json={
            "name": "Scan Diario de Padroes",
            "task_type": "pattern_scan",
            "schedule_time": "22:00",
        },
    )
    assert sc_res.status_code == 200, sc_res.text
    sc_id = sc_res.json()["id"]

    exec_res = c.post(f"/api/agents/schedules/{sc_id}/run")
    assert exec_res.status_code == 200, exec_res.text
    assert exec_res.json()["status"] == "ok"

    # 4. Kill Switch bloqueia execucao de tarefas agendadas
    c.post("/api/desktop/security/kill-switch", json={"active": True})
    blocked = c.post(f"/api/agents/schedules/{sc_id}/run")
    assert blocked.status_code == 403
