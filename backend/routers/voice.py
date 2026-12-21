import asyncio
import json
import os
import re
import subprocess
import tempfile
import threading
from typing import Optional
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel

try:
    import edge_tts
except ImportError:
    edge_tts = None

router = APIRouter()

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VENV_VOICE_PY = os.path.join(BACKEND_DIR, "venv_voice", "Scripts", "python.exe")
KOKORO_WORKER = os.path.join(BACKEND_DIR, "core", "kokoro_worker.py")
WHISPER_WORKER = os.path.join(BACKEND_DIR, "core", "whisper_worker.py")
KOKORO_MODEL = os.path.join(BACKEND_DIR, "data", "voices", "kokoro", "kokoro-v1.0.onnx")
KOKORO_VOICES = os.path.join(BACKEND_DIR, "data", "voices", "kokoro", "voices-v1.0.bin")

PIPER_EXE = os.path.join(BACKEND_DIR, "bin", "piper", "piper.exe")
VOICES_DIR = os.path.join(BACKEND_DIR, "data", "voices")

# Vozes neurais PT-BR de alta naturalidade (0 MB VRAM, com fallback offline automatico)
NEURAL_CATALOG = {
    "jarbas_br": {
        "voice": "pt-BR-AntonioNeural",
        "pitch": "-10Hz",
        "rate": "-6%",
        "label": "J.A.R.B.A.S. BR (Barítono Calmo — Neural)",
    },
    "antonio_grave": {
        "voice": "pt-BR-AntonioNeural",
        "pitch": "-15Hz",
        "rate": "-8%",
        "label": "J.A.R.B.A.S. Grave Profundo (Neural)",
    },
    "antonio": {
        "voice": "pt-BR-AntonioNeural",
        "pitch": "+0Hz",
        "rate": "+0%",
        "label": "Antonio Natural PT-BR (Neural)",
    },
}

KOKORO_CATALOG = {
    "jarbas": "J.A.R.B.A.S. Offline (Kokoro PT-BR)",
    "alex": "Alex Offline (Kokoro PT-BR)",
    "george": "George Offline (Kokoro Britânico)",
    "lewis": "Lewis Offline (Kokoro Barítono)",
}

PIPER_CATALOG = {
    "cadu": {
        "file": "pt_BR-cadu-medium.onnx",
        "label": "Cadu Offline (Piper PT-BR)",
        "length_scale": 1.08,
        "noise_scale": 0.52,
        "noise_w": 0.65,
    },
    "jeff": {
        "file": "pt_BR-jeff-medium.onnx",
        "label": "Jeff Offline (Piper PT-BR)",
        "length_scale": 1.06,
        "noise_scale": 0.55,
        "noise_w": 0.65,
    },
}

_kokoro_lock = threading.Lock()
_kokoro_proc: Optional[subprocess.Popen] = None
_whisper_lock = threading.Lock()
_whisper_proc: Optional[subprocess.Popen] = None


class TTSRequest(BaseModel):
    text: str
    voice: str = "jarbas_br"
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


async def _synthesize_edge_neural(text: str, preset_key: str) -> bytes:
    if edge_tts is None:
        raise RuntimeError("edge-tts não instalado.")
    cfg = NEURAL_CATALOG.get(preset_key) or NEURAL_CATALOG["jarbas_br"]
    comm = edge_tts.Communicate(
        text,
        cfg["voice"],
        rate=cfg["rate"],
        pitch=cfg["pitch"],
    )
    buf = bytearray()
    async for chunk in comm.stream():
        if chunk.get("type") == "audio":
            buf.extend(chunk["data"])
    if len(buf) < 64:
        raise RuntimeError("Áudio MP3 retornado pelo motor neural está vazio.")
    return bytes(buf)


