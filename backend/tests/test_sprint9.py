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
from core import automation_engine as auto_eng  # noqa: E402


@pytest.fixture
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_sprint9.db"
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
        yield c

    main.app.dependency_overrides.clear()
    test_engine.dispose()


def test_wol_magic_packet_devices_routines_and_kill_switch(client, monkeypatch):
    c = client

    # 1. Validacao do Pacote Magico Wake-on-LAN (102 bytes)
    pkt = auto_eng.build_wol_magic_packet("AA:BB:CC:DD:EE:FF")
    assert len(pkt) == 102
    assert pkt[:6] == b"\xff" * 6
    assert pkt[6:12] == bytes.fromhex("AABBCCDDEEFF")

    # MAC invalido -> 400
    bad_wol = c.post("/api/automation/wol", json={"mac": "INVALIDO"})
    assert bad_wol.status_code == 400

    # Mock de envio de socket UDP para funcionar no sandbox sem rede
    monkeypatch.setattr(
        auto_eng,
        "send_wol_magic_packet",
        lambda mac, broadcast="255.255.255.255", port=9: {
            "sent": True,
            "mac": mac.upper(),
            "broadcast": broadcast,
            "port": port,
            "bytes": 102,
        },
    )

    # 2. Cadastrar dispositivo WoL e enviar comando
    dev_res = c.post(
        "/api/automation/devices",
        json={
            "name": "PC Principal",
            "device_type": "pc_wol",
            "protocol": "wol",
            "address": "AA:BB:CC:DD:EE:FF",
            "room": "escritorio",
        },
    )
    assert dev_res.status_code == 200, dev_res.text
    dev_id = dev_res.json()["id"]

    cmd_res = c.post(f"/api/automation/devices/{dev_id}/command", json={"action": "wake"})
    assert cmd_res.status_code == 200, cmd_res.text
    assert cmd_res.json()["state"] == "on"

    # 3. Criar rotina automatizada e executar
    rot_res = c.post(
        "/api/automation/routines",
        json={
            "name": "Modo Trabalho",
            "trigger_time": "09:00",
            "steps": [{"device_id": dev_id, "action": "wake"}],
        },
    )
    assert rot_res.status_code == 200, rot_res.text
    rot_id = rot_res.json()["id"]

    run_res = c.post(f"/api/automation/routines/{rot_id}/run")
    assert run_res.status_code == 200, run_res.text
    assert run_res.json()["results"][0]["ok"] is True

    # 4. Kill Switch bloqueia comandos IoT e rotinas (403)
    c.post("/api/desktop/security/kill-switch", json={"active": True})
    blocked_cmd = c.post(f"/api/automation/devices/{dev_id}/command", json={"action": "wake"})
    assert blocked_cmd.status_code == 403
    blocked_rot = c.post(f"/api/automation/routines/{rot_id}/run")
    assert blocked_rot.status_code == 403
