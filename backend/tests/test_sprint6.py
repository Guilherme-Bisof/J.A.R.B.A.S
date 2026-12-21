import io
import os
import sys
import wave

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import main  # noqa: E402
from routers import voice as voice_router  # noqa: E402


def _make_silent_wav(duration_s: float = 0.5, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(b"\x00\x00" * int(sample_rate * duration_s))
    return buf.getvalue()


def test_voice_status_and_offline_stt_endpoint(monkeypatch):
    with TestClient(main.app) as c:
        st = c.get("/api/voice/status")
        assert st.status_code == 200
        data = st.json()
        assert data["stt_installed"] is True
        assert data["stt_engine"] == "faster-whisper"
        assert data["default_voice"] in ("jarbas_br", "jarbas", "cadu")

        # Audio muito curto -> retorna texto vazio sem erro
        empty_res = c.post(
            "/api/voice/stt",
            files={"file": ("tiny.webm", b"0" * 32, "audio/webm")},
            data={"language": "pt"},
        )
        assert empty_res.status_code == 200
        assert empty_res.json()["text"] == ""

        # Mock rapido do worker Whisper para validar pipeline completo de upload/transcricao
        monkeypatch.setattr(
            voice_router,
            "_transcribe_whisper",
            lambda path, lang="pt": "Jarbas, abra meus projetos.",
        )
        wav_bytes = _make_silent_wav(0.5)
        stt_res = c.post(
            "/api/voice/stt",
            files={"file": ("cmd.wav", wav_bytes, "audio/wav")},
            data={"language": "pt"},
        )
        assert stt_res.status_code == 200, stt_res.text
        assert stt_res.json()["text"] == "Jarbas, abra meus projetos."
        assert stt_res.json()["engine"] == "faster-whisper"
