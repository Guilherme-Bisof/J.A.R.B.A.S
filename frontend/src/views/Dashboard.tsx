import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  chatAPI,
  notesAPI,
  memoryAPI,
  projectsAPI,
  vaultAPI,
} from "../api/client";
import type { Conversation, Note, Memory, Project, Knowledge } from "../types";
import {
  MessageSquare,
  FileText,
  Brain,
  Clock,
  ArrowRight,
  FolderGit2,
  Library,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ptBR } from "date-fns/locale";
import JarbasCore from "../components/JarbasCore";

export default function Dashboard() {
  const nav = useNavigate();

  //  Estados para armazenar os dados de cada módulo 
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [knowledge, setKnowledge] = useState<Knowledge[]>([]);
  const [totals, setTotals] = useState({
    conversations: 0,
    notes: 0,
    memories: 0,
    projects: 0,
    knowledge: 0,
  });
  const [loading, setLoading] = useState(true);

  //  Busca inicial unificada e Blindada 
  useEffect(() => {
    //  executa todas as requisições juntas.
    //  garante que, se o backend estiver desligado, ele retorne um objeto vazio sem quebrar o app.
    Promise.all([
      chatAPI.getConversations().catch(() => ({ data: [] })),
      notesAPI.getAll().catch(() => ({ data: [] })),
      memoryAPI.getAll().catch(() => ({ data: [] })),
      projectsAPI.getAll().catch(() => ({ data: [] })),
      vaultAPI.getAll().catch(() => ({ data: [] })),
    ])
      .then(([c, n, m, p, k]) => {
        //  Valida se o que o backend mandou é realmente uma Lista (Array)
        //  Evita o erro "map is not a function" caso venha um HTML de erro (String)
        const safeConversations = Array.isArray(c.data) ? c.data : [];
        const safeNotes = Array.isArray(n.data) ? n.data : [];
        const safeMemories = Array.isArray(m.data) ? m.data : [];
        const safeProjects = Array.isArray(p.data) ? p.data : [];
        const safeKnowledge = Array.isArray(k.data) ? k.data : [];

        setTotals({
          conversations: safeConversations.length,
          notes: safeNotes.length,
          memories: safeMemories.length,
          projects: safeProjects.length,
          knowledge: safeKnowledge.length,
        });

        // Corta as listas para exibir apenas os 4 itens mais recentes
        setConversations(safeConversations.slice(0, 4));
        setNotes(safeNotes.slice(0, 4));
        setMemories(safeMemories.slice(0, 4));
        setProjects(safeProjects.slice(0, 4));
        setKnowledge(safeKnowledge.slice(0, 4));
      })
      .finally(() => setLoading(false));
  }, []);

  const Skeleton = () => (
    <div className="h-12 bg-j-hover rounded-lg animate-pulse" />
  );

  return (
    <div className="h-full overflow-y-auto p-6 max-w-6xl mx-auto">
      {/* Cabeçalho HUD */}
      <div className="hud-panel hud-scan-line rounded-lg p-5 mb-6 flex items-center justify-between gap-4 animate-hud-enter">
        <div className="flex items-center gap-5">
          <JarbasCore size="lg" active />
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="w-1.5 h-1.5 bg-j-purple rounded-full animate-core-pulse" />
              <span className="text-[10px] font-mono text-j-purpleBright tracking-[0.2em] uppercase">
                STATUS // OPERACAO SOBERANA ATIVADA
              </span>
            </div>
            <h1 className="text-2xl font-bold text-white tracking-tight">
              Centro de Comando
            </h1>
            <p className="text-j-muted text-xs font-mono mt-1">
              J.A.R.B.A.S. · Just A Rather Brilliant Autonomous System
            </p>
          </div>
        </div>
        <div className="hidden md:flex flex-col items-end font-mono text-[10px] text-j-muted space-y-1">
          <span className="text-j-purpleBright">VAULT_ENGINE // FTS5</span>
          <span>RUNTIME // OLLAMA_LOCAL</span>
          <span>MODE // OFFLINE_READY</span>
        </div>
      </div>

      {/* Cartões de Estatísticas */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
        {[
          {
            code: "01",
            label: "Conversas",
            count: totals.conversations,
            icon: MessageSquare,
            to: "/chat",
          },
          {
            code: "02",
            label: "Notas",
            count: totals.notes,
            icon: FileText,
            to: "/notes",
          },
          {
            code: "03",
            label: "Memórias",
            count: totals.memories,
            icon: Brain,
            to: "/memory",
          },
          {
            code: "04",
            label: "Projetos",
            count: totals.projects,
            icon: FolderGit2,
            to: "/projects",
          },
          {
            code: "05",
            label: "Cofre",
            count: totals.knowledge,
            icon: Library,
            to: "/knowledge",
          },
        ].map(({ code, label, count, icon: Icon, to }, idx) => (
          <button
            key={label}
            onClick={() => nav(to)}
            className={`hud-panel rounded-lg p-4 text-left animate-hud-enter stagger-${idx + 1} hover:-translate-y-0.5`}
          >
            <div className="flex items-center justify-between mb-3">
              <div className="w-8 h-8 bg-j-hover border border-j-purple/30 rounded-md flex items-center justify-center">
                <Icon className="w-4 h-4 text-j-purpleBright" />
              </div>
              <span className="text-[10px] font-mono text-j-dim">{code}</span>
            </div>
            <div className="text-2xl font-mono font-bold text-white mb-0.5">
              {loading ? "—" : count}
            </div>
            <div className="text-[11px] text-j-muted">{label}</div>
          </button>
        ))}
      </div>

      {/* Grade Principal de Painéis  */}
      <div className="grid grid-cols-2 gap-4">
        <Panel
          title="Projetos Ativos"
          icon={<FolderGit2 className="w-3.5 h-3.5 text-blue-400" />}
          action="Ver Projetos"
          onAction={() => nav("/projects")}
        >
          {loading ? (
            <div className="space-y-2">
              <Skeleton />
              <Skeleton />
            </div>
          ) : projects.length === 0 ? (
            <Empty
              icon={<FolderGit2 className="w-6 h-6" />}
              label="Nenhum projeto encontrado"
            />
          ) : (
            projects.map((p) => (
              <ItemRow
                key={p.id}
                title={p.name}
                sub={p.status === "active" ? "Em andamento" : p.status}
                subColor={
                  p.status === "active" ? "text-j-emerald/70" : "text-j-muted"
                }
                onClick={() => nav("/projects")}
              />
            ))
          )}
        </Panel>

        <Panel
          title="Cofre de Conhecimento"
          icon={<Library className="w-3.5 h-3.5 text-j-amber" />}
          action="Acessar Cofre"
          onAction={() => nav("/knowledge")}
        >
          {loading ? (
            <div className="space-y-2">
              <Skeleton />
              <Skeleton />
            </div>
          ) : knowledge.length === 0 ? (
            <Empty icon={<Library className="w-6 h-6" />} label="Cofre vazio" />
          ) : (
            knowledge.map((k) => (
              <ItemRow
                key={k.id}
                title={k.title}
                sub={k.category}
                subColor="text-j-amber/60"
                onClick={() => nav("/knowledge")}
              />
            ))
          )}
        </Panel>

        <Panel
          title="Conversas Recentes"
          icon={<MessageSquare className="w-3.5 h-3.5 text-j-cyan" />}
          action="Abrir Chat"
          onAction={() => nav("/chat")}
        >
          {loading ? (
            <div className="space-y-2">
              <Skeleton />
            </div>
          ) : conversations.length === 0 ? (
            <Empty
              icon={<MessageSquare className="w-5 h-5" />}
              label="Sem conversas"
            />
          ) : (
            conversations
              .slice(0, 2)
              .map((c) => (
                <ItemRow
                  key={c.id}
                  title={c.title}
                  sub={formatDistanceToNow(new Date(c.updated_at), {
                    addSuffix: true,
                    locale: ptBR,
                  })}
                  onClick={() => nav("/chat")}
                />
              ))
          )}
        </Panel>

        <Panel
          title="Anotações Recentes"
          icon={<FileText className="w-3.5 h-3.5 text-j-violet" />}
          action="Abrir Notas"
          onAction={() => nav("/notes")}
        >
          {loading ? (
            <div className="space-y-2">
              <Skeleton />
            </div>
          ) : notes.length === 0 ? (
            <Empty
              icon={<FileText className="w-5 h-5" />}
              label="Sem anotações"
            />
          ) : (
            notes
              .slice(0, 2)
              .map((n) => (
                <ItemRow
                  key={n.id}
                  title={n.title}
                  sub={n.tags ? `#${n.tags.split(",")[0].trim()}` : n.category}
                  subColor="text-j-violet/60"
                  onClick={() => nav("/notes")}
                />
              ))
          )}
        </Panel>
      </div>
    </div>
  );
}

/* Sub-componentes Reutilizáveis  */

function Panel({
  title,
  icon,
  action,
  onAction,
  children,
}: {
  title: string;
  icon: ReactNode;
  action: string;
  onAction: () => void;
  children: ReactNode;
}) {
  return (
    <div className="hud-panel rounded-lg p-4 flex flex-col animate-hud-enter">
      <div className="flex items-center justify-between mb-4 pb-2.5 border-b border-j-border">
        <h2 className="text-xs font-mono uppercase tracking-[0.14em] font-semibold text-white flex items-center gap-2">
          {icon}
          {title}
        </h2>
        <button
          onClick={onAction}
          className="text-[11px] font-mono text-j-muted hover:text-j-purpleBright flex items-center gap-1 transition-colors"
        >
          {action}
          <ArrowRight className="w-3 h-3" />
        </button>
      </div>
      <div className="space-y-1.5 flex-1">{children}</div>
    </div>
  );
}

function ItemRow({
  title,
  sub,
  subColor = "text-j-muted",
  onClick,
}: {
  title: string;
  sub: string;
  subColor?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="w-full text-left px-3 py-2 rounded-lg bg-j-hover hover:bg-j-border
                 border border-transparent hover:border-j-border transition-all group"
    >
      <div className="text-xs text-j-text group-hover:text-white truncate transition-colors">
        {title}
      </div>
      <div className={`text-[10px] ${subColor} mt-0.5 flex items-center gap-1`}>
        <Clock className="w-2.5 h-2.5" />
        {sub}
      </div>
    </button>
  );
}

function Empty({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-6 text-j-dim h-full">
      {icon}
      <p className="text-xs mt-2">{label}</p>
    </div>
  );
}
