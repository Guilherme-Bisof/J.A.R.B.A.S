"""
Sprint 9 — Automation Engine (Domotica, IoT, ESP32/HTTP, MQTT 3.1.1 e Wake-on-LAN).
100% local, zero dependencias externas obrigatorias, protegido pelo Security Engine.
"""
import json
import re
import socket
import struct
from typing import Any, Dict, List, Optional

import httpx
from sqlmodel import Session

from core.security_engine import check_kill_switch, record_audit
from models import AutomationRoutine, IoTDevice, utc_now

MAC_RE = re.compile(r"^([0-9A-Fa-f]{2}[:-]){5}([0-9A-Fa-f]{2})$")


def build_wol_magic_packet(mac_address: str) -> bytes:
    """Constroi o pacote magico padrao Wake-on-LAN (102 bytes: 6x 0xFF + 16x MAC)."""
    clean = (mac_address or "").strip()
    if not MAC_RE.match(clean):
        raise ValueError(
            f"Endereço MAC inválido: '{mac_address}'. Use o formato AA:BB:CC:DD:EE:FF."
        )
    hex_str = clean.replace(":", "").replace("-", "")
    mac_bytes = bytes.fromhex(hex_str)
    return b"\xff" * 6 + mac_bytes * 16


def send_wol_magic_packet(
    mac_address: str,
    broadcast_ip: str = "255.255.255.255",
    port: int = 9,
) -> Dict[str, Any]:
    packet = build_wol_magic_packet(mac_address)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.sendto(packet, (broadcast_ip, port))
    return {
        "sent": True,
        "mac": mac_address.upper(),
        "broadcast": broadcast_ip,
        "port": port,
        "bytes": len(packet),
    }


def _mqtt_encode_str(s: str) -> bytes:
    b = s.encode("utf-8")
    return struct.pack("!H", len(b)) + b


def _mqtt_encode_remaining_length(length: int) -> bytes:
    out = bytearray()
    while True:
        byte = length % 128
        length //= 128
        if length > 0:
            byte |= 0x80
        out.append(byte)
        if length == 0:
            break
    return bytes(out)


def send_mqtt_publish(broker_and_topic: str, payload: str, timeout: float = 4.0) -> Dict[str, Any]:
    """
    Publica mensagem via protocolo MQTT 3.1.1 puro em TCP (sem biblioteca externa).
    Formato do endereco: 'host:1883/topico/dispositivo' ou 'host/topico/dispositivo'.
    """
    raw = (broker_and_topic or "").strip()
    if "/" not in raw:
        raise ValueError("Formato MQTT inválido. Use 'host:1883/topico/dispositivo'.")
    host_port, topic = raw.split("/", 1)
    if ":" in host_port:
        host, port_str = host_port.rsplit(":", 1)
        port = int(port_str)
    else:
        host, port = host_port, 1883

    # Pacote CONNECT (MQTT 3.1.1)
    var_hdr = _mqtt_encode_str("MQTT") + b"\x04\x02\x00\x1e"
    conn_payload = _mqtt_encode_str("jarbas-core")
    connect_pkt = b"\x10" + _mqtt_encode_remaining_length(len(var_hdr) + len(conn_payload)) + var_hdr + conn_payload

    # Pacote PUBLISH QoS 0
    pub_body = _mqtt_encode_str(topic) + payload.encode("utf-8")
    publish_pkt = b"\x30" + _mqtt_encode_remaining_length(len(pub_body)) + pub_body

    # Pacote DISCONNECT
    disconnect_pkt = b"\xe0\x00"

    with socket.create_connection((host, port), timeout=timeout) as sock:
        sock.sendall(connect_pkt)
        sock.recv(4)  # CONNACK
        sock.sendall(publish_pkt)
        sock.sendall(disconnect_pkt)

    return {"sent": True, "broker": f"{host}:{port}", "topic": topic, "payload": payload}


def send_http_command(url: str, action: str, payload: str = "") -> Dict[str, Any]:
    target = (url or "").strip()
    if not target.startswith(("http://", "https://")):
        raise ValueError("URL HTTP do dispositivo deve começar com http:// ou https://.")
    resp = httpx.post(
        target,
        json={"action": action, "payload": payload},
        timeout=4.0,
    )
    return {"sent": True, "url": target, "status_code": resp.status_code}


def execute_device_command(
    session: Session,
    device: IoTDevice,
    action: str,
    payload: str = "",
) -> Dict[str, Any]:
    """Executa comando em dispositivo IoT passando pelo Security Engine e AuditLog."""
    act = (action or "").strip().lower()
    check_kill_switch(session, f"iot_{device.protocol}", f"{device.name}:{act}", device.risk_level)

    if act == "toggle":
        act = "off" if device.state == "on" else "on"

    try:
        if device.protocol == "wol":
            result = send_wol_magic_packet(device.address)
            device.state = "on"
        elif device.protocol == "mqtt":
            msg = payload or act.upper()
            result = send_mqtt_publish(device.address, msg)
            if act in ("on", "off"):
                device.state = act
        elif device.protocol == "http":
            result = send_http_command(device.address, act, payload)
            if act in ("on", "off"):
                device.state = act
        else:
            raise ValueError(f"Protocolo não suportado: {device.protocol}")

        device.updated_at = utc_now()
        session.add(device)
        session.commit()
        session.refresh(device)

        record_audit(
            session,
            action=f"iot_{device.protocol}",
            target=f"{device.name} ({device.address})",
            risk_level=device.risk_level,
            status="allowed",
            details=f"Comando '{act}' executado com sucesso.",
        )
        return {"ok": True, "device_id": device.id, "state": device.state, "result": result}
    except Exception as e:
        record_audit(
            session,
            action=f"iot_{device.protocol}",
            target=f"{device.name} ({device.address})",
            risk_level=device.risk_level,
            status="error",
            details=str(e),
        )
        raise


def run_routine(session: Session, routine: AutomationRoutine) -> Dict[str, Any]:
    """Executa todas as etapas de uma rotina automatizada."""
    check_kill_switch(session, "run_routine", routine.name, 2)
    try:
        steps = json.loads(routine.steps_json or "[]")
    except Exception:
        steps = []

    results: List[Dict[str, Any]] = []
    for step in steps:
        dev_id = step.get("device_id")
        action = step.get("action", "on")
        payload = step.get("payload", "")
        device = session.get(IoTDevice, dev_id) if dev_id else None
        if not device:
            results.append({"device_id": dev_id, "ok": False, "error": "Dispositivo não encontrado"})
            continue
        try:
            r = execute_device_command(session, device, action, payload)
            results.append({"device_id": dev_id, "device_name": device.name, "ok": True, "state": r["state"]})
        except Exception as e:
            results.append({"device_id": dev_id, "device_name": device.name, "ok": False, "error": str(e)})

    routine.last_run_at = utc_now()
    routine.updated_at = utc_now()
    session.add(routine)
    session.commit()

    record_audit(
        session,
        action="run_routine",
        target=routine.name,
        risk_level=2,
        status="allowed",
        details=f"Rotina executada ({len(results)} etapa(s)).",
    )
    return {"routine_id": routine.id, "name": routine.name, "results": results}
