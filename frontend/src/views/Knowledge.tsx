import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  vaultAPI,
  linksAPI,
  documentsAPI,
  intelligenceAPI,
  categoriesAPI,
  tagsAPI,
  projectsAPI,
} from "../api/client";
import { useStore } from "../store/useStore";
import type { Knowledge, KnowledgeLink, CategoryItem, TagItem, GraphData, Project, DocumentChunksResponse } from "../types";
import {
  Library,
  Plus,
  Edit2,
  Trash2,
  X,
  Save,
  Tag,
  Link2,
  ChevronLeft,
  Clock,
  Folder,
  Star,
  Search,
  Upload,
  BrainCircuit,
  Loader2,
  Send,
  MessageSquare,
  SlidersHorizontal,
  Eye,
  ArrowUpRight,
  ArrowDownLeft,
  LayoutGrid,
  Network,
  FileText,
  ExternalLink,
  Layers,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ptBR } from "date-fns/locale";
import MarkdownViewer from "../components/MarkdownViewer";
import TaxonomyModal from "../components/TaxonomyModal";
import KnowledgeGraph from "../components/KnowledgeGraph";

type DraftKnowledge = Omit<Knowledge, "id" | "created_at" | "updated_at" | "snippet">;
const EMPTY_DRAFT: DraftKnowledge = {
  title: "",
  category: "general",
  content: "",
  source: "manual",
  tags: "",
  item_type: "note",
  importance: 5,
  project_id: null,
};

const TYPE_FILTERS = [
  { value: "all", label: "Todos" },
  { value: "note", label: "Notas" },
  { value: "memory", label: "Memórias" },
  { value: "document", label: "Documentos" },
  { value: "fact", label: "Fatos" },
] as const;

/** Renderiza snippet FTS5 com <mark>...</mark> de forma segura sem dangerouslySetInnerHTML */
function HighlightedSnippet({ snippet }: { snippet: string }) {
  const parts = snippet.split(/(<mark>.*?<\/mark>)/g);
  return (
    <p className="text-xs text-j-muted line-clamp-3 mb-2 leading-relaxed">
      {parts.map((part, idx) => {
        if (part.startsWith("<mark>") && part.endsWith("</mark>")) {
          return (
            <mark
              key={idx}
              className="bg-j-purple/25 text-j-purpleBright px-0.5 rounded font-medium"
            >
              {part.slice(6, -7)}
            </mark>
          );
        }
        return <span key={idx}>{part}</span>;
      })}
    </p>
  );
}

