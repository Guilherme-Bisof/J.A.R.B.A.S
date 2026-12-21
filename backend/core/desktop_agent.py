"""
Sprint 7 — Desktop Agent (Monitoramento do PC, File System Seguro, App Launcher,
Browser Search e Captura de Tela sob Demanda).
Todas as acoes passam obrigatoriamente pelo Security Engine e gravam AuditLog.
"""
import os
import shutil
import subprocess
import urllib.parse
import webbrowser
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import psutil
from PIL import ImageGrab
from sqlmodel import Session

from core.security_engine import (
    check_kill_switch,
    record_audit,
    validate_authorized_app,
    validate_authorized_path,
)

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCREENSHOTS_DIR = os.path.join(BACKEND_DIR, "data", "screenshots")
os.makedirs(SCREENSHOTS_DIR, exist_ok=True)


def _query_nvidia_gpu() -> Optional[Dict[str, Any]]:
    """Consulta VRAM, uso e temperatura da GPU NVIDIA via nvidia-smi (0 VRAM extra)."""
    nvidia_smi = shutil.which("nvidia-smi")
    if not nvidia_smi:
        return None
    try:
        creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        res = subprocess.run(
            [
                nvidia_smi,
                "--query-gpu=name,memory.used,memory.total,utilization.gpu,temperature.gpu",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=3,
            creationflags=creation_flags,
        )
        if res.returncode != 0 or not res.stdout.strip():
            return None
        parts = [p.strip() for p in res.stdout.strip().splitlines()[0].split(",")]
        if len(parts) < 5:
            return None
        mem_used = float(parts[1])
        mem_total = float(parts[2])
        return {
            "name": parts[0],
            "vram_used_mb": round(mem_used),
            "vram_total_mb": round(mem_total),
            "vram_percent": round((mem_used / mem_total) * 100, 1) if mem_total else 0.0,
            "gpu_percent": float(parts[3]),
            "temperature_c": float(parts[4]),
        }
    except Exception:
        return None


def get_system_metrics() -> Dict[str, Any]:
    """Coleta telemetria real de CPU, RAM, Discos, GPU NVIDIA e top processos."""
    cpu_pct = psutil.cpu_percent(interval=0.15)
    cpu_freq = psutil.cpu_freq()
    vm = psutil.virtual_memory()

    disks: List[Dict[str, Any]] = []
    for part in psutil.disk_partitions(all=False):
        if "cdrom" in (part.opts or "").lower() or not part.fstype:
            continue
        try:
            usage = psutil.disk_usage(part.mountpoint)
            disks.append(
                {
                    "mount": part.mountpoint,
                    "used_gb": round(usage.used / (1024**3), 1),
                    "total_gb": round(usage.total / (1024**3), 1),
                    "percent": round(usage.percent, 1),
                }
            )
        except Exception:
            continue

    top_procs: List[Dict[str, Any]] = []
    procs = []
    for p in psutil.process_iter(["pid", "name", "memory_info"]):
        try:
            mem_mb = (p.info["memory_info"].rss / (1024**2)) if p.info["memory_info"] else 0.0
            procs.append({"pid": p.info["pid"], "name": p.info["name"] or "?", "ram_mb": round(mem_mb, 1)})
        except Exception:
            continue
    procs.sort(key=lambda x: x["ram_mb"], reverse=True)
    top_procs = procs[:8]

    return {
        "cpu": {
            "percent": round(cpu_pct, 1),
            "cores_physical": psutil.cpu_count(logical=False) or 0,
            "cores_logical": psutil.cpu_count(logical=True) or 0,
            "freq_mhz": round(cpu_freq.current, 0) if cpu_freq else None,
        },
        "ram": {
            "used_gb": round(vm.used / (1024**3), 2),
            "total_gb": round(vm.total / (1024**3), 2),
            "percent": round(vm.percent, 1),
        },
        "gpu": _query_nvidia_gpu(),
        "disks": disks,
        "top_processes": top_procs,
    }


def list_authorized_directory(session: Session, path: str) -> Dict[str, Any]:
    real_path = validate_authorized_path(session, path, action="list_dir", risk_level=1)
    if not os.path.isdir(real_path):
        record_audit(session, "list_dir", real_path, 1, "error", "Caminho não é um diretório.")
        raise FileNotFoundError(f"Diretório não encontrado: {real_path}")

    entries = []
    for name in sorted(os.listdir(real_path), key=lambda n: n.lower()):
        full = os.path.join(real_path, name)
        try:
            is_dir = os.path.isdir(full)
            stat = os.stat(full)
            entries.append(
                {
                    "name": name,
                    "path": full,
                    "is_dir": is_dir,
                    "size_bytes": 0 if is_dir else stat.st_size,
                    "modified_at": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
                }
            )
        except OSError:
            continue

    entries.sort(key=lambda e: (not e["is_dir"], e["name"].lower()))
    record_audit(session, "list_dir", real_path, 1, "allowed", f"{len(entries)} itens listados.")
    return {"path": real_path, "entries": entries[:200]}


def open_authorized_path(session: Session, path: str) -> Dict[str, Any]:
    real_path = validate_authorized_path(session, path, action="open_path", risk_level=2)
    if not os.path.exists(real_path):
        record_audit(session, "open_path", real_path, 2, "error", "Arquivo/pasta não encontrado.")
        raise FileNotFoundError(f"Caminho não encontrado: {real_path}")

    if os.name == "nt":
        os.startfile(real_path)  # type: ignore[attr-defined]
    record_audit(session, "open_path", real_path, 2, "allowed", "Aberto no sistema operacional.")
    return {"opened": True, "path": real_path}


def launch_authorized_app(session: Session, app_alias: str) -> Dict[str, Any]:
    app = validate_authorized_app(session, app_alias)
    cmd = app.command.strip()

    try:
        resolved = shutil.which(cmd) or cmd
        if os.name == "nt":
            if resolved.lower().endswith((".cmd", ".bat")):
                subprocess.Popen(
                    ["cmd.exe", "/c", resolved],
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
            else:
                try:
                    subprocess.Popen([resolved])
                except FileNotFoundError:
                    os.startfile(cmd)  # type: ignore[attr-defined]
        else:
            subprocess.Popen([resolved])

        record_audit(
            session,
            action="open_app",
            target=app.alias,
            risk_level=app.risk_level,
            status="allowed",
            details=f"Executado '{app.display_name}' ({cmd}).",
        )
        return {"launched": True, "app": app.display_name, "alias": app.alias}
    except Exception as e:
        record_audit(
            session,
            action="open_app",
            target=app.alias,
            risk_level=app.risk_level,
            status="error",
            details=str(e),
        )
        raise RuntimeError(f"Não foi possível abrir {app.display_name}: {e}")


def open_browser_search(session: Session, query_or_url: str) -> Dict[str, Any]:
    raw = (query_or_url or "").strip()
    check_kill_switch(session, "browser_search", raw, 2)
    if not raw:
        raise ValueError("Informe uma pesquisa ou URL válida.")

    if raw.startswith(("http://", "https://")):
        url = raw
    else:
        url = f"https://www.google.com/search?q={urllib.parse.quote_plus(raw)}"

    webbrowser.open(url)
    record_audit(session, "browser_search", url, 2, "allowed", "Aberto no navegador padrão.")
    return {"opened": True, "url": url}


def capture_screen(session: Session) -> Dict[str, Any]:
    check_kill_switch(session, "screenshot", "desktop_screen", 2)
    try:
        img = ImageGrab.grab()
        fname = f"screen_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}.png"
        out_path = os.path.join(SCREENSHOTS_DIR, fname)
        img.save(out_path, format="PNG")
        w, h = img.size
        record_audit(
            session,
            action="screenshot",
            target=fname,
            risk_level=2,
            status="allowed",
            details=f"Captura sob demanda ({w}x{h}).",
        )
        return {
            "filename": fname,
            "width": w,
            "height": h,
            "url": f"/api/desktop/screenshots/{fname}",
        }
    except Exception as e:
        record_audit(session, "screenshot", "desktop_screen", 2, "error", str(e))
        raise RuntimeError(f"Falha ao capturar tela: {e}")
