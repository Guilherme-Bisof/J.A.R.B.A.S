"""
J.A.R.B.A.S. — Daemon de Bandeja do Windows (System Tray) + Detector de Duas Palminhas.
- Inicia o backend FastAPI silenciosamente na porta 8000 (se ainda nao estiver rodando).
- Fica residente na bandeja do relogio com icone roxo minimalista.
- Detecta duas palmas consecutivas (< 1% CPU, 0 VRAM), cumprimenta com voz baritono Kokoro-82M
  de acordo com o horario e abre o J.A.R.B.A.S. pronto para comando.
"""
import io
import os
import random
import subprocess
import sys
import threading
import time
import webbrowser
from datetime import datetime

import httpx
import numpy as np
import pystray
import sounddevice as sd
import soundfile as sf
from PIL import Image, ImageDraw

API_BASE = "http://127.0.0.1:8000"
VOICE_PRESET = "jarbas"


def resolve_project_root() -> str:
    candidates = []
    if getattr(sys, "frozen", False):
        exe_dir = os.path.dirname(os.path.abspath(sys.executable))
        candidates.extend([exe_dir, os.path.dirname(exe_dir)])
    else:
        candidates.append(os.path.dirname(os.path.abspath(__file__)))
    candidates.append(os.getcwd())

    for cand in candidates:
        if os.path.isfile(os.path.join(cand, "backend", "main.py")):
            return cand
    return candidates[0]


PROJECT_ROOT = resolve_project_root()
BACKEND_DIR = os.path.join(PROJECT_ROOT, "backend")
UVICORN_EXE = os.path.join(BACKEND_DIR, "venv", "Scripts", "uvicorn.exe")

GREETINGS_MORNING = [
    "Bom dia, senhor. Sistemas operacionais online. O que vamos construir hoje?",
    "Bom dia, senhor. Núcleo local estabilizado e à sua disposição. Por onde começamos?",
]
GREETINGS_AFTERNOON = [
    "Boa tarde, senhor. Como estamos? Todos os sistemas prontos para o seu comando.",
    "Boa tarde, senhor. Cofre local e inteligência neural online. Qual é a missão agora?",
]
GREETINGS_NIGHT = [
    "Boa noite, senhor. Trabalhando até tarde novamente? Estou online e pronto para ajudar.",
    "Boa noite, senhor. Sistemas em operação silenciosa. O que vamos desenvolver agora?",
]


def pick_greeting() -> str:
    hour = datetime.now().hour
    if 5 <= hour < 12:
        return random.choice(GREETINGS_MORNING)
    if 12 <= hour < 18:
        return random.choice(GREETINGS_AFTERNOON)
    return random.choice(GREETINGS_NIGHT)


def create_tray_icon() -> Image.Image:
    """Desenha o icone minimalista roxo do nucleo J.A.R.B.A.S. (64x64)."""
    img = Image.new("RGBA", (64, 64), (6, 5, 10, 255))
    draw = ImageDraw.Draw(img)
    # Anel externo roxo
    draw.ellipse((6, 6, 58, 58), outline=(126, 34, 206, 255), width=3)
    # Anel interno brilhante
    draw.ellipse((15, 15, 49, 49), outline=(192, 132, 252, 255), width=3)
    # Nucleo central
    draw.ellipse((25, 25, 39, 39), fill=(168, 85, 247, 255))
    return img


