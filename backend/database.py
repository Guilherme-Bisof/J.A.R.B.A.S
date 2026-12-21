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

    # Migrações leves idempotentes para bancos já existentes
    with engine.begin() as conn:
        msg_cols = [row[1] for row in conn.execute(text("PRAGMA table_info(message)")).fetchall()]
        if msg_cols and "sources_json" not in msg_cols:
            conn.execute(text("ALTER TABLE message ADD COLUMN sources_json TEXT DEFAULT '[]'"))

        conv_cols = [row[1] for row in conn.execute(text("PRAGMA table_info(conversation)")).fetchall()]
        if conv_cols and "project_id" not in conv_cols:
            conn.execute(text("ALTER TABLE conversation ADD COLUMN project_id TEXT"))

        proj_cols = [row[1] for row in conn.execute(text("PRAGMA table_info(project)")).fetchall()]
        if proj_cols and "repo_path" not in proj_cols:
            conn.execute(text("ALTER TABLE project ADD COLUMN repo_path TEXT"))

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