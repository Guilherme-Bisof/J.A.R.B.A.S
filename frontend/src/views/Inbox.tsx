import { useEffect, useState } from "react";
import { learningAPI } from "../api/client";
import type { InboxResponse, LearningSuggestion } from "../types";
import {
  Inbox as InboxIcon,
  Check,
  X,
  GitMerge,
  Sparkles,
  Edit2,
  Loader2,
  AlertTriangle,
  Trash2,
  Tag,
  Folder,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ptBR } from "date-fns/locale";

const STATUS_TABS = [
  { key: "pending", label: "Pendentes" },
  { key: "approved", label: "Aprovados" },
  { key: "merged", label: "Mesclados" },
  { key: "rejected", label: "Rejeitados" },
] as const;

export default function InboxView() {
  const [statusTab, setStatusTab] = useState<string>("pending");
  const [data, setData] = useState<InboxResponse>({
    counts: { pending: 0, approved: 0, merged: 0, rejected: 0 },
    items: [],
  });
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Edicao inline antes de aprovar
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({
    title: "",
    content: "",
    suggested_type: "fact",
    category_name: "general",
    tags: "",
  });

  const loadInbox = async (tab = statusTab) => {
    setLoading(true);
    try {
      const res = await learningAPI.getInbox(tab);
      setData(res.data);
      window.dispatchEvent(new Event("jarbas:inbox-updated"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInbox(statusTab);
  }, [statusTab]);

  const showNotice = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 4000);
  };

  const handleDetectPatterns = async () => {
    setScanning(true);
    try {
      const res = await learningAPI.detectPatterns();
      showNotice(
        res.data.created_count > 0
          ? `${res.data.created_count} novo(s) padrão(ões) detectado(s) no Cofre.`
          : "Nenhum novo padrão recorrente encontrado no momento.",
      );
      await loadInbox(statusTab);
    } finally {
      setScanning(false);
    }
  };

  const startEdit = (s: LearningSuggestion) => {
    setEditingId(s.id);
    setEditDraft({
      title: s.title,
      content: s.content,
      suggested_type: s.suggested_type,
      category_name: s.category_name,
      tags: s.tags,
    });
  };

  const handleApprove = async (s: LearningSuggestion) => {
    setBusyId(s.id);
    try {
      const overrides = editingId === s.id ? editDraft : undefined;
      await learningAPI.approve(s.id, overrides);
      setEditingId(null);
      showNotice(`"${overrides?.title || s.title}" aprovado e salvo no Cofre.`);
      await loadInbox(statusTab);
    } finally {
      setBusyId(null);
    }
  };

  const handleMerge = async (s: LearningSuggestion) => {
    if (!s.duplicate_of_id) return;
    setBusyId(s.id);
    try {
      const extra = editingId === s.id ? editDraft.content : s.content;
      await learningAPI.merge(s.id, s.duplicate_of_id, extra);
      setEditingId(null);
      showNotice(`Mesclado com sucesso em "${s.duplicate_of_title}".`);
      await loadInbox(statusTab);
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (s: LearningSuggestion) => {
    setBusyId(s.id);
    try {
      await learningAPI.reject(s.id);
      if (editingId === s.id) setEditingId(null);
      showNotice(`Sugestão "${s.title}" rejeitada.`);
      await loadInbox(statusTab);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      await learningAPI.remove(id);
      await loadInbox(statusTab);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto animate-fade-in">
      {/* Cabecalho */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
        <div>
          <h1 className="text-xl font-bold text-white flex items-center gap-2.5">
            <InboxIcon className="w-5 h-5 text-j-purpleBright" />
            Knowledge Inbox
          </h1>
          <p className="text-xs text-j-muted mt-1">
            Aprendizados extraídos de conversas e padrões do Cofre aguardando sua validação antes de virar memória permanente.
          </p>
        </div>

        <button
          onClick={handleDetectPatterns}
          disabled={scanning}
          className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-j-purple/20 hover:bg-j-purple/30 text-j-purpleBright text-xs font-mono border border-j-purple/50 transition-colors disabled:opacity-50"
        >
          {scanning ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
          Detectar Padrões no Cofre
        </button>
      </div>

      {feedback && (
        <div className="mb-4 px-4 py-2.5 rounded-lg bg-j-purple/15 border border-j-purple/40 text-xs font-mono text-j-purpleBright">
          {feedback}
        </div>
      )}

      {/* Abas de Status */}
      <div className="flex flex-wrap items-center gap-2 mb-5 border-b border-j-border pb-3">
        {STATUS_TABS.map((t) => {
          const count = data.counts[t.key] || 0;
          const active = statusTab === t.key;
          return (
            <button
              key={t.key}
              onClick={() => setStatusTab(t.key)}
              className={`flex items-center gap-2 px-3 py-1.5 rounded text-xs font-mono border transition-colors ${
                active
                  ? "bg-j-purple/20 text-white border-j-purple/50"
                  : "bg-j-surface text-j-muted border-j-border hover:text-j-text"
              }`}
            >
              <span>{t.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] ${
                  active
                    ? "bg-j-purple/40 text-j-purpleBright"
                    : "bg-j-card text-j-dim"
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Lista */}
      {loading ? (
        <div className="flex items-center justify-center py-16 text-xs font-mono text-j-muted gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-j-purpleBright" />
          Carregando Knowledge Inbox...
        </div>
      ) : data.items.length === 0 ? (
        <div className="hud-panel rounded-lg p-10 text-center space-y-2">
          <p className="text-sm text-white font-medium">
            Nenhuma sugestão nesta fila.
          </p>
          <p className="text-xs text-j-muted max-w-md mx-auto">
            Clique em <span className="text-j-purpleBright font-mono">Aprender</span> no topo de qualquer conversa no Chat ou use <span className="text-j-purpleBright font-mono">Detectar Padrões no Cofre</span> acima.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {data.items.map((item) => {
            const isEditing = editingId === item.id;
            const isBusy = busyId === item.id;

            return (
              <div key={item.id} className="hud-panel rounded-lg p-5 space-y-3">
                {/* Meta superior */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                    <span className="px-2 py-0.5 rounded bg-j-purple/15 text-j-purpleBright border border-j-purple/30 uppercase">
                      {item.suggested_type}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-j-surface text-j-muted border border-j-border flex items-center gap-1">
                      <Folder className="w-2.5 h-2.5" /> {item.category_name}
                    </span>
                    <span className="text-j-dim">
                      ORIGEM: {item.source_type.toUpperCase()} · CONFIANÇA:{" "}
                      {Math.round(item.confidence * 100)}%
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-j-dim">
                    {formatDistanceToNow(new Date(item.created_at), {
                      addSuffix: true,
                      locale: ptBR,
                    })}
                  </span>
                </div>

                {/* Alerta de duplicidade detectada */}
                {item.duplicate_of_id && item.status === "pending" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300">
                    <span className="flex items-center gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
                      Possível duplicidade detectada com:{" "}
                      <strong className="text-white">
                        {item.duplicate_of_title}
                      </strong>
                    </span>
                    <button
                      disabled={isBusy}
                      onClick={() => handleMerge(item)}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-mono text-[11px] border border-amber-500/40"
                    >
                      <GitMerge className="w-3 h-3" /> Mesclar ao existente
                    </button>
                  </div>
                )}

                {/* Conteudo ou Formulario de edicao */}
                {isEditing ? (
                  <div className="space-y-2.5 bg-j-surface border border-j-border rounded p-3">
                    <input
                      value={editDraft.title}
                      onChange={(e) =>
                        setEditDraft({ ...editDraft, title: e.target.value })
                      }
                      className="w-full bg-j-card border border-j-border rounded px-3 py-1.5 text-sm text-white outline-none focus:border-j-purple/50"
                      placeholder="Título"
                    />
                    <textarea
                      rows={4}
                      value={editDraft.content}
                      onChange={(e) =>
                        setEditDraft({ ...editDraft, content: e.target.value })
                      }
                      className="w-full bg-j-card border border-j-border rounded px-3 py-2 text-xs text-j-text outline-none focus:border-j-purple/50"
                      placeholder="Conteúdo"
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={editDraft.suggested_type}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            suggested_type: e.target.value,
                          })
                        }
                        className="bg-j-card border border-j-border rounded px-2.5 py-1.5 text-xs text-j-text outline-none"
                      >
                        <option value="fact">Fato</option>
                        <option value="memory">Memória</option>
                        <option value="note">Nota</option>
                        <option value="preference">Preferência</option>
                      </select>
                      <input
                        value={editDraft.category_name}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            category_name: e.target.value,
                          })
                        }
                        className="bg-j-card border border-j-border rounded px-2.5 py-1.5 text-xs text-j-text outline-none"
                        placeholder="Categoria"
                      />
                      <input
                        value={editDraft.tags}
                        onChange={(e) =>
                          setEditDraft({ ...editDraft, tags: e.target.value })
                        }
                        className="bg-j-card border border-j-border rounded px-2.5 py-1.5 text-xs text-j-text outline-none"
                        placeholder="Tags (ex: python, arquitetura)"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <h3 className="text-sm font-semibold text-white mb-1">
                      {item.title}
                    </h3>
                    <p className="text-xs text-j-muted whitespace-pre-wrap leading-relaxed">
                      {item.content}
                    </p>
                  </div>
                )}

                {/* Tags e acoes */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-j-border">
                  <div className="flex flex-wrap gap-1.5">
                    {(item.tags || "")
                      .split(",")
                      .map((t) => t.trim())
                      .filter(Boolean)
                      .map((t) => (
                        <span
                          key={t}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono bg-j-surface text-j-purpleBright border border-j-border"
                        >
                          <Tag className="w-2.5 h-2.5" /> {t}
                        </span>
                      ))}
                  </div>

                  <div className="flex items-center gap-2">
                    {item.status === "pending" ? (
                      <>
                        <button
                          disabled={isBusy}
                          onClick={() =>
                            isEditing ? setEditingId(null) : startEdit(item)
                          }
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-mono bg-j-surface hover:bg-j-hover text-j-muted hover:text-white border border-j-border"
                        >
                          <Edit2 className="w-3 h-3" />
                          {isEditing ? "Cancelar" : "Editar"}
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={() => handleReject(item)}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-mono bg-j-surface hover:bg-red-500/15 text-j-muted hover:text-red-400 border border-j-border"
                        >
                          <X className="w-3 h-3" /> Rejeitar
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={() => handleApprove(item)}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-mono bg-j-purple/25 hover:bg-j-purple/35 text-white border border-j-purple/60 disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Check className="w-3 h-3 text-j-purpleBright" />
                          )}
                          Aprovar no Cofre
                        </button>
                      </>
                    ) : (
                      <button
                        disabled={isBusy}
                        onClick={() => handleDelete(item.id)}
                        className="flex items-center gap-1 px-2.5 py-1 rounded text-xs font-mono bg-j-surface hover:bg-red-500/15 text-j-muted hover:text-red-400 border border-j-border"
                      >
                        <Trash2 className="w-3 h-3" /> Remover
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
