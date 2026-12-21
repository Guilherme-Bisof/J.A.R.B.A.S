"""
Worker persistente faster-whisper (roda em backend/venv_voice com Python 3.12).
Mantem o modelo int8 em CPU (0 MB VRAM, ~250 MB RAM) carregado em memoria
e responde transcricoes JSON-line via stdin/stdout.
"""
import json
import os
import sys

from faster_whisper import WhisperModel

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WHISPER_CACHE_DIR = os.path.join(BACKEND_DIR, "data", "voices", "whisper")
os.makedirs(WHISPER_CACHE_DIR, exist_ok=True)

MODEL_SIZE = os.environ.get("JARBAS_WHISPER_MODEL", "base")


def main():
    model = WhisperModel(
        MODEL_SIZE,
        device="cpu",
        compute_type="int8",
        download_root=WHISPER_CACHE_DIR,
    )
    sys.stdout.write(json.dumps({"ready": True, "model": MODEL_SIZE}) + "\n")
    sys.stdout.flush()

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            audio_file = req["audio_file"]
            language = req.get("language", "pt")

            segments, info = model.transcribe(
                audio_file,
                language=language,
                beam_size=1,
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 400},
            )
            text = " ".join(seg.text.strip() for seg in segments if seg.text).strip()
            sys.stdout.write(
                json.dumps(
                    {
                        "ok": True,
                        "text": text,
                        "language": getattr(info, "language", language),
                    },
                    ensure_ascii=False,
                )
                + "\n"
            )
            sys.stdout.flush()
        except Exception as e:
            sys.stdout.write(json.dumps({"ok": False, "error": str(e)}) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
