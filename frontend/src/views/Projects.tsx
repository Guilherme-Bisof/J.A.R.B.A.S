import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { codeAPI, projectsAPI, vaultAPI } from "../api/client";
import { useStore } from "../store/useStore";
import type { Project, ProjectWorkspace } from "../types";
import {
  FolderGit2,
  Plus,
  Edit2,
  Trash2,
  X,
  Save,
  ChevronLeft,
  MessageSquare,
  FileText,
  Brain,
  Library,
  Sparkles,
  Code2,
  GitBranch,
  Search,
  Loader2,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ptBR } from "date-fns/locale";

type DraftProject = Pick<Project, "name" | "description" | "status">;
const EMPTY_DRAFT: DraftProject = {
  name: "",
  description: "",
  status: "active",
};

const BASE_PROJECTS: DraftProject[] = [
  { name: "J.A.R.B.A.S.", description: "Plataforma de IA Pessoal Soberana, Second Brain e Automação Local-First.", status: "active" },
  { name: "ConnectU", description: "Ecossistema e aplicação web em desenvolvimento.", status: "active" },
  { name: "Shardwalker", description: "Projeto de desenvolvimento criativo e engenharia.", status: "active" },
  { name: "FullDive", description: "Pesquisa e experimentos em interfaces cérebro-computador e processamento de sinais.", status: "planned" },
];

