import json
import httpx
import logging
from typing import Iterator

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

class OllamaProvider:
    def __init__(self, base_url: str = "http://localhost:11434", model: str = "llama3"):
        self.base_url = base_url.rstrip("/")
        self.model = model
    
    def generate_chat_response(self, messages, system_prompt):
        clean_prompt = system_prompt.strip()
        
        payload = {
            "model": self.model,
            "messages": [{"role": "system", "content": clean_prompt}] + messages,
            "stream": False,
            "keep_alive": "30m",
            "options": {
                "num_ctx": 4096,
                "temperature": 0.65,
            },
        }

        try:
            logger.info(f"Enviando requisição ao Ollama com modelo: {self.model}")
            response = httpx.post(f"{self.base_url}/api/chat", json=payload, timeout=120.0)
            
            # Se o Ollama der erro, vamos capturar a mensagem dele
            if response.status_code != 200:
                logger.error(f"Erro do Ollama: {response.text}")
                return f"O Ollama recusou a requisição (Código {response.status_code})"

            data = response.json()
            return data.get("message", {}).get("content", "Sem resposta.")
        except Exception as e:
            logger.exception("Falha na conexão com Ollama")
            return f"Erro técnico: {str(e)}"

    def stream_chat_response(self, messages, system_prompt) -> Iterator[str]:
        """Faz streaming token a token do Ollama (/api/chat com stream=True)."""
        clean_prompt = system_prompt.strip()
        payload = {
            "model": self.model,
            "messages": [{"role": "system", "content": clean_prompt}] + messages,
            "stream": True,
            "keep_alive": "30m",
            "options": {
                "num_ctx": 4096,
                "temperature": 0.65,
            },
        }

        try:
            with httpx.stream("POST", f"{self.base_url}/api/chat", json=payload, timeout=120.0) as response:
                if response.status_code != 200:
                    yield f"O Ollama recusou a requisição (Código {response.status_code})"
                    return

                for line in response.iter_lines():
                    if not line:
                        continue
                    try:
                        chunk = json.loads(line)
                    except Exception:
                        continue
                    token = chunk.get("message", {}).get("content", "")
                    if token:
                        yield token
                    if chunk.get("done"):
                        break
        except Exception as e:
            logger.exception("Falha no streaming com Ollama")
            yield f"\n\nErro técnico ao conectar com Ollama: {str(e)}"