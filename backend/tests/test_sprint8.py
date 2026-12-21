import json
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
    db_file = tmp_path / "test_sprint8.db"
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


def test_project_scanner_symbols_security_and_architecture_note(client):
    c, tmp_path = client

    # 1. Cria repositorio fake dentro de pasta autorizada
    repo_dir = tmp_path / "sample_repo"
    (repo_dir / "backend").mkdir(parents=True)
    (repo_dir / "frontend").mkdir(parents=True)

    (repo_dir / "backend" / "requirements.txt").write_text("fastapi==0.115.0\nsqlmodel>=0.0.51\n", encoding="utf-8")
    (repo_dir / "backend" / "app.py").write_text(
        "class UserService:\n    pass\n\n@router.get('/users')\ndef list_users():\n    return []\n",
        encoding="utf-8",
    )
    (repo_dir / "frontend" / "package.json").write_text(
        json.dumps({"dependencies": {"react": "^19.0.0", "vite": "^6.0.0"}}),
        encoding="utf-8",
    )
    (repo_dir / "frontend" / "App.tsx").write_text(
        "export function DashboardWidget() { return null; }\n",
        encoding="utf-8",
    )

    # 2. Cria projeto
    proj = c.post("/api/projects/", json={"name": "ConnectU", "description": "App"}).json()
    proj_id = proj["id"]

    # Sem autorizar pasta -> 403 pelo Security Engine
    blocked = c.post(f"/api/code/projects/{proj_id}/link-repo", json={"repo_path": str(repo_dir)})
    assert blocked.status_code == 403

    # Autoriza pasta no Security Engine
    auth_res = c.post("/api/desktop/security/paths", json={"path": str(repo_dir), "label": "Sample Repo"})
    assert auth_res.status_code == 200

    # Vincula repositorio ao projeto
    linked = c.post(f"/api/code/projects/{proj_id}/link-repo", json={"repo_path": str(repo_dir)})
    assert linked.status_code == 200, linked.text

    # 3. Escaneia repositorio + salva Mapa de Arquitetura no Cofre do Projeto
    scan_res = c.post(f"/api/code/projects/{proj_id}/scan", json={"save_map_to_vault": True})
    assert scan_res.status_code == 200, scan_res.text
    data = scan_res.json()
    assert "FastAPI" in data["scan"]["frameworks"]
    assert "React" in data["scan"]["frameworks"]
    assert data["saved_note_id"] is not None
    assert "Mapa de Arquitetura" in data["architecture_markdown"]

    # 4. Busca de simbolos (funcao, classe e rota)
    sym_res = c.get(f"/api/code/projects/{proj_id}/symbols?q=list_users")
    assert sym_res.status_code == 200
    assert any(s["name"] == "list_users" for s in sym_res.json()["symbols"])

    route_res = c.get(f"/api/code/projects/{proj_id}/symbols?kind=route")
    assert route_res.status_code == 200
    assert any("/users" in s["name"] for s in route_res.json()["symbols"])

    # 5. Nota salva aparece no Workspace do Projeto
    ws = c.get(f"/api/projects/{proj_id}/workspace").json()
    assert any("Mapa de Arquitetura" in it["title"] for it in ws["items"])
