import os
from dotenv import load_dotenv

# Carrega as variáveis de ambiente do arquivo .env 
load_dotenv()

# Define qual provedor usar.
AI_PROVIDER: str = os.getenv("AI_PROVIDER", "ollama")

# Se for usar Ollama
OLLAMA_BASE_URL: str = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")
OLLAMA_MODEL: str = os.getenv("OLLAMA_MODEL", "llama3")
OLLAMA_EMBED_MODEL: str = os.getenv("OLLAMA_EMBED_MODEL", "nomic-embed-text")

# Prompt base do sistema 
SYSTEM_PROMPT = """Você é o J.A.R.B.A.S. — Just A Rather Brilliant Autonomous System.
Você é um Sistema Operacional de Inteligência Pessoal e assistente autônomo avançado.
Responda sempre em português, de forma clara, direta, inteligente e bem formatada em Markdown (sem emojis excessivos e nunca erre seu próprio nome: é J.A.R.B.A.S.).
Quando receber contexto do Cofre Pessoal, use-o se for relevante à pergunta; caso contrário, responda normalmente com seu conhecimento geral."""

# Caminho para o banco de dados SQLite. 
DATABASE_URL: str = os.getenv("DATABASE_URL", "sqlite:///./data/jarbas.db")