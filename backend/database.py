import os
from sqlalchemy import text
from sqlmodel import SQLModel, create_engine, Session
from config import DATABASE_URL
import models 

connect_args = {"check_same_thread": False} if "sqlite" in DATABASE_URL else {}

if DATABASE_URL.startswith("sqlite:///"):
    db_path = DATABASE_URL.replace("sqlite:///", "", 1)
    db_dir = os.path.dirname(db_path)
    if db_dir and db_path != ":memory:":
        os.makedirs(db_dir, exist_ok=True)

engine = create_engine(DATABASE_URL, connect_args=connect_args, echo=False)

def create_db_and_tables() -> None:
    """
    Função chamada quando o servidor inicia.
    Ela verifica as classes no arquivo models.py, cria as tabelas no SQLite,
    aplica migrações leves e inicializa o índice FTS5.
    """
    SQLModel.metadata.create_all(engine)

    # Migração leve idempotente para bancos já existentes (Sprint 1: fontes no chat)
    with engine.begin() as conn:
        cols = [row[1] for row in conn.execute(text("PRAGMA table_info(message)")).fetchall()]
        if cols and "sources_json" not in cols:
            conn.execute(text("ALTER TABLE message ADD COLUMN sources_json TEXT DEFAULT '[]'"))

    from core.fts import init_fts
    init_fts(engine)

def get_session():
    """
    Função injetada nas rotas do FastAPI.
    Garante que cada requisição (ex: salvar uma nota) tenha sua própria sessão
    segura com o banco de dados, fechando a conexão automaticamente no final.
    """
    with Session(engine) as session:
        yield session