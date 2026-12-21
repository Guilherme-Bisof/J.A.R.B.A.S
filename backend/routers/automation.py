import json
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select

from core.automation_engine import (
    execute_device_command,
    run_routine,
    send_wol_magic_packet,
)
from core.security_engine import check_kill_switch, record_audit
from database import get_session
from models import AutomationRoutine, IoTDevice

router = APIRouter()


class DeviceCreate(BaseModel):
    name: str
    device_type: str = "esp32"
    protocol: str = "http"  # wol | http | mqtt
    address: str
    room: str = "escritorio"
    risk_level: int = 2


class CommandBody(BaseModel):
    action: str = "toggle"  # on | off | toggle | wake
    payload: str = ""


class WolBody(BaseModel):
    mac: str
    broadcast: str = "255.255.255.255"
    port: int = 9


class RoutineStep(BaseModel):
    device_id: str
    action: str = "on"
    payload: str = ""


class RoutineCreate(BaseModel):
    name: str
    description: str = ""
    trigger_time: Optional[str] = None
    steps: List[RoutineStep] = []


def _serialize_device(d: IoTDevice) -> dict:
    return {
        "id": d.id,
        "name": d.name,
        "device_type": d.device_type,
        "protocol": d.protocol,
        "address": d.address,
        "room": d.room,
        "state": d.state,
        "risk_level": d.risk_level,
        "created_at": d.created_at.isoformat(),
        "updated_at": d.updated_at.isoformat(),
    }


def _serialize_routine(r: AutomationRoutine) -> dict:
    try:
        steps = json.loads(r.steps_json or "[]")
    except Exception:
        steps = []
    return {
        "id": r.id,
        "name": r.name,
        "description": r.description,
        "trigger_time": r.trigger_time,
        "steps": steps,
        "enabled": r.enabled,
        "last_run_at": r.last_run_at.isoformat() if r.last_run_at else None,
        "created_at": r.created_at.isoformat(),
    }


@router.get("/devices")
def list_devices(session: Session = Depends(get_session)):
    rows = session.exec(select(IoTDevice).order_by(IoTDevice.created_at.desc())).all()
    return [_serialize_device(d) for d in rows]


@router.post("/devices")
def create_device(body: DeviceCreate, session: Session = Depends(get_session)):
    proto = body.protocol.strip().lower()
    if proto not in ("wol", "http", "mqtt"):
        raise HTTPException(status_code=400, detail="Protocolo inválido. Use: wol, http ou mqtt.")

    dev = IoTDevice(
        name=body.name.strip(),
        device_type=body.device_type.strip().lower(),
        protocol=proto,
        address=body.address.strip(),
        room=body.room.strip().lower() or "geral",
        risk_level=max(1, min(4, body.risk_level)),
    )
    session.add(dev)
    session.commit()
    session.refresh(dev)
    return _serialize_device(dev)


@router.delete("/devices/{device_id}")
def delete_device(device_id: str, session: Session = Depends(get_session)):
    dev = session.get(IoTDevice, device_id)
    if not dev:
        raise HTTPException(status_code=404, detail="Dispositivo não encontrado.")
    session.delete(dev)
    session.commit()
    return {"deleted": True}


@router.post("/devices/{device_id}/command")
def send_device_command(
    device_id: str,
    body: CommandBody,
    session: Session = Depends(get_session),
):
    dev = session.get(IoTDevice, device_id)
    if not dev:
        raise HTTPException(status_code=404, detail="Dispositivo não encontrado.")
    try:
        return execute_device_command(session, dev, body.action, body.payload)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Falha ao comunicar com dispositivo: {e}")


@router.post("/wol")
def trigger_wol(body: WolBody, session: Session = Depends(get_session)):
    """Envia Pacote Magico Wake-on-LAN diretamente para ligar um PC na rede local."""
    try:
        check_kill_switch(session, "iot_wol", body.mac, 2)
        res = send_wol_magic_packet(body.mac, body.broadcast, body.port)
        record_audit(session, "iot_wol", body.mac, 2, "allowed", f"Pacote mágico enviado ({res['bytes']} bytes).")
        return res
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/routines")
def list_routines(session: Session = Depends(get_session)):
    rows = session.exec(select(AutomationRoutine).order_by(AutomationRoutine.created_at.desc())).all()
    return [_serialize_routine(r) for r in rows]


@router.post("/routines")
def create_routine(body: RoutineCreate, session: Session = Depends(get_session)):
    routine = AutomationRoutine(
        name=body.name.strip(),
        description=body.description.strip(),
        trigger_time=body.trigger_time.strip() if body.trigger_time else None,
        steps_json=json.dumps([s.model_dump() for s in body.steps]),
    )
    session.add(routine)
    session.commit()
    session.refresh(routine)
    return _serialize_routine(routine)


@router.delete("/routines/{routine_id}")
def delete_routine(routine_id: str, session: Session = Depends(get_session)):
    r = session.get(AutomationRoutine, routine_id)
    if not r:
        raise HTTPException(status_code=404, detail="Rotina não encontrada.")
    session.delete(r)
    session.commit()
    return {"deleted": True}


@router.post("/routines/{routine_id}/run")
def execute_routine(routine_id: str, session: Session = Depends(get_session)):
    r = session.get(AutomationRoutine, routine_id)
    if not r:
        raise HTTPException(status_code=404, detail="Rotina não encontrada.")
    try:
        return run_routine(session, r)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
