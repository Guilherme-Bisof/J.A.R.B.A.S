import asyncio
import os
import secrets
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlmodel import Session
import database
from core.agents_engine import run_due_scheduled_tasks
from database import create_db_and_tables
from routers import chat, vault, projects, tags, categories, links, documents, intelligence, voice, learning, desktop, code_intel, automation, mobile, agents, ecosystem

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Executado quando o servidor inicia. Garante que as tabelas sejam criadas e inicia o scheduler."""
    create_db_and_tables()
    print("J.A.R.B.A.S. Supreme Backend Online. Banco de dados inicializado.")

    async def _scheduler_loop():
        while True:
            await asyncio.sleep(60)
            try:
                with Session(database.engine) as s:
                    await asyncio.to_thread(run_due_scheduled_tasks, s)
            except Exception:
                pass

    sched_task = asyncio.create_task(_scheduler_loop())
    try:
        yield
    finally:
        sched_task.cancel()


app = FastAPI(
    title="J.A.R.B.A.S. Supreme API",
    description="Sistema Operacional de Inteligência Pessoal - Local First",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def mobile_remote_auth_middleware(request: Request, call_next):
    """
    Protege acessos externos (celular via Wi-Fi/Tailscale) nas rotas /api/*
    exigindo X-Jarbas-Token, mantendo 127.0.0.1 / localhost livres no PC principal.
    """
    path = request.url.path
    client_host = request.client.host if request.client else "127.0.0.1"
    is_local = client_host in ("127.0.0.1", "::1", "localhost", "testclient")

    if (
        not is_local
        and path.startswith("/api/")
        and path not in ("/api/health", "/api/mobile/verify")
    ):
        provided = (
            request.headers.get("X-Jarbas-Token")
            or request.query_params.get("token")
            or ""
        ).strip()
        with Session(database.engine) as s:
            expected = mobile.get_or_create_mobile_token(s)
        if not provided or not secrets.compare_digest(provided, expected):
            return JSONResponse(
                status_code=401,
                content={"detail": "Acesso remoto requer X-Jarbas-Token válido."},
            )

    return await call_next(request)

# Registrando cada Roteador na API
app.include_router(chat.router, prefix="/api/chat", tags=["Chat"])
app.include_router(vault.router, prefix="/api/vault", tags=["Vault"])
app.include_router(projects.router, prefix="/api/projects", tags=["Projects"])
app.include_router(tags.router, prefix="/api/tags", tags=["Tags"])
app.include_router(categories.router, prefix="/api/categories", tags=["Categories"])
app.include_router(links.router, prefix="/api/vault", tags=["Links"])
app.include_router(documents.router, prefix="/api/documents", tags=["Documents"])
app.include_router(intelligence.router, prefix="/api/intelligence", tags=["Intelligence"])
app.include_router(voice.router, prefix="/api/voice", tags=["Voice"])
app.include_router(learning.router, prefix="/api/learning", tags=["Learning"])
app.include_router(desktop.router, prefix="/api/desktop", tags=["Desktop"])
app.include_router(code_intel.router, prefix="/api/code", tags=["Code Intelligence"])
app.include_router(automation.router, prefix="/api/automation", tags=["Automation"])
app.include_router(mobile.router, prefix="/api/mobile", tags=["Mobile"])
app.include_router(agents.router, prefix="/api/agents", tags=["Agents"])
app.include_router(ecosystem.router, prefix="/api/ecosystem", tags=["Ecosystem"])


@app.get("/api/health")
def health():
    """Rota de diagnóstico simples para verificar se o sistema está operando."""
    return {"status": "online", "system": "J.A.R.B.A.S. Supreme"}


# Servir build de producao do frontend (frontend/dist) quando disponivel (modo desktop / .exe)
FRONTEND_DIST = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "frontend", "dist")
)
if os.path.isdir(FRONTEND_DIST):
    assets_dir = os.path.join(FRONTEND_DIST, "assets")
    if os.path.isdir(assets_dir):
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            return {"detail": "Not Found"}
        candidate = os.path.join(FRONTEND_DIST, full_path)
        if full_path and os.path.isfile(candidate):
            return FileResponse(candidate)
        return FileResponse(os.path.join(FRONTEND_DIST, "index.html"))