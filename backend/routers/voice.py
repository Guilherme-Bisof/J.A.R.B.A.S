import json
import os
import re
import subprocess
import tempfile
import threading
from typing import Optional
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

router = APIRouter()

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VENV_VOICE_PY = os.path.join(BACKEND_DIR, "venv_voice", "Scripts", "python.exe")
KOKORO_WORKER = os.path.join(BACKEND_DIR, "core", "kokoro_worker.py")
KOKORO_MODEL = os.path.join(BACKEND_DIR, "data", "voices", "kokoro", "kokoro-v1.0.onnx")
KOKORO_VOICES = os.path.join(BACKEND_DIR, "data", "voices", "kokoro", "voices-v1.0.bin")

PIPER_EXE = os.path.join(BACKEND_DIR, "bin", "piper", "piper.exe")
VOICES_DIR = os.path.join(BACKEND_DIR, "data", "voices")

KOKORO_CATALOG = {
    "jarbas": "J.A.R.B.A.S. (Barítono RP + PT-BR)",
    "george": "George (Barítono Britânico RP)",
    "lewis": "Lewis (Barítono Quente)",
    "alex": "Alex (PT-BR Suave)",
}

PIPER_CATALOG = {
    "cadu": {
        "file": "pt_BR-cadu-medium.onnx",
        "label": "Cadu (Piper Offline)",
        "length_scale": 1.08,
        "noise_scale": 0.52,
        "noise_w": 0.65,
    },
    "jeff": {
        "file": "pt_BR-jeff-medium.onnx",
        "label": "Jeff (Piper Offline)",
        "length_scale": 1.06,
        "noise_scale": 0.55,
        "noise_w": 0.65,
    },
}

_kokoro_lock = threading.Lock()
_kokoro_proc: Optional[subprocess.Popen] = None


class TTSRequest(BaseModel):
    text: str
    voice: str = "jarbas"
    speed: Optional[float] = None


def clean_markdown_for_tts(md: str) -> str:
    text = re.sub(r"```[\s\S]*?```", " bloco de código omitido. ", md)
    text = re.sub(r"`([^`]+)`", r"\1", text)
    text = re.sub(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]", lambda m: m.group(2) or m.group(1), text)
    text = re.sub(r"!\[.*?\]\(.*?\)", "", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"^#{1,6}\s+", "", text, flags=re.MULTILINE)
    text = re.sub(r"[*_~>|]", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:2500]


def _kokoro_available() -> bool:
    return (
        os.path.exists(VENV_VOICE_PY)
        and os.path.exists(KOKORO_WORKER)
        and os.path.exists(KOKORO_MODEL)
        and os.path.exists(KOKORO_VOICES)
    )


def _get_kokoro_proc() -> subprocess.Popen:
    global _kokoro_proc
    if _kokoro_proc is not None and _kokoro_proc.poll() is None:
        return _kokoro_proc

    proc = subprocess.Popen(
        [VENV_VOICE_PY, KOKORO_WORKER],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        bufsize=1,
    )
    ready_line = proc.stdout.readline() if proc.stdout else ""
    if not ready_line or '"ready": true' not in ready_line:
        err = proc.stderr.read() if proc.stderr else ""
        proc.kill()
        raise RuntimeError(f"Kokoro worker falhou ao inicializar: {err}")

    _kokoro_proc = proc
    return proc


def _synthesize_kokoro(text: str, voice: str, speed: Optional[float]) -> bytes:
    tmp_wav = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
            tmp_wav = tf.name

        with _kokoro_lock:
            proc = _get_kokoro_proc()
            assert proc.stdin and proc.stdout
            payload = {"text": text, "voice": voice, "output_file": tmp_wav}
            if speed is not None:
                payload["speed"] = speed
            proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
            proc.stdin.flush()

            resp_line = proc.stdout.readline()
            if not resp_line:
                raise RuntimeError("Kokoro worker encerrou inesperadamente.")
            resp = json.loads(resp_line)
            if not resp.get("ok"):
                raise RuntimeError(resp.get("error", "Erro desconhecido no Kokoro"))

        with open(tmp_wav, "rb") as f:
            return f.read()
    finally:
        if tmp_wav and os.path.exists(tmp_wav):
            try:
                os.remove(tmp_wav)
            except OSError:
                pass


def _synthesize_piper(text: str, voice: str) -> bytes:
    cfg = PIPER_CATALOG.get(voice) or PIPER_CATALOG["cadu"]
    model_path = os.path.join(VOICES_DIR, cfg["file"])
    if not os.path.exists(PIPER_EXE) or not os.path.exists(model_path):
        raise RuntimeError("Piper TTS fallback indisponível.")

    tmp_wav = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
            tmp_wav = tf.name

        proc = subprocess.run(
            [
                PIPER_EXE,
                "--model",
                model_path,
                "--length_scale",
                str(cfg["length_scale"]),
                "--noise_scale",
                str(cfg["noise_scale"]),
                "--noise_w",
                str(cfg["noise_w"]),
                "--sentence_silence",
                "0.32",
                "--output_file",
                tmp_wav,
            ],
            input=(text + "\n").encode("utf-8"),
            cwd=os.path.dirname(PIPER_EXE),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=30,
        )
        if proc.returncode != 0 or not os.path.exists(tmp_wav):
            raise RuntimeError(proc.stderr.decode("utf-8", errors="ignore"))

        with open(tmp_wav, "rb") as f:
            return f.read()
    finally:
        if tmp_wav and os.path.exists(tmp_wav):
            try:
                os.remove(tmp_wav)
            except OSError:
                pass


@router.get("/status")
def voice_status():
    """Retorna motores de voz locais (Kokoro-82M primario + Piper fallback)."""
    kokoro_ok = _kokoro_available()
    available = []
    if kokoro_ok:
        for k, label in KOKORO_CATALOG.items():
            available.append({"id": k, "label": label, "engine": "kokoro-82m"})
    for k, cfg in PIPER_CATALOG.items():
        if os.path.exists(os.path.join(VOICES_DIR, cfg["file"])):
            available.append({"id": k, "label": cfg["label"], "engine": "piper"})

    return {
        "kokoro_installed": kokoro_ok,
        "piper_installed": os.path.exists(PIPER_EXE),
        "default_voice": "jarbas" if kokoro_ok else "cadu",
        "available_voices": available,
        "mode": "100% local offline",
    }


@router.post("/tts")
def synthesize_speech(req: TTSRequest):
    """
    Gera audio WAV 100% local e offline.
    Usa Kokoro-82M (baritono neural suave) por padrao e Piper como fallback.
    """
    cleaned = clean_markdown_for_tts(req.text)
    if not cleaned:
        raise HTTPException(status_code=400, detail="Texto vazio para síntese de voz.")

    try:
        if req.voice in KOKORO_CATALOG and _kokoro_available():
            wav_bytes = _synthesize_kokoro(cleaned, req.voice, req.speed)
        else:
            wav_bytes = _synthesize_piper(cleaned, req.voice)

        if len(wav_bytes) < 64:
            raise RuntimeError("Áudio WAV gerado está vazio.")

        return Response(
            content=wav_bytes,
            media_type="audio/wav",
            headers={"Cache-Control": "no-store"},
        )
    except Exception as e:
        # Fallback automatico para Piper se Kokoro falhar
        try:
            wav_bytes = _synthesize_piper(cleaned, "cadu")
            return Response(
                content=wav_bytes,
                media_type="audio/wav",
                headers={"Cache-Control": "no-store"},
            )
        except Exception:
            raise HTTPException(status_code=500, detail=f"Erro no TTS local: {str(e)}")
