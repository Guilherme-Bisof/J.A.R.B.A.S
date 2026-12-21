"""
J.A.R.B.A.S. - Daemon de Bandeja do Windows (System Tray) + Detector de Duas Palminhas.
- Garante instancia unica via Windows Named Mutex (evita vozes duplicadas).
- Inicia o backend FastAPI silenciosamente na porta 8000 (se ainda nao estiver rodando).
- Detecta duas palmas consecutivas com filtro passa-alta (< 1% CPU, 0 VRAM),
  bloqueia eco pos-fala (2.5s) e cumprimenta sem sobrepor audio.
"""
import ctypes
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
MUTEX_NAME = "Global\\JARBAS_TRAY_SINGLE_INSTANCE_V1"
ERROR_ALREADY_EXISTS = 183


def acquire_single_instance_mutex():
    """Retorna handle do mutex do Windows ou None se ja existir outra instancia rodando."""
    if os.name != "nt":
        return True
    kernel32 = ctypes.windll.kernel32
    handle = kernel32.CreateMutexW(None, False, MUTEX_NAME)
    if not handle:
        return None
    if kernel32.GetLastError() == ERROR_ALREADY_EXISTS:
        kernel32.CloseHandle(handle)
        return None
    return handle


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
    "Bom dia, senhor. Sistemas online. O que vamos construir hoje?",
    "Bom dia, senhor. Nucleo local pronto. Por onde comecamos?",
]
GREETINGS_AFTERNOON = [
    "Boa tarde, senhor. Como estamos? Todos os sistemas prontos.",
    "Boa tarde, senhor. Cofre local online. Qual e a missao agora?",
]
GREETINGS_NIGHT = [
    "Boa noite, senhor. Trabalhando ate tarde novamente? Estou pronto para ajudar.",
    "Boa noite, senhor. Sistemas em operacao silenciosa. O que vamos fazer agora?",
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
    draw.ellipse((6, 6, 58, 58), outline=(126, 34, 206, 255), width=3)
    draw.ellipse((15, 15, 49, 49), outline=(192, 132, 252, 255), width=3)
    draw.ellipse((25, 25, 39, 39), fill=(168, 85, 247, 255))
    return img


class JarbasTrayApp:
    def __init__(self):
        self.backend_proc: subprocess.Popen | None = None
        self.clap_enabled = True
        self.open_on_clap = True
        self.voice_preset = "jarbas_br"  # "jarbas_br" / "antonio_grave" (Neural PT-BR) ou "jarbas"/"cadu" (Offline)
        self.stop_event = threading.Event()
        self.speaking_lock = threading.Lock()
        self.post_speech_cooldown_until = 0.0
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
        for _ in range(40):
            if self.is_backend_online():
                break
            time.sleep(0.4)

    def speak_text(self, text: str) -> None:
        """Sintetiza via /api/voice/tts e reproduz sem sobrepor audio nem acionar eco."""
        if not self.speaking_lock.acquire(blocking=False):
            return
        try:
            r = httpx.post(
                f"{API_BASE}/api/voice/tts",
                json={"text": text, "voice": self.voice_preset},
                timeout=60.0,
            )
            if r.status_code != 200:
                return
            data, samplerate = sf.read(io.BytesIO(r.content), dtype="float32")
            sd.stop()
            sd.play(data, samplerate)
            sd.wait()
        except Exception:
            pass
        finally:
            # Bloqueia deteccao por 2.5s apos terminar de falar para ignorar eco das caixas
            self.post_speech_cooldown_until = time.monotonic() + 2.5
            self.speaking_lock.release()

    def on_double_clap(self) -> None:
        greeting = pick_greeting()
        if self.open_on_clap:
            # Abre direto em uma sessao de voz hands-free (aguarda 4.2s para a saudacao terminar)
            webbrowser.open(f"{API_BASE}/chat?voice=1&delay=4200")
        threading.Thread(target=self.speak_text, args=(greeting,), daemon=True).start()

    def clap_listener_loop(self) -> None:
        """
        Detector de duas palminhas (Double-Clap) com filtro passa-alta (~1 kHz)
        e piso de ruido adaptativo (EMA). Ignora fala, mesa e eco do proprio audio.
        """
        sample_rate = 16000
        block_size = 480  # 30 ms
        ema_rms = 0.012
        last_clap_ts = 0.0
        first_clap_ts = 0.0
        cooldown_until = 0.0
        hp_alpha = 0.72
        prev_x = 0.0
        prev_y = 0.0

        def audio_callback(indata, frames, time_info, status):
            nonlocal ema_rms, last_clap_ts, first_clap_ts, cooldown_until, prev_x, prev_y
            if not self.clap_enabled or self.stop_event.is_set():
                return

            now = time.monotonic()
            if (
                now < cooldown_until
                or now < self.post_speech_cooldown_until
                or self.speaking_lock.locked()
            ):
                first_clap_ts = 0.0
                return

            mono = indata[:, 0]
            # Filtro passa-alta simples (remove graves < ~1 kHz: mesa, passos, voz grave)
            hp = np.empty_like(mono)
            x_prev = prev_x
            y_prev = prev_y
            for i in range(len(mono)):
                xi = float(mono[i])
                yi = hp_alpha * (y_prev + xi - x_prev)
                hp[i] = yi
                x_prev = xi
                y_prev = yi
            prev_x = x_prev
            prev_y = y_prev

            rms = float(np.sqrt(np.mean(hp * hp)))
            peak = float(np.max(np.abs(hp)))

            ema_rms = ema_rms * 0.97 + rms * 0.03

            # Palma real: impulso agudo forte + crest factor alto
            threshold = max(0.26, ema_rms * 6.0)
            crest = peak / (rms + 1e-6)
            is_clap = peak > threshold and crest > 3.2 and (now - last_clap_ts) > 0.16

            if is_clap:
                last_clap_ts = now
                if first_clap_ts > 0.0 and 0.18 <= (now - first_clap_ts) <= 0.75:
                    first_clap_ts = 0.0
                    cooldown_until = now + 5.0
                    threading.Thread(target=self.on_double_clap, daemon=True).start()
                else:
                    first_clap_ts = now

            if first_clap_ts > 0.0 and (now - first_clap_ts) > 0.78:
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
                time.sleep(5.0)

    def toggle_clap(self, icon, item) -> None:
        self.clap_enabled = not self.clap_enabled
        icon.update_menu()

    def toggle_open_on_clap(self, icon, item) -> None:
        self.open_on_clap = not self.open_on_clap
        icon.update_menu()

    def set_voice_jarbas_br(self, icon, item) -> None:
        self.voice_preset = "jarbas_br"
        icon.update_menu()

    def set_voice_grave(self, icon, item) -> None:
        self.voice_preset = "antonio_grave"
        icon.update_menu()

    def set_voice_jarbas(self, icon, item) -> None:
        self.voice_preset = "jarbas"
        icon.update_menu()

    def set_voice_cadu(self, icon, item) -> None:
        self.voice_preset = "cadu"
        icon.update_menu()

    def open_ui(self, icon=None, item=None) -> None:
        webbrowser.open(f"{API_BASE}/chat")

    def test_greeting(self, icon=None, item=None) -> None:
        threading.Thread(target=self.speak_text, args=(pick_greeting(),), daemon=True).start()

    def quit_app(self, icon, item) -> None:
        self.stop_event.set()
        try:
            sd.stop()
        except Exception:
            pass
        if self.backend_proc and self.backend_proc.poll() is None:
            self.backend_proc.terminate()
        icon.stop()

    def run(self) -> None:
        self.ensure_backend()

        threading.Thread(target=self.clap_listener_loop, daemon=True).start()

        # Aguarda 4.5s para o subsistema de audio do Windows estabilizar no boot
        def boot_greet():
            time.sleep(4.5)
            if not self.stop_event.is_set() and self.is_backend_online():
                self.speak_text(pick_greeting())

        threading.Thread(target=boot_greet, daemon=True).start()

        menu = pystray.Menu(
            pystray.MenuItem("Abrir J.A.R.B.A.S.", self.open_ui, default=True),
            pystray.MenuItem("Testar Saudacao", self.test_greeting),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem(
                "Voz: J.A.R.B.A.S. BR (Baritono Calmo)",
                self.set_voice_jarbas_br,
                checked=lambda item: self.voice_preset == "jarbas_br",
                radio=True,
            ),
            pystray.MenuItem(
                "Voz: J.A.R.B.A.S. Grave Profundo",
                self.set_voice_grave,
                checked=lambda item: self.voice_preset == "antonio_grave",
                radio=True,
            ),
            pystray.MenuItem(
                "Voz: Offline Kokoro PT-BR",
                self.set_voice_jarbas,
                checked=lambda item: self.voice_preset == "jarbas",
                radio=True,
            ),
            pystray.MenuItem(
                "Voz: Offline Piper (Cadu)",
                self.set_voice_cadu,
                checked=lambda item: self.voice_preset == "cadu",
                radio=True,
            ),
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
            "J.A.R.B.A.S. - Online (Duas Palminhas Ativo)",
            menu,
        )
        self.icon.run()


if __name__ == "__main__":
    _mutex_handle = acquire_single_instance_mutex()
    if not _mutex_handle:
        sys.exit(0)
    app = JarbasTrayApp()
    app.run()