class JarbasTrayApp:
    def __init__(self):
        self.backend_proc: subprocess.Popen | None = None
        self.clap_enabled = True
        self.open_on_clap = True
        self.stop_event = threading.Event()
        self.speaking_lock = threading.Lock()
        self.icon: pystray.Icon | None = None

    def is_backend_online(self) -> bool:
        try:
            r = httpx.get(f"{API_BASE}/api/health", timeout=1.5)
            return r.status_code == 200
        except Exception:
            return False

    def ensure_backend(self) -> None:
        if self.is_backend_online():
            return
        if not os.path.exists(UVICORN_EXE):
            return
        creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        self.backend_proc = subprocess.Popen(
            [UVICORN_EXE, "main:app", "--host", "127.0.0.1", "--port", "8000"],
            cwd=BACKEND_DIR,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=creation_flags,
        )
        for _ in range(30):
            if self.is_backend_online():
                break
            time.sleep(0.4)

    def speak_text(self, text: str) -> None:
        """Sintetiza via Kokoro-82M (/api/voice/tts) e reproduz direto no dispositivo de audio."""
        if not self.speaking_lock.acquire(blocking=False):
            return
        try:
            r = httpx.post(
                f"{API_BASE}/api/voice/tts",
                json={"text": text, "voice": VOICE_PRESET},
                timeout=25.0,
            )
            if r.status_code != 200:
                return
            data, samplerate = sf.read(io.BytesIO(r.content), dtype="float32")
            sd.play(data, samplerate)
            sd.wait()
        except Exception:
            pass
        finally:
            self.speaking_lock.release()

    def on_double_clap(self) -> None:
        greeting = pick_greeting()
        if self.open_on_clap:
            webbrowser.open(f"{API_BASE}/chat")
        threading.Thread(target=self.speak_text, args=(greeting,), daemon=True).start()

    def clap_listener_loop(self) -> None:
        """
        Detector leve de duas palminhas (Double-Clap) usando piso de ruido adaptativo (EMA).
        Consome < 1% CPU e 0 MB de VRAM.
        """
        sample_rate = 16000
        block_size = 480  # 30 ms
        ema_rms = 0.015
        last_clap_ts = 0.0
        first_clap_ts = 0.0
        cooldown_until = 0.0

        def audio_callback(indata, frames, time_info, status):
            nonlocal ema_rms, last_clap_ts, first_clap_ts, cooldown_until
            if not self.clap_enabled or self.stop_event.is_set():
                return

            now = time.monotonic()
            if now < cooldown_until or self.speaking_lock.locked():
                return

            mono = indata[:, 0]
            rms = float(np.sqrt(np.mean(mono * mono)))
            peak = float(np.max(np.abs(mono)))

            # Atualiza piso de ruido lentamente
            ema_rms = ema_rms * 0.96 + rms * 0.04

            # Palma = pico impulsivo forte + razao pico/rms alta (diferencia de fala continua)
            threshold = max(0.18, ema_rms * 5.2)
            crest = peak / (rms + 1e-6)
            is_clap = peak > threshold and crest > 2.4 and (now - last_clap_ts) > 0.14

            if is_clap:
                last_clap_ts = now
                if first_clap_ts > 0.0 and 0.15 <= (now - first_clap_ts) <= 0.72:
                    # Duas palminhas detectadas!
                    first_clap_ts = 0.0
                    cooldown_until = now + 4.0
                    threading.Thread(target=self.on_double_clap, daemon=True).start()
                else:
                    first_clap_ts = now

            # Reseta se passou tempo demais desde a primeira palma
            if first_clap_ts > 0.0 and (now - first_clap_ts) > 0.75:
                first_clap_ts = 0.0

        while not self.stop_event.is_set():
            try:
                with sd.InputStream(
                    samplerate=sample_rate,
                    channels=1,
                    blocksize=block_size,
                    dtype="float32",
                    callback=audio_callback,
                ):
                    while not self.stop_event.is_set():
                        time.sleep(0.25)
            except Exception:
                # Se o microfone desconectar ou falhar, tenta novamente em 5s
                time.sleep(5.0)

    def toggle_clap(self, icon, item) -> None:
        self.clap_enabled = not self.clap_enabled
        icon.update_menu()

    def toggle_open_on_clap(self, icon, item) -> None:
        self.open_on_clap = not self.open_on_clap
        icon.update_menu()

    def open_ui(self, icon=None, item=None) -> None:
        webbrowser.open(f"{API_BASE}/chat")

    def test_greeting(self, icon=None, item=None) -> None:
        threading.Thread(target=self.speak_text, args=(pick_greeting(),), daemon=True).start()

    def quit_app(self, icon, item) -> None:
        self.stop_event.set()
        if self.backend_proc and self.backend_proc.poll() is None:
            self.backend_proc.terminate()
        icon.stop()

    def run(self) -> None:
        self.ensure_backend()

        # Inicia detector de duas palminhas em segundo plano
        threading.Thread(target=self.clap_listener_loop, daemon=True).start()

        # Saudacao sutil ao ligar o sistema (aguarda 1.5s para estabilizar)
        def boot_greet():
            time.sleep(1.5)
            if self.is_backend_online():
                self.speak_text(pick_greeting())

        threading.Thread(target=boot_greet, daemon=True).start()

        menu = pystray.Menu(
            pystray.MenuItem("Abrir J.A.R.B.A.S.", self.open_ui, default=True),
            pystray.MenuItem("Testar Saudação", self.test_greeting),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem(
                "Ativar por Duas Palminhas",
                self.toggle_clap,
                checked=lambda item: self.clap_enabled,
            ),
            pystray.MenuItem(
                "Abrir janela ao bater palmas",
                self.toggle_open_on_clap,
                checked=lambda item: self.open_on_clap,
            ),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Sair do J.A.R.B.A.S.", self.quit_app),
        )

        self.icon = pystray.Icon(
            "JARBAS",
            create_tray_icon(),
            "J.A.R.B.A.S. — Online (Duas Palminhas Ativo)",
            menu,
        )
        self.icon.run()


if __name__ == "__main__":
    app = JarbasTrayApp()
    app.run()
