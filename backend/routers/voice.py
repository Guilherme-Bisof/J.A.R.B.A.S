import os
import re
import subprocess
import tempfile
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

router = APIRouter()

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PIPER_EXE = os.path.join(BACKEND_DIR, "bin", "piper", "piper.exe")
VOICE_MODEL = os.path.join(BACKEND_DIR, "data", "voices", "pt_BR-faber-medium.onnx")


class TTSRequest(BaseModel):
    text: str
    length_scale: float = 0.96  # ligeiramente mais fluido/dinamico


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


@router.get("/status")
def voice_status():
    """Retorna se o motor neural local Piper TTS esta instalado e pronto."""
    return {
        "piper_installed": os.path.exists(PIPER_EXE),
        "voice_installed": os.path.exists(VOICE_MODEL),
        "voice": "pt_BR-faber-medium",
        "mode": "100% local offline",
    }


@router.post("/tts")
def synthesize_speech(req: TTSRequest):
    """
    Gera audio WAV 100% local e offline usando Piper TTS (pt_BR-faber-medium).
    """
    cleaned = clean_markdown_for_tts(req.text)
    if not cleaned:
        raise HTTPException(status_code=400, detail="Texto vazio para síntese de voz.")

    if not os.path.exists(PIPER_EXE) or not os.path.exists(VOICE_MODEL):
        raise HTTPException(
            status_code=503,
            detail="Piper TTS local ou modelo pt_BR-faber-medium não encontrado.",
        )

    tmp_wav = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
            tmp_wav = tf.name

        proc = subprocess.run(
            [
                PIPER_EXE,
                "--model",
                VOICE_MODEL,
                "--length_scale",
                str(req.length_scale),
                "--output_file",
                tmp_wav,
            ],
            input=(cleaned + "\n").encode("utf-8"),
            cwd=os.path.dirname(PIPER_EXE),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=30,
        )
        if proc.returncode != 0 or not os.path.exists(tmp_wav):
            err = proc.stderr.decode("utf-8", errors="ignore")
            raise RuntimeError(f"Piper falhou (code {proc.returncode}): {err}")

        with open(tmp_wav, "rb") as f:
            wav_bytes = f.read()

        if len(wav_bytes) < 64:
            raise RuntimeError("Áudio WAV gerado está vazio.")

        return Response(
            content=wav_bytes,
            media_type="audio/wav",
            headers={"Cache-Control": "no-store"},
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Erro no Piper TTS local: {str(e)}")
    finally:
        if tmp_wav and os.path.exists(tmp_wav):
            try:
                os.remove(tmp_wav)
            except OSError:
                pass