export default function KnowledgeView() {
  const store = useStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [previewDraft, setPreviewDraft] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftKnowledge>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);

  // Busca FTS5 e filtros
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [tagFilter, setTagFilter] = useState("all");
  const [projectFilter, setProjectFilter] = useState("all");
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [tagsList, setTagsList] = useState<TagItem[]>([]);
  const [projectsList, setProjectsList] = useState<Project[]>([]);
  const [showTaxonomy, setShowTaxonomy] = useState(false);
  const [allVaultItems, setAllVaultItems] = useState<Knowledge[]>([]);
  const [viewMode, setViewMode] = useState<"grid" | "graph">("grid");
  const [graphData, setGraphData] = useState<GraphData>({ nodes: [], edges: [] });

  // Estado do Visualizador e Links
  const [selectedItem, setSelectedItem] = useState<Knowledge | null>(null);
  const [itemLinks, setItemLinks] = useState<KnowledgeLink[]>([]);
  const [loadingLinks, setLoadingLinks] = useState(false);
  const [docTab, setDocTab] = useState<"pdf" | "summary" | "chunks">("pdf");
  const [chunkQuery, setChunkQuery] = useState("");
  const [chunkOffset, setChunkOffset] = useState(0);
  const [loadingChunks, setLoadingChunks] = useState(false);
  const CHUNK_PAGE_SIZE = 10;
  const [docChunks, setDocChunks] = useState<DocumentChunksResponse | null>(null);
  const [newLinkTargetId, setNewLinkTargetId] = useState("");
  const [newLinkType, setNewLinkType] = useState("reference");
  const [savingLink, setSavingLink] = useState(false);

  // Estado de Inteligencia & Upload
  const [processingAI, setProcessingAI] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [analyzerInput, setAnalyzerInput] = useState("");
  const [analyzerAnswer, setAnalyzerAnswer] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [mappingGlobal, setMappingGlobal] = useState(false);
  const [reindexingVec, setReindexingVec] = useState(false);

  const loadTaxonomy = async () => {
    try {
      const [cRes, tRes, allRes, gRes, pRes] = await Promise.all([
        categoriesAPI.getAll(),
        tagsAPI.getAll(),
        vaultAPI.getAll(),
        vaultAPI.getGraph(),
        projectsAPI.getAll(),
      ]);
      setCategories(cRes.data);
      setTagsList(tRes.data);
      setAllVaultItems(allRes.data);
      setGraphData(gRes.data);
      setProjectsList(pRes.data);
    } catch {
      // ignora erro silencioso
    }
  };

  const fetchFiltered = async (
    q = search,
    t = typeFilter,
    c = categoryFilter,
    tg = tagFilter,
    pr = projectFilter,
  ) => {
    setLoading(true);
    try {
      const res = await vaultAPI.search({
        q: q.trim() || undefined,
        item_type: t !== "all" ? t : undefined,
        category: c !== "all" ? c : undefined,
        tag: tg !== "all" ? tg : undefined,
        project_id: pr !== "all" ? pr : undefined,
      });
      store.setKnowledge(res.data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTaxonomy();
  }, []);

  // Deep-link a partir das fontes citadas no Chat (/knowledge?item=<id>)
  useEffect(() => {
    const itemId = searchParams.get("item");
    if (!itemId) return;
    vaultAPI
      .getOne(itemId)
      .then((res) => {
        openViewer(res.data);
        setSearchParams({}, { replace: true });
      })
      .catch(() => {});
  }, [searchParams]);

  // Debounce na busca FTS5 e filtros
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchFiltered(search, typeFilter, categoryFilter, tagFilter, projectFilter);
    }, 180);
    return () => clearTimeout(timer);
  }, [search, typeFilter, categoryFilter, tagFilter, projectFilter]);

  // Funcoes de CRUD
  const openCreate = () => {
    setEditId(null);
    setDraft(EMPTY_DRAFT);
    setPreviewDraft(false);
    setShowForm(true);
    setSelectedItem(null);
  };

  const openEdit = (k: Knowledge) => {
    setEditId(k.id);
    setDraft({
      title: k.title,
      category: k.category,
      content: k.content,
      source: k.source,
      tags: k.tags,
      item_type: k.item_type || "note",
      importance: k.importance || 5,
      project_id: k.project_id,
    });
    setPreviewDraft(false);
    setShowForm(true);
    setSelectedItem(null);
  };

  const save = async () => {
    if (!draft.title.trim()) return;
    setSaving(true);
    try {
      if (editId) {
        const r = await vaultAPI.update(editId, draft);
        store.upsertKnowledge(r.data);
      } else {
        const r = await vaultAPI.create(draft);
        store.upsertKnowledge(r.data);
      }
      setShowForm(false);
      setDraft(EMPTY_DRAFT);
      loadTaxonomy();
    } finally {
      setSaving(false);
    }
  };

  const del = async (id: string) => {
    if (!confirm("Deletar este registro de conhecimento?")) return;
    const item = store.knowledge.find((k) => k.id === id);
    if (item?.item_type === "document") {
      await documentsAPI.delete(id);
    } else {
      await vaultAPI.delete(id);
    }
    store.removeKnowledge(id);
    if (selectedItem?.id === id) setSelectedItem(null);
    loadTaxonomy();
  };

  // Upload de Documento
  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.length) return;
    setUploading(true);
    try {
      const res = await documentsAPI.upload(e.target.files[0]);
      store.upsertKnowledge(res.data);
      loadTaxonomy();
    } catch {
      alert("Erro ao enviar documento.");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  // Processamento Local de Inteligencia
  const handleProcessAI = async () => {
    if (!selectedItem) return;
    setProcessingAI(true);
    try {
      const res = await intelligenceAPI.process(selectedItem.id);
      setSelectedItem(res.data.item);
      store.upsertKnowledge(res.data.item);
      await fetchFiltered();
      await loadTaxonomy();
      const linksRes = await linksAPI.getLinks(selectedItem.id);
      setItemLinks(linksRes.data);
      alert(
        `Processamento Local Finalizado!\nForam extraídos ${res.data.facts_created} fatos novos e as tags foram atualizadas.`,
      );
    } catch (err: any) {
      alert(
        `Falha no Ollama: ${err.response?.data?.detail || "Erro de conexão com o localhost:11434"}`,
      );
    } finally {
      setProcessingAI(false);
    }
  };

  // Knowledge Analyzer
  const handleAnalyze = async () => {
    if (!selectedItem || !analyzerInput.trim()) return;
    setAnalyzing(true);
    setAnalyzerAnswer("");
    try {
      const res = await intelligenceAPI.analyze(selectedItem.id, analyzerInput);
      setAnalyzerAnswer(res.data.answer);
    } catch (err: any) {
      setAnalyzerAnswer(
        "Erro ao analisar documento: " + (err.response?.data?.detail || err.message),
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const loadDocumentChunks = async (
    itemId: string,
    offset = 0,
    q = "",
  ) => {
    setLoadingChunks(true);
    try {
      const r = await documentsAPI.getChunks(itemId, {
        offset,
        limit: CHUNK_PAGE_SIZE,
        q: q.trim() || undefined,
      });
      setDocChunks(r.data);
    } catch {
      setDocChunks(null);
    } finally {
      setLoadingChunks(false);
    }
  };

  // Visualizador e Links
  const openViewer = async (k: Knowledge) => {
    setSelectedItem(k);
    setShowForm(false);
    setAnalyzerAnswer("");
    setAnalyzerInput("");
    setNewLinkTargetId("");
    setDocChunks(null);
    setChunkQuery("");
    setChunkOffset(0);
    const isPdf = (k.title || "").toLowerCase().endsWith(".pdf");
    setDocTab(isPdf ? "pdf" : "summary");
    setLoadingLinks(true);
    try {
      const res = await linksAPI.getLinks(k.id);
      setItemLinks(res.data);
    } catch {
      setItemLinks([]);
    } finally {
      setLoadingLinks(false);
    }
    if (k.item_type === "document") {
      loadDocumentChunks(k.id, 0, "");
    }
  };

  const handleWikiLinkClick = async (targetTitle: string) => {
    const normalized = targetTitle.trim().toLowerCase();
    const localMatch =
      allVaultItems.find((i) => i.title.trim().toLowerCase() === normalized) ||
      store.knowledge.find((i) => i.title.trim().toLowerCase() === normalized);
    if (localMatch) {
      openViewer(localMatch);
      return;
    }
    alert(`Item "[[${targetTitle}]]" ainda não existe no Cofre.`);
  };

  const handleAddLink = async () => {
    if (!selectedItem || !newLinkTargetId) return;
    setSavingLink(true);
    try {
      await linksAPI.create({
        from_id: selectedItem.id,
        to_id: newLinkTargetId,
        link_type: newLinkType,
      });
      const res = await linksAPI.getLinks(selectedItem.id);
      setItemLinks(res.data);
      setNewLinkTargetId("");
    } catch (err: any) {
      alert(err.response?.data?.detail || "Erro ao criar link.");
    } finally {
      setSavingLink(false);
    }
  };

  const handleDeleteLink = async (linkId: string) => {
    if (!selectedItem) return;
    await linksAPI.delete(linkId);
    setItemLinks((prev) => prev.filter((l) => l.id !== linkId));
  };

  const renderTags = (tagsStr: string) => {
    if (!tagsStr) return null;
    const tagList = tagsStr.split(",").map((t) => t.trim()).filter(Boolean);
    return (
      <div className="flex flex-wrap gap-1.5">
        {tagList.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-violet-500/15 text-violet-400 border border-violet-500/20"
          >
            <Tag className="w-2.5 h-2.5" />
            {tag}
          </span>
        ))}
      </div>
    );
  };

  const typeBadge = (type: string) => {
    const map: Record<string, { color: string; label: string }> = {
      note: { color: "text-blue-400 bg-blue-500/15 border-blue-500/20", label: "Nota" },
      memory: { color: "text-emerald-400 bg-emerald-500/15 border-emerald-500/20", label: "Memória" },
      document: { color: "text-amber-400 bg-amber-500/15 border-amber-500/20", label: "Documento" },
      fact: { color: "text-rose-400 bg-rose-500/15 border-rose-500/20", label: "Fato" },
    };
    const m = map[type] || map.note;
    return (
      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border ${m.color}`}>
        {m.label}
      </span>
    );
  };

  // Visualizador de Conteudo
  if (selectedItem) {
    const outgoingLinks = itemLinks.filter((l) => l.from_id === selectedItem.id);
    const backlinks = itemLinks.filter((l) => l.to_id === selectedItem.id);
    const linkCandidates = allVaultItems.filter((i) => i.id !== selectedItem.id);

    return (
      <div className="h-full flex flex-col p-6 overflow-y-auto animate-fade-in">
        <button
          onClick={() => setSelectedItem(null)}
          className="flex items-center gap-1.5 text-j-muted hover:text-j-text text-sm mb-4 transition-colors w-fit"
        >
          <ChevronLeft className="w-4 h-4" /> Voltar ao Cofre
        </button>

        {/* Cabecalho do Item */}
        <div className="hud-panel rounded-lg p-6 mb-4">
          <div className="flex items-start justify-between mb-3">
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-2">
                {typeBadge(selectedItem.item_type || "note")}
                <span className="text-[10px] text-j-muted px-2 py-0.5 rounded-full bg-j-hover border border-j-border">
                  <Folder className="w-2.5 h-2.5 inline mr-1" />
                  {selectedItem.category || "general"}
                </span>
              </div>
              <h1 className="text-xl font-bold text-white mb-1">{selectedItem.title}</h1>
              <div className="flex items-center gap-3 text-[11px] text-j-muted">
                <span className="flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {formatDistanceToNow(new Date(selectedItem.updated_at || selectedItem.created_at), {
                    addSuffix: true,
                    locale: ptBR,
                  })}
                </span>
                {selectedItem.importance > 0 && (
                  <span className="flex items-center gap-1">
                    <Star className="w-3 h-3 text-amber-400" />
                    Importância: {selectedItem.importance}/10
                  </span>
                )}
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleProcessAI}
                disabled={processingAI}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 text-xs font-semibold border border-indigo-500/20 transition-all disabled:opacity-50"
              >
                {processingAI ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Pensando...
                  </>
                ) : (
                  <>
                    <BrainCircuit className="w-3.5 h-3.5" /> J.A.R.B.A.S. Intel
                  </>
                )}
              </button>
              <button
                onClick={() => openEdit(selectedItem)}
                className="p-2 rounded-lg bg-j-hover hover:bg-j-amber/10 text-j-muted hover:text-j-amber transition-all"
              >
                <Edit2 className="w-4 h-4" />
              </button>
              <button
                onClick={() => del(selectedItem.id)}
                className="p-2 rounded-lg bg-j-hover hover:bg-red-500/10 text-j-muted hover:text-red-400 transition-all"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          {selectedItem.tags && (
            <div className="mt-3 pt-3 border-t border-j-border">
              {renderTags(selectedItem.tags)}
            </div>
          )}
        </div>

        {/* Workspace de Documento (Abas: PDF Nativo | Resumo & Notas | Chunks Paginados) */}
        {selectedItem.item_type === "document" ? (
          <div className="hud-panel rounded-lg p-5 mb-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-4 border-b border-j-border">
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setDocTab("pdf")}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-mono border transition-colors ${
                    docTab === "pdf"
                      ? "bg-j-purple/20 text-j-purpleBright border-j-purple/50"
                      : "bg-j-surface text-j-muted border-j-border hover:text-j-text"
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" /> Documento
                </button>
                <button
                  onClick={() => setDocTab("summary")}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-mono border transition-colors ${
                    docTab === "summary"
                      ? "bg-j-purple/20 text-j-purpleBright border-j-purple/50"
                      : "bg-j-surface text-j-muted border-j-border hover:text-j-text"
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" /> Resumo & Notas
                </button>
                <button
                  onClick={() => setDocTab("chunks")}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-mono border transition-colors ${
                    docTab === "chunks"
                      ? "bg-j-purple/20 text-j-purpleBright border-j-purple/50"
                      : "bg-j-surface text-j-muted border-j-border hover:text-j-text"
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" /> Índice ({docChunks?.total_chunks ?? 0} trechos)
                </button>
              </div>

              <div className="flex items-center gap-2 text-[10px] font-mono">
                {docChunks && (
                  <span className="text-j-muted">
                    {docChunks.extension.toUpperCase()} · {docChunks.total_pages} PÁG.
                  </span>
                )}
                {docChunks?.indexing_status === "indexing" ? (
                  <span className="px-2 py-0.5 rounded bg-j-purple/20 text-j-purpleBright border border-j-purple/40 flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" /> INDEXANDO VETORES...
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                    RAG PRONTO
                  </span>
                )}
                {docChunks?.file_exists && (
                  <a
                    href={documentsAPI.fileUrl(selectedItem.id)}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-j-surface hover:bg-j-hover text-j-text border border-j-border transition-colors"
                  >
                    <ExternalLink className="w-3 h-3" /> Abrir original
                  </a>
                )}
              </div>
            </div>

            {docTab === "pdf" && (
              <div>
                {docChunks?.file_exists && selectedItem.title.toLowerCase().endsWith(".pdf") ? (
                  <iframe
                    src={documentsAPI.fileUrl(selectedItem.id)}
                    title={selectedItem.title}
                    className="w-full h-[640px] rounded border border-j-border bg-[#0b0912]"
                  />
                ) : (
                  <div className="bg-j-surface border border-j-border rounded p-6 text-center space-y-2">
                    <p className="text-xs text-j-muted font-mono">
                      Visualização embutida nativa disponível para arquivos PDF.
                    </p>
                    <div className="flex justify-center gap-2 pt-2">
                      <button
                        onClick={() => setDocTab("summary")}
                        className="px-3 py-1.5 rounded text-xs font-mono bg-j-purple/20 text-j-purpleBright border border-j-purple/40"
                      >
                        Ver Resumo
                      </button>
                      <button
                        onClick={() => setDocTab("chunks")}
                        className="px-3 py-1.5 rounded text-xs font-mono bg-j-card text-j-text border border-j-border"
                      >
                        Pesquisar Trechos
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {docTab === "summary" && (
              <div>
                {selectedItem.content ? (
                  <MarkdownViewer
                    content={selectedItem.content}
                    onWikiLinkClick={handleWikiLinkClick}
                  />
                ) : (
                  <span className="text-sm text-j-muted italic">Sem resumo ou notas.</span>
                )}
              </div>
            )}

            {docTab === "chunks" && (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-j-dim absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      value={chunkQuery}
                      onChange={(e) => {
                        const val = e.target.value;
                        setChunkQuery(val);
                        setChunkOffset(0);
                        loadDocumentChunks(selectedItem.id, 0, val);
                      }}
                      placeholder="Buscar palavra dentro do documento ou digite o número da página (ex: 12)..."
                      className="w-full bg-j-surface border border-j-border rounded pl-9 pr-3 py-2 text-xs text-white outline-none focus:border-j-purple/50"
                    />
                  </div>
                </div>

                {loadingChunks ? (
                  <div className="flex items-center justify-center py-8 text-xs font-mono text-j-muted gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-j-purpleBright" /> Carregando trechos...
                  </div>
                ) : !docChunks || docChunks.chunks.length === 0 ? (
                  <p className="text-xs text-j-muted italic py-4">
                    Nenhum trecho encontrado para este filtro.
                  </p>
                ) : (
                  <>
                    <div className="space-y-2 max-h-[440px] overflow-y-auto pr-1">
                      {docChunks.chunks.map((ch) => (
                        <div
                          key={ch.id}
                          className="bg-j-surface border border-j-border rounded-md p-3"
                        >
                          <div className="flex items-center justify-between text-[10px] font-mono text-j-purpleBright mb-1">
                            <span>
                              TRECHO #{ch.chunk_index + 1}
                              {ch.page_number ? ` · PÁG. ${ch.page_number}` : ""}
                            </span>
                            <span className="text-j-dim">{ch.char_count} chars</span>
                          </div>
                          <p className="text-xs text-j-text/90 whitespace-pre-wrap leading-relaxed">
                            {ch.content}
                          </p>
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-j-border text-[11px] font-mono text-j-muted">
                      <span>
                        Mostrando {chunkOffset + 1}–{chunkOffset + docChunks.chunks.length} de{" "}
                        {docChunks.filtered_chunks ?? docChunks.total_chunks} trechos
                      </span>
                      <div className="flex gap-2">
                        <button
                          disabled={chunkOffset === 0}
                          onClick={() => {
                            const next = Math.max(0, chunkOffset - CHUNK_PAGE_SIZE);
                            setChunkOffset(next);
                            loadDocumentChunks(selectedItem.id, next, chunkQuery);
                          }}
                          className="px-2.5 py-1 rounded bg-j-surface border border-j-border hover:border-j-purple/40 disabled:opacity-40"
                        >
                          Anterior
                        </button>
                        <button
                          disabled={!docChunks.has_more}
                          onClick={() => {
                            const next = chunkOffset + CHUNK_PAGE_SIZE;
                            setChunkOffset(next);
                            loadDocumentChunks(selectedItem.id, next, chunkQuery);
                          }}
                          className="px-2.5 py-1 rounded bg-j-surface border border-j-border hover:border-j-purple/40 disabled:opacity-40"
                        >
                          Próxima
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        ) : (
          /* Conteudo Markdown padrao para Notas, Memorias e Fatos */
          <div className="hud-panel rounded-lg p-6 mb-4">
            <h2 className="text-xs font-semibold text-j-muted uppercase tracking-wider mb-3">
              Conteúdo
            </h2>
            {selectedItem.content ? (
              <MarkdownViewer
                content={selectedItem.content}
                onWikiLinkClick={handleWikiLinkClick}
              />
            ) : (
              <span className="text-sm text-j-muted italic">Sem conteúdo.</span>
            )}
          </div>
        )}

        {/* Painel de Links e Backlinks */}
        <div className="hud-panel rounded-lg p-5 mb-4">
          <h2 className="text-xs font-semibold text-j-muted uppercase tracking-wider mb-3 flex items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5" /> Conexões e Backlinks ({itemLinks.length})
          </h2>

          {/* Adicionar link manual */}
          <div className="flex gap-2 mb-4">
            <select
              value={newLinkTargetId}
              onChange={(e) => setNewLinkTargetId(e.target.value)}
              className="flex-1 bg-j-hover border border-j-border rounded-lg px-3 py-1.5 text-xs text-j-text outline-none"
            >
              <option value="">Conectar com outro item...</option>
              {linkCandidates.map((c) => (
                <option key={c.id} value={c.id} className="bg-j-card">
                  [{c.item_type}] {c.title}
                </option>
              ))}
            </select>
            <select
              value={newLinkType}
              onChange={(e) => setNewLinkType(e.target.value)}
              className="bg-j-hover border border-j-border rounded-lg px-2.5 py-1.5 text-xs text-j-text outline-none"
            >
              <option value="reference">reference</option>
              <option value="related">related</option>
              <option value="parent">parent</option>
              <option value="child">child</option>
            </select>
            <button
              onClick={handleAddLink}
              disabled={!newLinkTargetId || savingLink}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-j-amber/10 hover:bg-j-amber/20 text-j-amber text-xs font-medium border border-j-amber/20 disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" /> Vincular
            </button>
          </div>

          {loadingLinks ? (
            <p className="text-xs text-j-muted">Carregando links...</p>
          ) : itemLinks.length === 0 ? (
            <p className="text-xs text-j-muted italic">
              Nenhum link conectado. Use [[Título]] no texto ou vincule manualmente acima.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-[11px] font-semibold text-j-muted mb-2 flex items-center gap-1">
                  <ArrowUpRight className="w-3 h-3 text-j-amber" /> Links de Saída ({outgoingLinks.length})
                </p>
                <div className="space-y-1.5">
                  {outgoingLinks.length === 0 ? (
                    <p className="text-[11px] text-j-dim italic">Nenhum</p>
                  ) : (
                    outgoingLinks.map((link) => (
                      <div
                        key={link.id}
                        className="flex items-center justify-between bg-j-hover rounded-lg px-3 py-2 border border-transparent hover:border-j-amber/20 group"
                      >
                        <button
                          onClick={() => {
                            const target = allVaultItems.find((k) => k.id === link.to_id);
                            if (target) openViewer(target);
                          }}
                          className="flex items-center gap-2 text-left min-w-0 flex-1"
                        >
                          <Link2 className="w-3 h-3 text-j-amber flex-shrink-0" />
                          <span className="text-xs text-j-text group-hover:text-white truncate">
                            {link.linked_title}
                          </span>
                        </button>
                        <div className="flex items-center gap-1.5 ml-2">
                          <span className="text-[10px] text-j-muted px-1.5 py-0.5 rounded bg-j-card">
                            {link.link_type}
                          </span>
                          <button
                            onClick={() => handleDeleteLink(link.id)}
                            className="opacity-0 group-hover:opacity-100 text-j-muted hover:text-red-400"
                            title="Remover link"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div>
                <p className="text-[11px] font-semibold text-j-muted mb-2 flex items-center gap-1">
                  <ArrowDownLeft className="w-3 h-3 text-j-cyan" /> Backlinks ({backlinks.length})
                </p>
                <div className="space-y-1.5">
                  {backlinks.length === 0 ? (
                    <p className="text-[11px] text-j-dim italic">Nenhum</p>
                  ) : (
                    backlinks.map((link) => (
                      <div
                        key={link.id}
                        className="flex items-center justify-between bg-j-hover rounded-lg px-3 py-2 border border-transparent hover:border-j-cyan/20 group"
                      >
                        <button
                          onClick={() => {
                            const target = allVaultItems.find((k) => k.id === link.from_id);
                            if (target) openViewer(target);
                          }}
                          className="flex items-center gap-2 text-left min-w-0 flex-1"
                        >
                          <Link2 className="w-3 h-3 text-j-cyan flex-shrink-0" />
                          <span className="text-xs text-j-text group-hover:text-white truncate">
                            {link.linked_title}
                          </span>
                        </button>
                        <div className="flex items-center gap-1.5 ml-2">
                          <span className="text-[10px] text-j-muted px-1.5 py-0.5 rounded bg-j-card">
                            {link.link_type}
                          </span>
                          <button
                            onClick={() => handleDeleteLink(link.id)}
                            className="opacity-0 group-hover:opacity-100 text-j-muted hover:text-red-400"
                            title="Remover link"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Knowledge Analyzer (Ollama) */}
        <div className="hud-panel rounded-lg p-5 mb-8">
          <h2 className="text-xs font-mono font-semibold text-j-purpleBright uppercase tracking-[0.14em] mb-4 flex items-center gap-1.5">
            <MessageSquare className="w-4 h-4" /> Knowledge Analyzer
          </h2>

          <div className="flex gap-2 items-end bg-j-surface border border-j-border rounded-xl p-2 mb-4 focus-within:border-indigo-500/50 transition-colors">
            <textarea
              value={analyzerInput}
              onChange={(e) => setAnalyzerInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleAnalyze();
                }
              }}
              placeholder="Pergunte algo específico sobre este documento..."
              rows={1}
              style={{ minHeight: 40, maxHeight: 120 }}
              className="flex-1 bg-transparent text-sm text-j-text placeholder-j-dim resize-none outline-none px-3 py-2 leading-relaxed"
            />
            <button
              onClick={handleAnalyze}
              disabled={!analyzerInput.trim() || analyzing}
              className="p-2.5 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 transition-all border border-indigo-500/20 disabled:opacity-30 flex-shrink-0"
            >
              {analyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </button>
          </div>

          {analyzing && (
            <div className="flex items-center gap-2 text-indigo-400 text-sm p-4 bg-indigo-500/5 rounded-xl border border-indigo-500/10">
              <Loader2 className="w-4 h-4 animate-spin" />
              Analisando documento...
            </div>
          )}

          {!analyzing && analyzerAnswer && (
            <div className="p-4 bg-indigo-500/5 rounded-xl border border-indigo-500/10">
              <MarkdownViewer content={analyzerAnswer} onWikiLinkClick={handleWikiLinkClick} />
            </div>
          )}
        </div>
      </div>
    );
  }

  // LISTA / GRID
  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto">
      {showTaxonomy && (
        <TaxonomyModal
          onClose={() => setShowTaxonomy(false)}
          onChanged={() => {
            loadTaxonomy();
            fetchFiltered();
          }}
        />
      )}

      {/* Header */}
      <div className="mb-5">
        <div className="flex items-center justify-between mb-4">
          <h1 className="text-xl font-bold text-white flex items-center gap-2">
            <Library className="w-5 h-5 text-j-purpleBright" /> Knowledge Vault
          </h1>
          <div className="flex items-center gap-2">
            {/* Alternar Lista / Grafo */}
            <div className="flex items-center bg-j-card border border-j-border rounded-lg p-0.5">
              <button
                onClick={() => setViewMode("grid")}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-mono transition-colors ${
                  viewMode === "grid"
                    ? "bg-j-purple/20 text-j-purpleBright"
                    : "text-j-muted hover:text-j-text"
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" /> Lista
              </button>
              <button
                onClick={() => {
                  setViewMode("graph");
                  loadTaxonomy();
                }}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-mono transition-colors ${
                  viewMode === "graph"
                    ? "bg-j-purple/20 text-j-purpleBright"
                    : "text-j-muted hover:text-j-text"
                }`}
              >
                <Network className="w-3.5 h-3.5" /> Grafo
              </button>
            </div>

            <button
              onClick={() => setShowTaxonomy(true)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-j-card hover:bg-j-hover text-j-text text-xs font-medium border border-j-border transition-all"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-j-purpleBright" />
              Categorias & Tags
            </button>
            <button
              onClick={async () => {
                try {
                  setReindexingVec(true);
                  const res = await intelligenceAPI.reindexEmbeddings();
                  alert(
                    `Indexação vetorial concluída!\n${res.data.indexed_items}/${res.data.total_items} itens indexados (${res.data.total_vectors} vetores locais).`,
                  );
                } catch {
                  alert("Erro ao indexar vetores. Verifique se o Ollama está ativo com nomic-embed-text.");
                } finally {
                  setReindexingVec(false);
                }
              }}
              disabled={reindexingVec}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-j-card hover:bg-j-hover text-j-purpleBright text-xs font-medium border border-j-border hover:border-j-purple/40 transition-all disabled:opacity-50"
              title="Gerar embeddings locais (nomic-embed-text) para busca semântica"
            >
              {reindexingVec ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BrainCircuit className="w-3.5 h-3.5" />}
              {reindexingVec ? "Indexando..." : "Indexar Vetores"}
            </button>
            <button
              onClick={async () => {
                try {
                  setMappingGlobal(true);
                  const res = await intelligenceAPI.runGlobalRelationships();
                  alert(
                    `Mapeamento concluído! Novas conexões neurais descobertas: ${res.data.new_connections}`,
                  );
                  await Promise.all([fetchFiltered(), loadTaxonomy()]);
                } catch {
                  alert("Erro ao mapear conexões.");
                } finally {
                  setMappingGlobal(false);
                }
              }}
              disabled={mappingGlobal}
              className="flex items-center gap-2 px-3 py-2 rounded-lg bg-j-hover hover:bg-j-purple/20 text-j-purpleBright text-xs font-medium border border-j-purple/30 transition-all disabled:opacity-50"
            >
              {mappingGlobal ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BrainCircuit className="w-3.5 h-3.5" />}
              {mappingGlobal ? "Mapeando..." : "Mapear Cérebro"}
            </button>
            <button
              onClick={openCreate}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-j-purple/20 hover:bg-j-purple/30 text-white text-xs font-medium border border-j-purple/50 transition-all"
            >
              <Plus className="w-3.5 h-3.5" /> Novo Registro
            </button>
            <label className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-j-card hover:bg-j-hover text-j-purpleBright text-xs font-medium border border-j-border hover:border-j-purple/40 transition-all cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {uploading ? "Enviando..." : "Upload Arquivo"}
              <input
                type="file"
                className="hidden"
                accept=".pdf,.docx,.xlsx,.txt,.md,.csv,.json,.py,.js,.ts,.html,.css"
                onChange={handleUpload}
              />
            </label>
          </div>
        </div>

        {/* Barra de busca FTS5 + Filtros */}
        <div className="space-y-2.5">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-j-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Busca global offline (FTS5) — ignora acentos, ranqueia por relevância..."
              className="w-full bg-j-card border border-j-border rounded-lg pl-10 pr-3 py-2.5 text-sm text-j-text outline-none focus:border-j-amber/30 transition-colors"
            />
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              {TYPE_FILTERS.map((tf) => (
                <button
                  key={tf.value}
                  onClick={() => setTypeFilter(tf.value)}
                  className={`text-xs px-3 py-1 rounded-md font-mono border transition-all ${
                    typeFilter === tf.value
                      ? "bg-j-purple/20 text-j-purpleBright border-j-purple/50"
                      : "text-j-muted border-j-border hover:text-j-text"
                  }`}
                >
                  {tf.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="bg-j-card border border-j-border rounded-lg px-2.5 py-1 text-xs text-j-text outline-none"
              >
                <option value="all">Todas Categorias</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.name} className="bg-j-card">
                    {c.name} ({c.count})
                  </option>
                ))}
              </select>

              <select
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                className="bg-j-card border border-j-border rounded-lg px-2.5 py-1 text-xs text-j-text outline-none"
              >
                <option value="all">Todas Tags</option>
                {tagsList.map((t) => (
                  <option key={t.id} value={t.name} className="bg-j-card">
                    #{t.name} ({t.count})
                  </option>
                ))}
              </select>

              <select
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                className="bg-j-card border border-j-border rounded-lg px-2.5 py-1 text-xs text-j-text outline-none"
              >
                <option value="all">Todos Projetos</option>
                {projectsList.map((p) => (
                  <option key={p.id} value={p.id} className="bg-j-card">
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Formulario Criar/Editar */}
      {showForm && (
        <div className="bg-j-card border border-j-border rounded-xl p-5 mb-5 animate-fade-in">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-white">
              {editId ? "Editar Conhecimento" : "Adicionar Conhecimento"}
            </h3>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPreviewDraft(!previewDraft)}
                className={`flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border transition-all ${
                  previewDraft
                    ? "bg-j-amber/15 text-j-amber border-j-amber/30"
                    : "text-j-muted border-j-border hover:text-j-text"
                }`}
              >
                <Eye className="w-3 h-3" /> {previewDraft ? "Editar" : "Preview"}
              </button>
              <button onClick={() => setShowForm(false)} className="text-j-muted hover:text-j-text">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <input
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            placeholder="Título"
            className="w-full bg-j-hover border border-j-border rounded-lg px-3 py-2 text-sm text-j-text mb-2 outline-none focus:border-j-amber/30 transition-colors"
          />
          {previewDraft ? (
            <div className="w-full min-h-[150px] bg-j-surface border border-j-border rounded-lg p-4 mb-2">
              <MarkdownViewer content={draft.content || "*Sem conteúdo.*"} />
            </div>
          ) : (
            <textarea
              value={draft.content}
              onChange={(e) => setDraft({ ...draft, content: e.target.value })}
              placeholder="Conteúdo em Markdown (use [[Título]] para criar Wiki Links automáticos)"
              rows={6}
              className="w-full bg-j-hover border border-j-border rounded-lg px-3 py-2 text-sm text-j-text mb-2 outline-none focus:border-j-amber/30 transition-colors font-mono"
            />
          )}
          <div className="grid grid-cols-4 gap-2 mb-3">
            <input
              value={draft.tags}
              onChange={(e) => setDraft({ ...draft, tags: e.target.value })}
              placeholder="Tags (ex: python, react)"
              className="bg-j-hover border border-j-border rounded-lg px-3 py-2 text-sm text-j-text outline-none focus:border-j-purple/50 transition-colors"
            />
            <input
              value={draft.category}
              onChange={(e) => setDraft({ ...draft, category: e.target.value })}
              placeholder="Categoria"
              className="bg-j-hover border border-j-border rounded-lg px-3 py-2 text-sm text-j-text outline-none focus:border-j-purple/50 transition-colors"
            />
            <select
              value={draft.item_type}
              onChange={(e) => setDraft({ ...draft, item_type: e.target.value })}
              className="bg-j-hover border border-j-border rounded-lg px-3 py-2 text-sm text-j-text outline-none focus:border-j-purple/50 transition-colors"
            >
              <option value="note">Nota</option>
              <option value="memory">Memória</option>
              <option value="document">Documento</option>
              <option value="fact">Fato</option>
            </select>
            <select
              value={draft.project_id || ""}
              onChange={(e) =>
                setDraft({ ...draft, project_id: e.target.value || null })
              }
              className="bg-j-hover border border-j-border rounded-lg px-3 py-2 text-sm text-j-text outline-none focus:border-j-purple/50 transition-colors"
            >
              <option value="">Sem Projeto (Geral)</option>
              {projectsList.map((p) => (
                <option key={p.id} value={p.id} className="bg-j-card">
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <button
            onClick={save}
            disabled={saving}
            className="flex items-center gap-2 bg-j-purple/20 hover:bg-j-purple/30 text-white border border-j-purple/50 px-4 py-2 rounded-lg text-sm font-medium transition-all disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? "Salvando..." : "Salvar"}
          </button>
        </div>
      )}

      {/* Graph View ou Grid de Cards */}
      {viewMode === "graph" ? (
        <KnowledgeGraph
          data={graphData}
          onSelectNode={(nodeId) => {
            const target =
              allVaultItems.find((i) => i.id === nodeId) ||
              store.knowledge.find((i) => i.id === nodeId);
            if (target) openViewer(target);
          }}
        />
      ) : loading ? (
        <p className="text-j-muted text-sm">Carregando cofre...</p>
      ) : store.knowledge.length === 0 ? (
        <div className="flex-1 flex items-center justify-center">
          <p className="text-j-muted text-sm">
            {search || typeFilter !== "all" || categoryFilter !== "all" || tagFilter !== "all"
              ? "Nenhum item encontrado para os filtros atuais."
              : "O cofre está vazio. Crie seu primeiro registro!"}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          {store.knowledge.map((k) => (
            <div
              key={k.id}
              onClick={() => openViewer(k)}
              className="group hud-panel rounded-lg p-5 cursor-pointer animate-hud-enter"
            >
              <div className="flex justify-between items-start mb-2">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 mb-1">
                    {typeBadge(k.item_type || "note")}
                  </div>
                  <h3 className="text-sm font-semibold text-white truncate group-hover:text-j-purpleBright transition-colors">
                    {k.title}
                  </h3>
                </div>
                <div className="flex gap-1 ml-2 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      openEdit(k);
                    }}
                    className="p-1 rounded hover:bg-j-hover"
                  >
                    <Edit2 className="w-3 h-3 text-j-muted hover:text-j-text" />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      del(k.id);
                    }}
                    className="p-1 rounded hover:bg-j-hover"
                  >
                    <Trash2 className="w-3 h-3 text-j-muted hover:text-red-400" />
                  </button>
                </div>
              </div>

              {k.snippet ? (
                <HighlightedSnippet snippet={k.snippet} />
              ) : (
                <p className="text-xs text-j-muted line-clamp-3 mb-2">{k.content}</p>
              )}

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  {k.tags && (
                    <span className="text-[10px] text-violet-400 bg-violet-500/10 px-1.5 py-0.5 rounded-full">
                      #{k.tags.split(",")[0].trim()}
                    </span>
                  )}
                  {k.category && k.category !== "general" && (
                    <span className="text-[10px] text-j-muted bg-j-hover px-1.5 py-0.5 rounded-full">
                      {k.category}
                    </span>
                  )}
                </div>
                <span className="text-[10px] text-j-dim">
                  {formatDistanceToNow(new Date(k.updated_at || k.created_at), {
                    addSuffix: true,
                    locale: ptBR,
                  })}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
