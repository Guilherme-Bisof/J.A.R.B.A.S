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


@pytest.fixture
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_sprint7.db"
    test_engine = create_engine(
        f"sqlite:///{db_file}", connect_args={"check_same_thread": False}
    )
    SQLModel.metadata.create_all(test_engine)

    def override_get_session():
        with Session(test_engine) as session:
            yield session

    monkeypatch.setattr(database, "engine", test_engine)
    main.app.dependency_overrides[database.get_session] = override_get_session

    with TestClient(main.app) as c:
        yield c, tmp_path

    main.app.dependency_overrides.clear()
    test_engine.dispose()


def test_desktop_metrics_security_whitelist_kill_switch_and_audit(client):
    c, tmp_path = client

    # 1. Telemetria real do sistema
    m_res = c.get("/api/desktop/metrics")
    assert m_res.status_code == 200
    m = m_res.json()
    assert "cpu" in m and "ram" in m and "disks" in m
    assert m["ram"]["total_gb"] > 0

    # 2. Whitelist de pastas + bloqueio de fora da whitelist e path traversal
    allowed_dir = tmp_path / "autorizada"
    allowed_dir.mkdir()
    (allowed_dir / "teste.txt").write_text("ok", encoding="utf-8")

    forbidden_dir = tmp_path / "proibida"
    forbidden_dir.mkdir()

    add_res = c.post(
        "/api/desktop/security/paths",
        json={"path": str(allowed_dir), "label": "Sandbox Test"},
    )
    assert add_res.status_code == 200, add_res.text

    # Listagem dentro da pasta autorizada -> 200
    ok_list = c.post("/api/desktop/action/list-dir", json={"path": str(allowed_dir)})
    assert ok_list.status_code == 200
    assert any(e["name"] == "teste.txt" for e in ok_list.json()["entries"])

    # Pasta fora da whitelist -> 403
    bad_list = c.post("/api/desktop/action/list-dir", json={"path": str(forbidden_dir)})
    assert bad_list.status_code == 403

    # Path traversal saindo da pasta autorizada -> 403
    trav_list = c.post(
        "/api/desktop/action/list-dir",
        json={"path": os.path.join(str(allowed_dir), "..", "proibida")},
    )
    assert trav_list.status_code == 403

    # 3. Aplicativo nao autorizado -> 403
    bad_app = c.post("/api/desktop/action/open-app", json={"alias": "cmd_malicioso"})
    assert bad_app.status_code == 403

    # 4. Kill Switch bloqueia ate acoes autorizadas
    ks_on = c.post("/api/desktop/security/kill-switch", json={"active": True})
    assert ks_on.status_code == 200
    assert ks_on.json()["kill_switch"] is True

    blocked_by_ks = c.post("/api/desktop/action/list-dir", json={"path": str(allowed_dir)})
    assert blocked_by_ks.status_code == 403

    # Desliga Kill Switch -> volta a permitir
    c.post("/api/desktop/security/kill-switch", json={"active": False})
    ok_again = c.post("/api/desktop/action/list-dir", json={"path": str(allowed_dir)})
    assert ok_again.status_code == 200

    # 5. AuditLog registrou tanto allowed quanto blocked
    audit = c.get("/api/desktop/audit?limit=50").json()
    statuses = {row["status"] for row in audit}
    assert "allowed" in statuses
    assert "blocked" in statuses
