import os
import sys
import pytest

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)


@pytest.fixture(autouse=True)
def _disable_live_ollama_embeddings(monkeypatch):
    """Evita chamadas HTTP reais ao Ollama nos testes unitarios (a menos que mockado)."""
    import core.embeddings as emb_mod
    monkeypatch.setattr(emb_mod, "generate_embedding", lambda text, model="nomic-embed-text": None)
