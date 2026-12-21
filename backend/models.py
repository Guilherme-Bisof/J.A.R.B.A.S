from sqlmodel import SQLModel, Field
from typing import Optional
from datetime import datetime, timezone
import uuid

# Função auxiliar para gerar IDs únicos automaticamente
def new_id() -> str:
    return str(uuid.uuid4())

def utc_now() -> datetime:
    return datetime.now(timezone.utc)

#  Projetos
class Project(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    name: str = Field(index=True)
    description: str = ""
    status: str = "active" # active, archived, planned
    repo_path: Optional[str] = None
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)

class ProjectRead(SQLModel):
    id: str
    name: str
    description: str
    status: str
    repo_path: Optional[str] = None
    created_at: datetime

#  O Cofre Universal 
class KnowledgeItem(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    title: str = Field(index=True)
    content: str = "" # Serve para o texto da nota, da memória ou o texto extraído do PDF
    
    #  Tipagem e Classificação 
    item_type: str = Field(index=True) # Tipos suportados: "memory", "note", "document", "fact"
    category_id: Optional[str] = Field(default=None, foreign_key="category.id")
    
    #  Metadados Específicos 
    source: str = "manual" # Se for documento, guardamos o filepath aqui (ex: vault/documents/file.pdf). 
    importance: int = 5    # Herdado de Memory (escala de 1-10)
    
    #  Relacionamentos
    project_id: Optional[str] = Field(default=None, foreign_key="project.id")
    
    #  Auditoria de Tempo
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)

#  Categorias 
class Category(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    name: str = Field(index=True, unique=True)
    color: str = "#4B5563"
    created_at: datetime = Field(default_factory=utc_now)

#  Tags
class Tag(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    name: str = Field(index=True, unique=True)
    color: str = "#8B5CF6"
    created_at: datetime = Field(default_factory=utc_now)

class KnowledgeTagLink(SQLModel, table=True):
    knowledge_id: str = Field(foreign_key="knowledgeitem.id", primary_key=True)
    tag_id: str = Field(foreign_key="tag.id", primary_key=True)
    created_at: datetime = Field(default_factory=utc_now)

#  Sistema de Links estilo Obsidian 
class KnowledgeLink(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    from_id: str = Field(foreign_key="knowledgeitem.id", index=True)
    to_id: str = Field(foreign_key="knowledgeitem.id", index=True)
    link_type: str = "reference" # Tipos: related, child, parent, reference
    created_at: datetime = Field(default_factory=utc_now)

#  Chunks de Documentos (Sprint 3 - Document Intelligence)
class DocumentChunk(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    knowledge_id: str = Field(foreign_key="knowledgeitem.id", index=True)
    chunk_index: int = Field(index=True)
    page_number: Optional[int] = None
    content: str
    char_count: int = 0
    created_at: datetime = Field(default_factory=utc_now)

#  Embeddings Locais (Sprint 4 - RAG 2.0)
class KnowledgeEmbedding(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    knowledge_id: str = Field(foreign_key="knowledgeitem.id", index=True)
    chunk_id: Optional[str] = Field(default=None, foreign_key="documentchunk.id", index=True)
    page_number: Optional[int] = None
    model: str = "nomic-embed-text"
    vector_json: str
    created_at: datetime = Field(default_factory=utc_now)

#  Chat 
class Conversation(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    title: str = "New Conversation"
    project_id: Optional[str] = Field(default=None, foreign_key="project.id", index=True)
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)

class Message(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    conversation_id: str = Field(index=True, foreign_key="conversation.id")
    role: str  # "user" | "assistant" | "system"
    content: str
    sources_json: str = "[]"
    created_at: datetime = Field(default_factory=utc_now)


#  Learning Engine & Knowledge Inbox (Sprint 5)
class LearningSuggestion(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    title: str = Field(index=True)
    content: str
    suggested_type: str = "fact"  # fact, memory, note, preference
    category_name: str = "general"
    tags: str = ""
    confidence: float = 0.8
    source_type: str = "conversation"  # conversation, document, pattern
    source_id: Optional[str] = None
    project_id: Optional[str] = Field(default=None, foreign_key="project.id")
    duplicate_of_id: Optional[str] = Field(default=None, foreign_key="knowledgeitem.id")
    duplicate_of_title: Optional[str] = None
    status: str = Field(default="pending", index=True)  # pending, approved, merged, rejected
    created_knowledge_id: Optional[str] = None
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


#  Security Engine & Desktop Agent (Sprint 7)
class AuthorizedPath(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    path: str = Field(index=True, unique=True)
    label: str = ""
    access_mode: str = "read_open"  # read_open | read_only
    created_at: datetime = Field(default_factory=utc_now)


class AuthorizedApp(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    alias: str = Field(index=True, unique=True)  # ex: vscode, chrome, explorer
    display_name: str
    command: str  # executavel real (sem shell=True)
    risk_level: int = 1  # 1..4
    created_at: datetime = Field(default_factory=utc_now)


class SecuritySetting(SQLModel, table=True):
    key: str = Field(primary_key=True)
    value: str
    updated_at: datetime = Field(default_factory=utc_now)


class AuditLog(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    action: str = Field(index=True)  # open_app, list_dir, open_path, screenshot, browser_search
    target: str = ""
    risk_level: int = 1
    status: str = Field(index=True)  # allowed | blocked | error
    details: str = ""
    created_at: datetime = Field(default_factory=utc_now)


#  Automation Engine & IoT (Sprint 9)
class IoTDevice(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    name: str = Field(index=True)
    device_type: str = "esp32"  # pc_wol, light, plug, led, sensor, esp32, relay
    protocol: str = "http"  # wol, http, mqtt
    address: str  # MAC (wol), URL (http) ou host:port/topic (mqtt)
    room: str = "escritorio"
    state: str = "off"  # on, off, unknown
    risk_level: int = 2
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class AutomationRoutine(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    name: str = Field(index=True)
    description: str = ""
    trigger_time: Optional[str] = None  # ex: "22:30"
    steps_json: str = "[]"
    enabled: bool = True
    last_run_at: Optional[datetime] = None
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


#  Agentes Especializados & Agendador (Sprint 11)
class ScheduledTask(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    name: str = Field(index=True)
    task_type: str = "agent_prompt"  # agent_prompt | routine | pattern_scan
    agent_id: Optional[str] = "planner"
    payload: str = ""  # prompt do agente ou routine_id
    schedule_time: Optional[str] = None  # HH:MM (ex: "08:00")
    interval_minutes: Optional[int] = None
    enabled: bool = True
    last_run_at: Optional[datetime] = None
    last_status: str = "idle"  # idle | ok | blocked | error
    last_output: str = ""
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


#  Ecossistema Supremo: Canvas Visual & Templates (Sprint 12)
class CanvasBoard(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    name: str = Field(index=True)
    description: str = ""
    nodes_json: str = "[]"
    edges_json: str = "[]"
    project_id: Optional[str] = Field(default=None, foreign_key="project.id")
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class NoteTemplate(SQLModel, table=True):
    id: str = Field(default_factory=new_id, primary_key=True)
    name: str = Field(index=True, unique=True)
    category: str = "general"
    item_type: str = "note"
    default_tags: str = ""
    content: str = ""
    created_at: datetime = Field(default_factory=utc_now)