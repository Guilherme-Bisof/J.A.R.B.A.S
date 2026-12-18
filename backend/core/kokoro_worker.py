"""
Worker persistente Kokoro-82M (roda em backend/venv_voice com Python 3.12).
Mantem kokoro-v1.0.onnx carregado em memoria e responde requisicoes JSON-line via stdin/stdout.
"""
import json
import os
import sys
import soundfile as sf
from kokoro_onnx import Kokoro

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KOKORO_DIR = os.path.join(BACKEND_DIR, "data", "voices", "kokoro")
MODEL_PATH = os.path.join(KOKORO_DIR, "kokoro-v1.0.onnx")
VOICES_PATH = os.path.join(KOKORO_DIR, "voices-v1.0.bin")

VOICE_PRESETS = {
    # Assinatura J.A.R.B.A.S.: mistura portugues suave (pm_alex) + baritono britanico RP (bm_george)
    "jarbas": {"blend": [("pm_alex", 0.55), ("bm_george", 0.45)], "lang": "pt-br", "speed": 0.92},
    "george": {"voice": "bm_george", "lang": "pt-br", "speed": 0.90},
    "lewis": {"voice": "bm_lewis", "lang": "pt-br", "speed": 0.92},
    "alex": {"voice": "pm_alex", "lang": "pt-br", "speed": 0.94},
    "santa": {"voice": "pm_santa", "lang": "pt-br", "speed": 0.92},
}


def build_voice_style(kokoro: Kokoro, preset_name: str):
    cfg = VOICE_PRESETS.get(preset_name) or VOICE_PRESETS["jarbas"]
    if "blend" in cfg:
        style = None
        for v_name, weight in cfg["blend"]:
            vec = kokoro.get_voice_style(v_name)
            style = vec * weight if style is None else style + vec * weight
        return style, cfg["lang"], cfg["speed"]
    return kokoro.get_voice_style(cfg["voice"]), cfg["lang"], cfg["speed"]


def main():
    kokoro = Kokoro(MODEL_PATH, VOICES_PATH)
    # Sinaliza prontidao para o processo pai
    sys.stdout.write(json.dumps({"ready": True}) + "\n")
    sys.stdout.flush()

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            text = req.get("text", "").strip()
            voice_key = req.get("voice", "jarbas")
            out_path = req["output_file"]
            speed_override = req.get("speed")

            style, lang, default_speed = build_voice_style(kokoro, voice_key)
            speed = float(speed_override) if speed_override else default_speed

            samples, sample_rate = kokoro.create(
                text,
                voice=style,
                speed=speed,
                lang=lang,
            )
            sf.write(out_path, samples, sample_rate, format="WAV")
            sys.stdout.write(json.dumps({"ok": True, "sample_rate": sample_rate}) + "\n")
            sys.stdout.flush()
        except Exception as e:
            sys.stdout.write(json.dumps({"ok": False, "error": str(e)}) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