def _get_kokoro_proc() -> subprocess.Popen:
    global _kokoro_proc
    if _kokoro_proc is not None and _kokoro_proc.poll() is None:
        return _kokoro_proc

    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.Popen(
        [VENV_VOICE_PY, KOKORO_WORKER],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        bufsize=1,
        creationflags=creation_flags,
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

        creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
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
            creationflags=creation_flags,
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


def _whisper_available() -> bool:
    return os.path.exists(VENV_VOICE_PY) and os.path.exists(WHISPER_WORKER)


def _get_whisper_proc() -> subprocess.Popen:
    global _whisper_proc
    if _whisper_proc is not None and _whisper_proc.poll() is None:
        return _whisper_proc

    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.Popen(
        [VENV_VOICE_PY, WHISPER_WORKER],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        bufsize=1,
        creationflags=creation_flags,
    )
    ready_line = proc.stdout.readline() if proc.stdout else ""
    if not ready_line or '"ready": true' not in ready_line:
        err = proc.stderr.read() if proc.stderr else ""
        proc.kill()
        raise RuntimeError(f"Whisper worker falhou ao inicializar: {err}")

    _whisper_proc = proc
    return proc


def _transcribe_whisper(audio_path: str, language: str = "pt") -> str:
    with _whisper_lock:
        proc = _get_whisper_proc()
        assert proc.stdin and proc.stdout
        payload = {"audio_file": audio_path, "language": language}
        proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
        proc.stdin.flush()

        resp_line = proc.stdout.readline()
        if not resp_line:
            raise RuntimeError("Whisper worker encerrou inesperadamente.")
        resp = json.loads(resp_line)
        if not resp.get("ok"):
            raise RuntimeError(resp.get("error", "Erro desconhecido no Whisper"))
        return str(resp.get("text") or "").strip()


@router.get("/status")
def voice_status():
    """Retorna motores de voz disponiveis (Hibrido TTS + Whisper Offline STT)."""
    neural_ok = edge_tts is not None
    kokoro_ok = _kokoro_available()
    stt_ok = _whisper_available()
    available = []

    if neural_ok:
        for k, cfg in NEURAL_CATALOG.items():
            available.append({"id": k, "label": cfg["label"], "engine": "edge-neural"})
    if kokoro_ok:
        for k, label in KOKORO_CATALOG.items():
            available.append({"id": k, "label": label, "engine": "kokoro-82m"})
    for k, cfg in PIPER_CATALOG.items():
        if os.path.exists(os.path.join(VOICES_DIR, cfg["file"])):
            available.append({"id": k, "label": cfg["label"], "engine": "piper"})

    default_voice = "jarbas_br" if neural_ok else ("jarbas" if kokoro_ok else "cadu")
    return {
        "neural_installed": neural_ok,
        "kokoro_installed": kokoro_ok,
        "piper_installed": os.path.exists(PIPER_EXE),
        "stt_installed": stt_ok,
        "stt_engine": "faster-whisper" if stt_ok else "none",
        "default_voice": default_voice,
        "available_voices": available,
        "mode": "hybrid TTS + 100% offline STT (faster-whisper)",
    }


@router.post("/stt")
async def transcribe_speech(
    file: UploadFile = File(...),
    language: str = Form("pt"),
):
    """
    Transcreve audio (webm/ogg/wav/mp3) 100% offline via faster-whisper int8 em CPU (0 MB VRAM).
    Funciona em qualquer navegador (Brave, Chrome, Edge, PyWebView) sem erro de rede.
    """
    if not _whisper_available():
        raise HTTPException(status_code=503, detail="Motor Whisper offline não instalado.")

    raw = await file.read()
    if len(raw) < 256:
        return {"text": "", "engine": "faster-whisper"}

    _, ext = os.path.splitext(file.filename or "audio.webm")
    if not ext or len(ext) > 6:
        ext = ".webm"

    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tf:
            tf.write(raw)
            tmp_path = tf.name

        text = await asyncio.to_thread(_transcribe_whisper, tmp_path, language)
        return {"text": text, "engine": "faster-whisper"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Erro na transcrição offline: {str(e)}")
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


@router.post("/tts")
async def synthesize_speech(req: TTSRequest):
    """
    Gera audio em modo hibrido (0 MB VRAM):
    1. Vozes neurais PT-BR (baritono calmo, estilo dublagem) com timeout curto de 8s.
    2. Fallback automatico 100% offline (Kokoro-82M -> Piper Cadu) se estiver sem internet.
    """
    cleaned = clean_markdown_for_tts(req.text)
    if not cleaned:
        raise HTTPException(status_code=400, detail="Texto vazio para síntese de voz.")

    # 1. Tenta motor Neural PT-BR quando selecionado
    if req.voice in NEURAL_CATALOG and edge_tts is not None:
        try:
            mp3_bytes = await asyncio.wait_for(
                _synthesize_edge_neural(cleaned, req.voice),
                timeout=8.0,
            )
            return Response(
                content=mp3_bytes,
                media_type="audio/mpeg",
                headers={"Cache-Control": "no-store", "X-Voice-Engine": "edge-neural"},
            )
        except Exception:
            # Sem internet ou timeout -> cai automaticamente para offline local
            pass

    # 2. Motor offline local (Kokoro-82M -> Piper)
    try:
        if req.voice in KOKORO_CATALOG and _kokoro_available():
            wav_bytes = await asyncio.to_thread(_synthesize_kokoro, cleaned, req.voice, req.speed)
            engine = "kokoro-82m"
        elif req.voice in PIPER_CATALOG:
            wav_bytes = await asyncio.to_thread(_synthesize_piper, cleaned, req.voice)
            engine = "piper"
        elif _kokoro_available():
            wav_bytes = await asyncio.to_thread(_synthesize_kokoro, cleaned, "jarbas", req.speed)
            engine = "kokoro-82m"
        else:
            wav_bytes = await asyncio.to_thread(_synthesize_piper, cleaned, "cadu")
            engine = "piper"

        if len(wav_bytes) < 64:
            raise RuntimeError("Áudio WAV gerado está vazio.")

        return Response(
            content=wav_bytes,
            media_type="audio/wav",
            headers={"Cache-Control": "no-store", "X-Voice-Engine": engine},
        )
    except Exception as e:
        try:
            wav_bytes = await asyncio.to_thread(_synthesize_piper, cleaned, "cadu")
            return Response(
                content=wav_bytes,
                media_type="audio/wav",
                headers={"Cache-Control": "no-store", "X-Voice-Engine": "piper"},
            )
        except Exception:
            raise HTTPException(status_code=500, detail=f"Erro no TTS: {str(e)}")