export default function Projects() {
  const store = useStore();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftProject>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);

  // Estado do Project Workspace
  const [workspace, setWorkspace] = useState<ProjectWorkspace | null>(null);
  const [loadingWs, setLoadingWs] = useState(false);
  const [wsTab, setWsTab] = useState<string>("all");
  const [showItemForm, setShowItemForm] = useState(false);
  const [itemDraft, setItemDraft] = useState({
    title: "",
    content: "",
    item_type: "note",
    category: "general",
    tags: "",
  });
  const [savingItem, setSavingItem] = useState(false);

  // Estado Code Intelligence (Sprint 8)
  const [repoInput, setRepoInput] = useState("");
  const [scanResult, setScanResult] = useState<any>(null);
  const [scanningRepo, setScanningRepo] = useState(false);
  const [symbolQuery, setSymbolQuery] = useState("");
  const [symbolResults, setSymbolResults] = useState<any[] | null>(null);
  const [commitSuggestion, setCommitSuggestion] = useState<string | null>(null);
  const [codeNotice, setCodeNotice] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    projectsAPI.getAll().then((r) => {
      store.setProjects(r.data);
      setLoading(false);
    });
  }, []);

  const openWorkspace = async (projectId: string) => {
    setLoadingWs(true);
    setWsTab("all");
    setShowItemForm(false);
    setScanResult(null);
    setSymbolResults(null);
    setSymbolQuery("");
    setCommitSuggestion(null);
    setCodeNotice(null);
    try {
      const r = await projectsAPI.getWorkspace(projectId);
      setWorkspace(r.data);
      setRepoInput(r.data.project.repo_path || "");
    } finally {
      setLoadingWs(false);
    }
  };

  const handleLinkRepo = async () => {
    if (!workspace || !repoInput.trim()) return;
    setCodeNotice(null);
    try {
      const res = await codeAPI.linkRepo(workspace.project.id, repoInput.trim());
      setWorkspace({
        ...workspace,
        project: { ...workspace.project, repo_path: res.data.repo_path },
      });
      setCodeNotice({ text: `Repositório vinculado: ${res.data.repo_path}` });
    } catch (err: any) {
      setCodeNotice({
        text: err.response?.data?.detail || "Falha ao vincular repositório.",
        error: true,
      });
    }
  };

  const handleScanRepo = async (saveToVault = true) => {
    if (!workspace) return;
    setScanningRepo(true);
    setCodeNotice(null);
    try {
      const res = await codeAPI.scan(workspace.project.id, saveToVault);
      setScanResult(res.data);
      setSymbolResults(res.data.scan?.symbols || []);
      if (saveToVault) {
        const wsRes = await projectsAPI.getWorkspace(workspace.project.id);
        setWorkspace(wsRes.data);
      }
      setCodeNotice({
        text: saveToVault
          ? "Repositório escaneado e Mapa de Arquitetura salvo/atualizado no Cofre do Projeto."
          : "Repositório escaneado com sucesso.",
      });
    } catch (err: any) {
      setCodeNotice({
        text: err.response?.data?.detail || "Erro ao escanear repositório.",
        error: true,
      });
    } finally {
      setScanningRepo(false);
    }
  };

  const handleSearchSymbols = async (q: string) => {
    if (!workspace) return;
    setSymbolQuery(q);
    try {
      const res = await codeAPI.searchSymbols(workspace.project.id, q);
      setSymbolResults(res.data.symbols || []);
    } catch {}
  };

  const handleSuggestCommit = async () => {
    if (!workspace) return;
    setCommitSuggestion("Analisando diff local...");
    try {
      const res = await codeAPI.suggestCommit(workspace.project.id);
      setCommitSuggestion(res.data.suggestion);
    } catch (err: any) {
      setCommitSuggestion(err.response?.data?.detail || "Erro ao sugerir commit.");
    }
  };

  const openCreate = () => {
    setEditId(null);
    setDraft(EMPTY_DRAFT);
    setShowForm(true);
  };

  const openEdit = (p: Project) => {
    setEditId(p.id);
    setDraft({ name: p.name, description: p.description, status: p.status });
    setShowForm(true);
  };

  const save = async () => {
    if (!draft.name.trim()) return;
    setSaving(true);
    try {
      if (editId) {
        const r = await projectsAPI.update(editId, draft);
        store.upsertProject(r.data);
        if (workspace && workspace.project.id === editId) {
          setWorkspace({ ...workspace, project: r.data });
        }
      } else {
        const r = await projectsAPI.create(draft);
        store.upsertProject(r.data);
      }
      setShowForm(false);
      setDraft(EMPTY_DRAFT);
    } finally {
      setSaving(false);
    }
  };

  const del = async (id: string) => {
    if (!confirm("Deletar este projeto? Os conhecimentos vinculados serão mantidos no Cofre geral.")) return;
    await projectsAPI.delete(id);
    store.removeProject(id);
    if (workspace?.project.id === id) setWorkspace(null);
  };

  const seedBaseProjects = async () => {
    setSeeding(true);
    try {
      for (const p of BASE_PROJECTS) {
        const r = await projectsAPI.create(p);
        store.upsertProject(r.data);
      }
    } finally {
      setSeeding(false);
    }
  };

  const createProjectItem = async () => {
    if (!workspace || !itemDraft.title.trim()) return;
    setSavingItem(true);
    try {
      await vaultAPI.create({
        ...itemDraft,
        project_id: workspace.project.id,
      });
      setItemDraft({ title: "", content: "", item_type: "note", category: "general", tags: "" });
      setShowItemForm(false);
      await openWorkspace(workspace.project.id);
    } finally {
      setSavingItem(false);
    }
  };

  // WORKSPACE DO PROJETO SELECIONADO
  if (workspace) {
    const filteredItems =
      wsTab === "all"
        ? workspace.items
        : workspace.items.filter((i) => i.item_type === wsTab);

    return (
      <div className="h-full flex flex-col p-6 overflow-y-auto animate-hud-enter">
        <button
          onClick={() => setWorkspace(null)}
          className="flex items-center gap-1.5 text-j-muted hover:text-j-purpleBright text-xs font-mono mb-4 w-fit transition-colors"
        >
          <ChevronLeft className="w-4 h-4" /> VOLTAR PARA PROJETOS
        </button>

        {/* Header do Workspace */}
        <div className="hud-panel hud-scan-line rounded-lg p-6 mb-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1.5">
                <span className="text-[10px] font-mono text-j-purpleBright tracking-[0.18em] uppercase">
                  PROJECT_WORKSPACE // {workspace.project.status}
                </span>
              </div>
              <h1 className="text-2xl font-bold text-white">{workspace.project.name}</h1>
              <p className="text-xs text-j-muted mt-1.5 max-w-2xl">
                {workspace.project.description || "Sem descrição cadastrada."}
              </p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                onClick={() => navigate(`/chat?project=${encodeURIComponent(workspace.project.id)}`)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-j-purple/20 hover:bg-j-purple/30 text-white text-xs font-mono border border-j-purple/50 transition-all"
              >
                <MessageSquare className="w-3.5 h-3.5 text-j-purpleBright" /> Chat do Projeto
              </button>
              <button
                onClick={() => setShowItemForm(!showItemForm)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-j-card hover:bg-j-hover text-j-purpleBright text-xs font-mono border border-j-border transition-all"
              >
                <Plus className="w-3.5 h-3.5" /> Novo Item
              </button>
            </div>
          </div>

          {/* Contadores do Projeto */}
          <div className="grid grid-cols-5 gap-2.5 mt-5 pt-4 border-t border-j-border">
            {[
              { label: "Total Itens", value: workspace.counts.total, icon: Library },
              { label: "Notas", value: workspace.counts.note, icon: FileText },
              { label: "Memórias", value: workspace.counts.memory, icon: Brain },
              { label: "Documentos", value: workspace.counts.document, icon: FolderGit2 },
              { label: "Conversas", value: workspace.counts.conversations, icon: MessageSquare },
            ].map(({ label, value, icon: Icon }) => (
              <div key={label} className="bg-j-surface border border-j-border rounded-md px-3 py-2">
                <div className="flex items-center justify-between text-j-muted mb-1">
                  <span className="text-[10px] font-mono">{label}</span>
                  <Icon className="w-3 h-3 text-j-purpleBright" />
                </div>
                <p className="text-lg font-mono font-bold text-white">{value}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Formulario rapido de item vinculado ao projeto */}
        {showItemForm && (
          <div className="hud-panel rounded-lg p-5 mb-5 animate-hud-enter">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-mono uppercase tracking-wider text-j-purpleBright">
                Adicionar Conhecimento em {workspace.project.name}
              </h3>
              <button onClick={() => setShowItemForm(false)} className="text-j-muted hover:text-j-text">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              value={itemDraft.title}
              onChange={(e) => setItemDraft({ ...itemDraft, title: e.target.value })}
              placeholder="Título (ex: Arquitetura API, Decisão de Banco...)"
              className="w-full bg-j-hover border border-j-border rounded-lg px-3 py-2 text-sm text-j-text mb-2 outline-none focus:border-j-purple/50"
            />
            <textarea
              value={itemDraft.content}
              onChange={(e) => setItemDraft({ ...itemDraft, content: e.target.value })}
              placeholder="Conteúdo em Markdown..."
              rows={4}
              className="w-full bg-j-hover border border-j-border rounded-lg px-3 py-2 text-sm text-j-text mb-2 outline-none font-mono focus:border-j-purple/50"
            />
            <div className="grid grid-cols-3 gap-2 mb-3">
              <select
                value={itemDraft.item_type}
                onChange={(e) => setItemDraft({ ...itemDraft, item_type: e.target.value })}
                className="bg-j-hover border border-j-border rounded-lg px-3 py-2 text-xs text-j-text outline-none"
              >
                <option value="note">Nota</option>
                <option value="memory">Memória</option>
                <option value="document">Documento</option>
                <option value="fact">Fato / Decisão</option>
              </select>
              <input
                value={itemDraft.category}
                onChange={(e) => setItemDraft({ ...itemDraft, category: e.target.value })}
                placeholder="Categoria"
                className="bg-j-hover border border-j-border rounded-lg px-3 py-2 text-xs text-j-text outline-none"
              />
              <input
                value={itemDraft.tags}
                onChange={(e) => setItemDraft({ ...itemDraft, tags: e.target.value })}
                placeholder="Tags (ex: arquitetura, backend)"
                className="bg-j-hover border border-j-border rounded-lg px-3 py-2 text-xs text-j-text outline-none"
              />
            </div>
            <button
              onClick={createProjectItem}
              disabled={savingItem || !itemDraft.title.trim()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-j-purple/20 hover:bg-j-purple/30 text-white text-xs font-mono border border-j-purple/50 disabled:opacity-40"
            >
              <Save className="w-3.5 h-3.5" />
              {savingItem ? "Salvando..." : "Salvar no Projeto"}
            </button>
          </div>
        )}

        {/* Abas de tipo */}
        <div className="flex flex-wrap items-center gap-1.5 mb-4">
          {[
            { id: "all", label: `Todos (${workspace.counts.total})` },
            { id: "note", label: `Notas (${workspace.counts.note})` },
            { id: "memory", label: `Memórias (${workspace.counts.memory})` },
            { id: "document", label: `Documentos (${workspace.counts.document})` },
            { id: "fact", label: `Fatos (${workspace.counts.fact})` },
            { id: "code", label: "Code Intelligence" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setWsTab(tab.id)}
              className={`text-xs font-mono px-3 py-1 rounded-md border transition-colors ${
                wsTab === tab.id
                  ? "bg-j-purple/20 text-j-purpleBright border-j-purple/50"
                  : "text-j-muted border-j-border hover:text-j-text"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {wsTab === "code" ? (
          <div className="space-y-4">
            {/* Vinculo de Repositorio Local + Scanner */}
            <div className="hud-panel rounded-lg p-5 space-y-3">
              <h3 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider flex items-center gap-2">
                <Code2 className="w-4 h-4" /> Project Scanner & Git Local (100% Offline)
              </h3>
              <div className="flex flex-wrap gap-2">
                <input
                  value={repoInput}
                  onChange={(e) => setRepoInput(e.target.value)}
                  placeholder="C:\Users\Guilherme Bisof\Documents\Projetos\..."
                  className="flex-1 min-w-[260px] bg-j-surface border border-j-border rounded px-3 py-2 text-xs font-mono text-white outline-none focus:border-j-purple/50"
                />
                <button
                  onClick={handleLinkRepo}
                  className="px-3.5 py-2 rounded bg-j-surface hover:bg-j-hover text-xs font-mono text-j-text border border-j-border"
                >
                  Vincular Pasta
                </button>
                <button
                  onClick={() => handleScanRepo(true)}
                  disabled={scanningRepo || !workspace.project.repo_path}
                  className="flex items-center gap-1.5 px-4 py-2 rounded bg-j-purple/25 hover:bg-j-purple/35 text-xs font-mono text-white border border-j-purple/50 disabled:opacity-40"
                >
                  {scanningRepo ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-j-purpleBright" />
                  )}
                  Escanear & Salvar Mapa
                </button>
              </div>
              {codeNotice && (
                <div
                  className={`px-3 py-2 rounded text-xs font-mono border ${
                    codeNotice.error
                      ? "bg-red-500/15 border-red-500/40 text-red-300"
                      : "bg-j-purple/15 border-j-purple/40 text-j-purpleBright"
                  }`}
                >
                  {codeNotice.text}
                </div>
              )}
            </div>

            {scanResult && (
              <>
                {/* Resumo Stack + Frameworks */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="hud-panel rounded-lg p-4">
                    <p className="text-[10px] font-mono text-j-muted mb-1">ARQUIVOS / LINHAS</p>
                    <p className="text-xl font-mono font-bold text-white">
                      {scanResult.scan.total_files}{" "}
                      <span className="text-xs font-normal text-j-muted">
                        ({scanResult.scan.total_code_lines} linhas)
                      </span>
                    </p>
                  </div>
                  <div className="hud-panel rounded-lg p-4">
                    <p className="text-[10px] font-mono text-j-muted mb-1">FRAMEWORKS DETECTADOS</p>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {(scanResult.scan.frameworks || []).length > 0 ? (
                        scanResult.scan.frameworks.map((fw: string) => (
                          <span
                            key={fw}
                            className="px-2 py-0.5 rounded bg-j-purple/15 text-j-purpleBright border border-j-purple/30 text-[10px] font-mono"
                          >
                            {fw}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-j-dim">Nenhum detectado</span>
                      )}
                    </div>
                  </div>
                  <div className="hud-panel rounded-lg p-4">
                    <p className="text-[10px] font-mono text-j-muted mb-1">SÍMBOLOS INDEXADOS</p>
                    <p className="text-xl font-mono font-bold text-white">
                      {scanResult.scan.total_symbols}
                    </p>
                  </div>
                </div>

                {/* Busca de Funcoes / Classes / Rotas */}
                <div className="hud-panel rounded-lg p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider">
                      Busca de Funções, Classes e Rotas
                    </h4>
                    <div className="relative w-64">
                      <Search className="w-3.5 h-3.5 text-j-dim absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        value={symbolQuery}
                        onChange={(e) => handleSearchSymbols(e.target.value)}
                        placeholder="Filtrar símbolo ou arquivo..."
                        className="w-full bg-j-surface border border-j-border rounded pl-8 pr-2.5 py-1.5 text-xs text-white outline-none focus:border-j-purple/50"
                      />
                    </div>
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-j-border bg-j-surface rounded border border-j-border">
                    {(symbolResults || []).slice(0, 50).map((s, idx) => (
                      <div key={`${s.file}-${s.line}-${idx}`} className="px-3 py-1.5 flex items-center justify-between text-xs font-mono">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="px-1.5 py-0.5 rounded bg-j-purple/15 text-j-purpleBright text-[10px] uppercase">
                            {s.kind}
                          </span>
                          <span className="text-white truncate">{s.name}</span>
                        </div>
                        <span className="text-[10px] text-j-dim flex-shrink-0 ml-2">
                          {s.file}:{s.line}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Git Local */}
                {scanResult.git?.is_git_repo && (
                  <div className="hud-panel rounded-lg p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider flex items-center gap-2">
                        <GitBranch className="w-3.5 h-3.5" /> Git Local · branch: {scanResult.git.branch}
                      </h4>
                      <button
                        onClick={handleSuggestCommit}
                        className="px-3 py-1 rounded bg-j-purple/20 hover:bg-j-purple/30 text-j-purpleBright text-[11px] font-mono border border-j-purple/40"
                      >
                        Sugerir Mensagem de Commit
                      </button>
                    </div>
                    {commitSuggestion && (
                      <div className="px-3 py-2 rounded bg-j-surface border border-j-purple/40 text-xs font-mono text-white">
                        {commitSuggestion}
                      </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
                      <div className="bg-j-surface border border-j-border rounded p-3 max-h-48 overflow-y-auto">
                        <p className="text-[10px] text-j-muted mb-2">
                          ALTERAÇÕES LOCAIS ({scanResult.git.changed_files.length})
                        </p>
                        {scanResult.git.changed_files.length === 0 ? (
                          <p className="text-j-dim">Working tree limpo.</p>
                        ) : (
                          scanResult.git.changed_files.map((f: any, i: number) => (
                            <div key={i} className="flex gap-2 py-0.5">
                              <span className="text-amber-400 w-6">{f.status}</span>
                              <span className="text-j-text truncate">{f.file}</span>
                            </div>
                          ))
                        )}
                      </div>
                      <div className="bg-j-surface border border-j-border rounded p-3 max-h-48 overflow-y-auto">
                        <p className="text-[10px] text-j-muted mb-2">ÚLTIMOS COMMITS</p>
                        {scanResult.git.commits.map((c: any) => (
                          <div key={c.hash} className="py-1 border-b border-j-border/50 last:border-0">
                            <span className="text-j-purpleBright mr-2">{c.hash}</span>
                            <span className="text-j-text">{c.message}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="space-y-3">

        {/* Lista de itens do projeto */}
        {loadingWs ? (
          <p className="text-xs text-j-muted">Carregando workspace...</p>
        ) : filteredItems.length === 0 ? (
          <div className="hud-panel rounded-lg p-10 text-center">
            <p className="text-xs font-mono text-j-muted">
              Nenhum item vinculado a este projeto nesta categoria ainda.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {filteredItems.map((item) => (
              <button
                key={item.id}
                onClick={() => navigate(`/knowledge?item=${encodeURIComponent(item.id)}`)}
                className="hud-panel rounded-lg p-4 text-left group"
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-j-purple/15 text-j-purpleBright border border-j-purple/30">
                    {item.item_type}
                  </span>
                  <span className="text-[10px] text-j-dim">
                    {formatDistanceToNow(new Date(item.updated_at || item.created_at), {
                      addSuffix: true,
                      locale: ptBR,
                    })}
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-white group-hover:text-j-purpleBright transition-colors truncate">
                  {item.title}
                </h3>
                <p className="text-xs text-j-muted line-clamp-2 mt-1">{item.content}</p>
              </button>
            ))}
          </div>
        )}
          </div>
        )}
      </div>
    );
  }

  // LISTA DE PROJETOS
  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-bold text-white flex items-center gap-2">
            <FolderGit2 className="w-5 h-5 text-j-purpleBright" /> Gerenciador de Projetos
          </h1>
          <p className="text-xs text-j-muted mt-0.5">
            {store.projects.length}{" "}
            {store.projects.length === 1 ? "projeto cadastrado" : "projetos cadastrados"} · Clique em um projeto para abrir o workspace
          </p>
        </div>
        <div className="flex items-center gap-2">
          {store.projects.length === 0 && !loading && (
            <button
              onClick={seedBaseProjects}
              disabled={seeding}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-j-card hover:bg-j-hover text-j-purpleBright text-xs font-mono border border-j-purple/40 transition-all disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {seeding ? "Inicializando..." : "Criar Projetos Base (4)"}
            </button>
          )}
          <button
            onClick={openCreate}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-j-purple/20
                       hover:bg-j-purple/30 text-white text-sm font-medium
                       transition-all border border-j-purple/50"
          >
            <Plus className="w-4 h-4" /> Novo Projeto
          </button>
        </div>
      </div>

      {/* Formulario de Criacao/Edicao */}
      {showForm && (
        <div className="hud-panel rounded-lg p-5 mb-5 animate-hud-enter">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-white">
              {editId ? "Editar Projeto" : "Iniciar Novo Projeto"}
            </h3>
            <button
              onClick={() => setShowForm(false)}
              className="text-j-muted hover:text-j-text"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 mb-3">
            <div>
              <label className="text-xs text-j-muted mb-1 block">Nome do Projeto</label>
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="Ex: ConnectU, Shardwalker, FullDive..."
                className="w-full bg-j-hover border border-j-border rounded-lg px-3 py-2 text-sm
                           text-j-text placeholder-j-dim outline-none focus:border-j-purple/50"
              />
            </div>
            <div>
              <label className="text-xs text-j-muted mb-1 block">Status</label>
              <select
                value={draft.status}
                onChange={(e) => setDraft({ ...draft, status: e.target.value })}
                className="w-full bg-j-hover border border-j-border rounded-lg px-3 py-2 text-sm
                           text-j-text outline-none focus:border-j-purple/50"
              >
                <option value="active" className="bg-j-card">Ativo</option>
                <option value="planned" className="bg-j-card">Planejado</option>
                <option value="archived" className="bg-j-card">Arquivado</option>
              </select>
            </div>
          </div>

          <div className="mb-4">
            <label className="text-xs text-j-muted mb-1 block">Descrição e Objetivos</label>
            <textarea
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              placeholder="Descreva o propósito central deste projeto..."
              rows={3}
              className="w-full bg-j-hover border border-j-border rounded-lg px-3 py-2 text-sm
                         text-j-text placeholder-j-dim outline-none resize-none focus:border-j-purple/50"
            />
          </div>

          <div className="flex justify-end">
            <button
              onClick={save}
              disabled={saving || !draft.name.trim()}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-j-purple/20
                         text-white text-sm border border-j-purple/50
                         hover:bg-j-purple/30 transition-all disabled:opacity-40"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? "Salvando..." : "Salvar Projeto"}
            </button>
          </div>
        </div>
      )}

      {/* Grid de Projetos */}
      {loading ? (
        <div className="grid grid-cols-2 gap-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-32 bg-j-card rounded-lg animate-pulse border border-j-border" />
          ))}
        </div>
      ) : store.projects.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-j-dim">
          <FolderGit2 className="w-12 h-12 mb-3 opacity-30" />
          <p className="text-sm text-j-muted mb-3">Nenhum projeto inicializado</p>
          <button
            onClick={seedBaseProjects}
            disabled={seeding}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-j-purple/20 hover:bg-j-purple/30 text-white text-xs font-mono border border-j-purple/50"
          >
            <Sparkles className="w-3.5 h-3.5" /> Inicializar ConnectU, Shardwalker, FullDive e J.A.R.B.A.S.
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          {store.projects.map((p) => (
            <div
              key={p.id}
              onClick={() => openWorkspace(p.id)}
              className="group hud-panel rounded-lg p-5 animate-hud-enter cursor-pointer"
            >
              <div className="flex items-start justify-between mb-3">
                <div>
                  <h3 className="text-base font-semibold text-white group-hover:text-j-purpleBright transition-colors">
                    {p.name}
                  </h3>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border mt-1.5 inline-block
                    ${
                      p.status === "active"
                        ? "text-j-emerald bg-j-emerald/10 border-j-emerald/30"
                        : p.status === "planned"
                          ? "text-j-purpleBright bg-j-purple/15 border-j-purple/30"
                          : "text-j-muted bg-j-hover border-j-border"
                    }`}
                  >
                    {p.status === "active"
                      ? "Ativo"
                      : p.status === "planned"
                        ? "Planejado"
                        : "Arquivado"}
                  </span>
                </div>
                <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-all">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      openEdit(p);
                    }}
                    className="p-1.5 text-j-muted hover:text-j-text"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      del(p.id);
                    }}
                    className="p-1.5 text-j-muted hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <p className="text-xs text-j-muted leading-relaxed line-clamp-2 mb-4">
                {p.description || "Sem descrição."}
              </p>
              <div className="flex items-center justify-between text-[10px] font-mono text-j-dim">
                <span>
                  Atualizado{" "}
                  {formatDistanceToNow(new Date(p.updated_at || p.created_at), {
                    addSuffix: true,
                    locale: ptBR,
                  })}
                </span>
                <span className="text-j-purpleBright opacity-0 group-hover:opacity-100 transition-opacity">
                  ABRIR WORKSPACE →
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
