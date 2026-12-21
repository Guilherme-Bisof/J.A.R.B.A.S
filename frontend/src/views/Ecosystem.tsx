import { useEffect, useRef, useState } from "react";
import { ecosystemAPI } from "../api/client";
import {
  Layers,
  Plus,
  Save,
  Trash2,
  Link2,
  FileText,
  Download,
  FolderOutput,
  ExternalLink,
} from "lucide-react";

interface CanvasNode {
  id: string;
  title: string;
  content: string;
  x: number;
  y: number;
}

interface CanvasEdge {
  id: string;
  from: string;
  to: string;
}

export default function EcosystemView() {
  const [tab, setTab] = useState<"canvas" | "templates" | "export">("canvas");
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  // Canvas state
  const [canvases, setCanvases] = useState<any[]>([]);
  const [activeCanvas, setActiveCanvas] = useState<any>(null);
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [edges, setEdges] = useState<CanvasEdge[]>([]);
  const [newCanvasName, setNewCanvasName] = useState("");
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const dragRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);

  // Templates state
  const [templates, setTemplates] = useState<any[]>([]);
  const [applyTitleById, setApplyTitleById] = useState<Record<string, string>>({});
  const [showNewTpl, setShowNewTpl] = useState(false);
  const [tplDraft, setTplDraft] = useState({
    name: "",
    category: "general",
    item_type: "note",
    default_tags: "",
    content: "# Título\n\n## Resumo\n\n",
  });

  // Export state
  const [obsidianDir, setObsidianDir] = useState("");
  const [exporting, setExporting] = useState(false);

  const showMsg = (text: string, error = false) => {
    setNotice({ text, error });
    setTimeout(() => setNotice(null), 4500);
  };

  const loadAll = async () => {
    try {
      const [c, t] = await Promise.all([
        ecosystemAPI.listCanvases(),
        ecosystemAPI.listTemplates(),
      ]);
      setCanvases(c.data);
      setTemplates(t.data);
      if (!activeCanvas && c.data.length > 0) {
        selectCanvas(c.data[0]);
      }
    } catch {}
  };

  useEffect(() => {
    loadAll();
  }, []);

  const selectCanvas = (c: any) => {
    setActiveCanvas(c);
    setNodes(c.nodes || []);
    setEdges(c.edges || []);
    setConnectFrom(null);
  };

  const handleCreateCanvas = async () => {
    const name = newCanvasName.trim() || `Quadro ${canvases.length + 1}`;
    const starterNodes: CanvasNode[] = [
      { id: `n-${Date.now()}`, title: "Ideia Central", content: "Arraste este card ou conecte a outros nós.", x: 60, y: 60 },
    ];
    const res = await ecosystemAPI.createCanvas({ name, nodes: starterNodes, edges: [] });
    setNewCanvasName("");
    setCanvases((prev) => [res.data, ...prev]);
    selectCanvas(res.data);
    showMsg(`Canvas "${name}" criado.`);
  };

  const handleSaveCanvas = async () => {
    if (!activeCanvas) return;
    const res = await ecosystemAPI.updateCanvas(activeCanvas.id, { nodes, edges });
    setActiveCanvas(res.data);
    setCanvases((prev) => prev.map((c) => (c.id === res.data.id ? res.data : c)));
    showMsg("Canvas salvo no SQLite.");
  };

  const handleDeleteCanvas = async () => {
    if (!activeCanvas) return;
    if (!confirm(`Deletar o quadro "${activeCanvas.name}" permanentemente?`)) return;
    await ecosystemAPI.deleteCanvas(activeCanvas.id);
    const remaining = canvases.filter((c) => c.id !== activeCanvas.id);
    setCanvases(remaining);
    if (remaining.length > 0) {
      selectCanvas(remaining[0]);
    } else {
      setActiveCanvas(null);
      setNodes([]);
      setEdges([]);
    }
    showMsg(`Quadro "${activeCanvas.name}" removido.`);
  };

  const handleCreateTemplate = async () => {
    if (!tplDraft.name.trim() || !tplDraft.content.trim()) return;
    try {
      await ecosystemAPI.createTemplate(tplDraft);
      setTplDraft({
        name: "",
        category: "general",
        item_type: "note",
        default_tags: "",
        content: "# Título\n\n## Resumo\n\n",
      });
      setShowNewTpl(false);
      showMsg("Novo template criado.");
      const res = await ecosystemAPI.listTemplates();
      setTemplates(res.data);
    } catch (err: any) {
      showMsg(err.response?.data?.detail || "Erro ao criar template.", true);
    }
  };

  const handleDeleteTemplate = async (tpl: any) => {
    if (!confirm(`Remover o template "${tpl.name}"?`)) return;
    await ecosystemAPI.deleteTemplate(tpl.id);
    setTemplates((prev) => prev.filter((t) => t.id !== tpl.id));
    showMsg(`Template "${tpl.name}" removido.`);
  };

  const addNode = () => {
    const idx = nodes.length;
    setNodes((prev) => [
      ...prev,
      {
        id: `n-${Date.now()}-${idx}`,
        title: `Card #${idx + 1}`,
        content: "Escreva sua ideia...",
        x: 80 + (idx % 4) * 230,
        y: 80 + Math.floor(idx / 4) * 160,
      },
    ]);
  };

  const onNodePointerDown = (e: React.PointerEvent, node: CanvasNode) => {
    if ((e.target as HTMLElement).tagName === "INPUT" || (e.target as HTMLElement).tagName === "TEXTAREA" || (e.target as HTMLElement).tagName === "BUTTON") {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      id: node.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: node.x,
      origY: node.y,
    };
  };

  const onNodePointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const { id, startX, startY, origX, origY } = dragRef.current;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    setNodes((prev) =>
      prev.map((n) => (n.id === id ? { ...n, x: Math.max(8, origX + dx), y: Math.max(8, origY + dy) } : n)),
    );
  };

  const onNodePointerUp = () => {
    dragRef.current = null;
  };

  const handleConnectClick = (nodeId: string) => {
    if (!connectFrom) {
      setConnectFrom(nodeId);
      return;
    }
    if (connectFrom !== nodeId) {
      const exists = edges.some((ed) => (ed.from === connectFrom && ed.to === nodeId) || (ed.from === nodeId && ed.to === connectFrom));
      if (!exists) {
        setEdges((prev) => [...prev, { id: `e-${Date.now()}`, from: connectFrom, to: nodeId }]);
      }
    }
    setConnectFrom(null);
  };

  const handleApplyTemplate = async (tpl: any) => {
    const title = (applyTitleById[tpl.id] || "").trim() || `${tpl.name} (${new Date().toLocaleDateString("pt-BR")})`;
    try {
      await ecosystemAPI.applyTemplate(tpl.id, title);
      setApplyTitleById((prev) => ({ ...prev, [tpl.id]: "" }));
      showMsg(`"${title}" criado no Knowledge Vault a partir do template "${tpl.name}".`);
    } catch (err: any) {
      showMsg(err.response?.data?.detail || "Erro ao aplicar template.", true);
    }
  };

  const handleDownloadBackupJson = async () => {
    setExporting(true);
    try {
      const res = await ecosystemAPI.exportJson();
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `jarbas_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showMsg(`Backup JSON baixado (${res.data.counts.items} itens, ${res.data.counts.projects} projetos).`);
    } finally {
      setExporting(false);
    }
  };

  const handleExportObsidian = async () => {
    if (!obsidianDir.trim()) return;
    setExporting(true);
    try {
      const res = await ecosystemAPI.exportObsidian(obsidianDir.trim());
      showMsg(`${res.data.exported_count} nota(s) exportada(s) em Markdown compatível com Obsidian para ${res.data.target_dir}.`);
    } catch (err: any) {
      showMsg(err.response?.data?.detail || "Pasta precisa estar autorizada em 08 // Desktop -> Segurança.", true);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto animate-fade-in space-y-5">
      <div>
        <h1 className="text-xl font-bold text-white flex items-center gap-2.5">
          <Layers className="w-5 h-5 text-j-purpleBright" />
          Ecossistema Studio (Canvas · Templates · Exportação)
        </h1>
        <p className="text-xs text-j-muted mt-1">
          Quadro visual de ideias, templates reutilizáveis do Documento Mestre e exportação soberana para JSON / Obsidian.
        </p>
      </div>

      {notice && (
        <div
          className={`px-4 py-2.5 rounded-lg text-xs font-mono border ${
            notice.error
              ? "bg-red-500/15 border-red-500/40 text-red-300"
              : "bg-j-purple/15 border-j-purple/40 text-j-purpleBright"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Abas */}
      <div className="flex gap-2 border-b border-j-border pb-3">
        {[
          { k: "canvas", label: `Canvas Visual (${canvases.length})` },
          { k: "templates", label: `Templates (${templates.length})` },
          { k: "export", label: "Exportar & API" },
        ].map((t) => (
          <button
            key={t.k}
            onClick={() => setTab(t.k as any)}
            className={`px-3 py-1.5 rounded text-xs font-mono border ${
              tab === t.k
                ? "bg-j-purple/20 text-white border-j-purple/50"
                : "bg-j-surface text-j-muted border-j-border"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "canvas" && (
        <div className="space-y-3 flex-1 flex flex-col min-h-[540px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activeCanvas?.id || ""}
                onChange={(e) => {
                  const found = canvases.find((c) => c.id === e.target.value);
                  if (found) selectCanvas(found);
                }}
                className="bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs font-mono text-white outline-none"
              >
                <option value="">Selecionar Canvas...</option>
                {canvases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                value={newCanvasName}
                onChange={(e) => setNewCanvasName(e.target.value)}
                placeholder="Nome de novo quadro..."
                className="bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs text-white outline-none"
              />
              <button
                onClick={handleCreateCanvas}
                className="flex items-center gap-1 px-3 py-1.5 rounded bg-j-purple/20 text-j-purpleBright text-xs font-mono border border-j-purple/40"
              >
                <Plus className="w-3.5 h-3.5" /> Novo Quadro
              </button>
            </div>

            {activeCanvas && (
              <div className="flex items-center gap-2">
                <button
                  onClick={addNode}
                  className="flex items-center gap-1 px-3 py-1.5 rounded bg-j-surface hover:bg-j-hover text-xs font-mono text-white border border-j-border"
                >
                  <Plus className="w-3.5 h-3.5 text-j-purpleBright" /> Card
                </button>
                <button
                  onClick={handleSaveCanvas}
                  className="flex items-center gap-1 px-3.5 py-1.5 rounded bg-j-purple/25 hover:bg-j-purple/35 text-xs font-mono text-white border border-j-purple/50"
                >
                  <Save className="w-3.5 h-3.5 text-j-purpleBright" /> Salvar
                </button>
                <button
                  onClick={handleDeleteCanvas}
                  title="Deletar quadro atual"
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-j-surface hover:bg-red-500/15 text-xs font-mono text-j-muted hover:text-red-400 border border-j-border"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Deletar Quadro
                </button>
              </div>
            )}
          </div>

          {activeCanvas ? (
            <div className="relative flex-1 min-h-[480px] rounded-lg border border-j-border bg-[#06050a] hud-grid overflow-auto">
              {/* Linhas SVG entre cards conectados */}
              <svg className="absolute inset-0 w-full h-full pointer-events-none">
                {edges.map((ed) => {
                  const a = nodes.find((n) => n.id === ed.from);
                  const b = nodes.find((n) => n.id === ed.to);
                  if (!a || !b) return null;
                  return (
                    <line
                      key={ed.id}
                      x1={a.x + 104}
                      y1={a.y + 52}
                      x2={b.x + 104}
                      y2={b.y + 52}
                      stroke="#a855f7"
                      strokeWidth="2"
                      strokeOpacity="0.65"
                    />
                  );
                })}
              </svg>

              {nodes.map((node) => (
                <div
                  key={node.id}
                  onPointerDown={(e) => onNodePointerDown(e, node)}
                  onPointerMove={onNodePointerMove}
                  onPointerUp={onNodePointerUp}
                  style={{ left: node.x, top: node.y }}
                  className={`absolute w-52 rounded-lg bg-j-surface border p-2.5 cursor-grab active:cursor-grabbing select-none space-y-1.5 ${
                    connectFrom === node.id ? "border-j-purpleBright" : "border-j-border"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <input
                      value={node.title}
                      onChange={(e) =>
                        setNodes((prev) =>
                          prev.map((n) => (n.id === node.id ? { ...n, title: e.target.value } : n)),
                        )
                      }
                      className="flex-1 min-w-0 bg-transparent text-xs font-semibold text-white outline-none"
                    />
                    <button
                      onClick={() => handleConnectClick(node.id)}
                      title="Conectar a outro card"
                      className={`p-1 rounded ${
                        connectFrom === node.id ? "text-j-purpleBright" : "text-j-muted hover:text-white"
                      }`}
                    >
                      <Link2 className="w-3 h-3" />
                    </button>
                    <button
                      onClick={() => {
                        setNodes((prev) => prev.filter((n) => n.id !== node.id));
                        setEdges((prev) => prev.filter((ed) => ed.from !== node.id && ed.to !== node.id));
                      }}
                      className="p-1 text-j-muted hover:text-red-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={node.content}
                    onChange={(e) =>
                      setNodes((prev) =>
                        prev.map((n) => (n.id === node.id ? { ...n, content: e.target.value } : n)),
                      )
                    }
                    className="w-full bg-j-card border border-j-border rounded p-1.5 text-[11px] text-j-muted outline-none resize-none"
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="hud-panel rounded-lg p-10 text-center text-xs text-j-muted">
              Crie seu primeiro Canvas Visual acima para organizar ideias, fluxogramas e conexões.
            </div>
          )}
        </div>
      )}

      {tab === "templates" && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              onClick={() => setShowNewTpl(!showNewTpl)}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-j-purple/20 hover:bg-j-purple/30 text-j-purpleBright text-xs font-mono border border-j-purple/40"
            >
              <Plus className="w-3.5 h-3.5" /> {showNewTpl ? "Fechar Formulário" : "Novo Template"}
            </button>
          </div>

          {showNewTpl && (
            <div className="hud-panel rounded-lg p-4 space-y-2.5">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                <input
                  value={tplDraft.name}
                  onChange={(e) => setTplDraft({ ...tplDraft, name: e.target.value })}
                  placeholder="Nome do template"
                  className="bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs text-white outline-none"
                />
                <input
                  value={tplDraft.category}
                  onChange={(e) => setTplDraft({ ...tplDraft, category: e.target.value })}
                  placeholder="Categoria (ex: projetos)"
                  className="bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs text-white outline-none"
                />
                <select
                  value={tplDraft.item_type}
                  onChange={(e) => setTplDraft({ ...tplDraft, item_type: e.target.value })}
                  className="bg-j-surface border border-j-border rounded px-2.5 py-1.5 text-xs text-j-text outline-none"
                >
                  <option value="note">Nota</option>
                  <option value="memory">Memória</option>
                  <option value="fact">Fato / ADR</option>
                </select>
                <input
                  value={tplDraft.default_tags}
                  onChange={(e) => setTplDraft({ ...tplDraft, default_tags: e.target.value })}
                  placeholder="Tags padrão (ex: dev, spec)"
                  className="bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs text-white outline-none"
                />
              </div>
              <textarea
                rows={4}
                value={tplDraft.content}
                onChange={(e) => setTplDraft({ ...tplDraft, content: e.target.value })}
                className="w-full bg-j-surface border border-j-border rounded p-2.5 text-xs font-mono text-white outline-none"
                placeholder="Conteúdo Markdown do template..."
              />
              <button
                onClick={handleCreateTemplate}
                disabled={!tplDraft.name.trim()}
                className="px-4 py-1.5 rounded bg-j-purple/25 hover:bg-j-purple/35 text-white text-xs font-mono border border-j-purple/50 disabled:opacity-40"
              >
                Salvar Template
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {templates.map((tpl) => (
              <div key={tpl.id} className="hud-panel rounded-lg p-4 flex flex-col justify-between space-y-3">
                <div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-j-purpleBright mb-1">
                    <span className="uppercase">{tpl.category} · {tpl.item_type}</span>
                    <button
                      onClick={() => handleDeleteTemplate(tpl)}
                      title="Remover template"
                      className="text-j-muted hover:text-red-400 p-0.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <h3 className="text-sm font-semibold text-white flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-j-purpleBright" /> {tpl.name}
                  </h3>
                  <pre className="mt-2 p-2 rounded bg-j-surface border border-j-border text-[10px] font-mono text-j-muted max-h-28 overflow-hidden whitespace-pre-wrap">
                    {tpl.content}
                  </pre>
                </div>
                <div className="flex gap-1.5 pt-2 border-t border-j-border">
                  <input
                    value={applyTitleById[tpl.id] || ""}
                    onChange={(e) => setApplyTitleById((prev) => ({ ...prev, [tpl.id]: e.target.value }))}
                    placeholder="Título da nova nota..."
                    className="flex-1 min-w-0 bg-j-surface border border-j-border rounded px-2.5 py-1 text-xs text-white outline-none"
                  />
                  <button
                    onClick={() => handleApplyTemplate(tpl)}
                    className="px-2.5 py-1 rounded bg-j-purple/25 hover:bg-j-purple/35 text-white text-[11px] font-mono border border-j-purple/50 flex-shrink-0"
                  >
                    Usar
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "export" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="hud-panel rounded-lg p-5 space-y-3">
            <h2 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider flex items-center gap-2">
              <Download className="w-3.5 h-3.5" /> Backup Soberano Completo (JSON)
            </h2>
            <p className="text-xs text-j-muted">
              Baixe uma cópia completa de todas as suas notas, memórias, fichas de documentos, projetos e canvas em JSON portátil.
            </p>
            <button
              onClick={handleDownloadBackupJson}
              disabled={exporting}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-j-purple/25 hover:bg-j-purple/35 text-white text-xs font-mono border border-j-purple/50"
            >
              <Download className="w-3.5 h-3.5 text-j-purpleBright" /> Baixar Backup JSON
            </button>
          </div>

          <div className="hud-panel rounded-lg p-5 space-y-3">
            <h2 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider flex items-center gap-2">
              <FolderOutput className="w-3.5 h-3.5" /> Exportar Cofre para Obsidian (.md)
            </h2>
            <p className="text-xs text-j-muted">
              Exporta todo o Cofre em arquivos Markdown com frontmatter YAML e <code>[[Wiki Links]]</code> para uma pasta autorizada no Security Engine.
            </p>
            <div className="flex gap-2">
              <input
                value={obsidianDir}
                onChange={(e) => setObsidianDir(e.target.value)}
                placeholder="Ex: C:\Users\Guilherme Bisof\Documents\Projetos\backup_obsidian"
                className="flex-1 bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs font-mono text-white outline-none"
              />
              <button
                onClick={handleExportObsidian}
                disabled={exporting || !obsidianDir.trim()}
                className="px-3.5 py-1.5 rounded bg-j-purple/25 hover:bg-j-purple/35 text-white text-xs font-mono border border-j-purple/50 disabled:opacity-40"
              >
                Exportar
              </button>
            </div>
          </div>

          <div className="hud-panel rounded-lg p-5 lg:col-span-2 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider">
                API Pública & Documentação OpenAPI (Swagger)
              </h2>
              <p className="text-xs text-j-muted mt-1">
                Todos os 15 módulos do J.A.R.B.A.S. estão expostos via REST/SSE para integrações externas e scripts próprios.
              </p>
            </div>
            <a
              href="/docs"
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-j-surface hover:bg-j-hover text-j-purpleBright text-xs font-mono border border-j-purple/40"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Abrir Swagger (/docs)
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
