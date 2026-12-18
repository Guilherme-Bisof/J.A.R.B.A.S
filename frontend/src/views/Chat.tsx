import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { chatAPI, projectsAPI } from "../api/client";
import { useStore } from "../store/useStore";
import type { Message, Project } from "../types";
import {
  Plus,
  Send,
  Trash2,
  MessageSquare,
  Bot,
  User,
  Loader2,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Database,
  Cpu,
  Network,
  Bell,
  X,
  FolderGit2,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ptBR } from "date-fns/locale";
import MarkdownViewer from "../components/MarkdownViewer";
import JarbasCore from "../components/JarbasCore";

export default function Chat() {
  const store = useStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const [input, setInput] = useState("");
  const [ttsOn, setTtsOn] = useState(false);
  const [listening, setListening] = useState(false);
  const [loadingConvs, setLoadingConvs] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [toast, setToast] = useState<{ convId: string; title: string } | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectScope, setProjectScope] = useState<string>(
    () => searchParams.get("project") || "",
  );
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const recRef = useRef<any>(null);

  const isActiveTyping = Boolean(
    store.activeConvId && store.typingByConv[store.activeConvId],
  );
  const activeConv = store.conversations.find((c) => c.id === store.activeConvId) || null;
  const activeConvProject = activeConv?.project_id
    ? projects.find((p) => p.id === activeConv.project_id) || null
    : null;

  // Carrega projetos e sincroniza query param ?project=
  useEffect(() => {
    projectsAPI.getAll().then((r) => setProjects(r.data)).catch(() => {});
  }, []);

  useEffect(() => {
    const qp = searchParams.get("project");
    if (qp) {
      setProjectScope(qp);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams]);

  // Carrega conversas ao montar ou ao trocar escopo de projeto
  useEffect(() => {
    setLoadingConvs(true);
    chatAPI.getConversations(projectScope || undefined).then((r) => {
      store.setConversations(r.data);
      setLoadingConvs(false);
    });
  }, [projectScope]);

  // Carrega mensagens quando a conversa ativa muda (protegido contra race condition)
  useEffect(() => {
    const convId = store.activeConvId;
    if (!convId) return;
    let cancelled = false;
    setLoadingMsgs(true);
    chatAPI.getMessages(convId).then((r) => {
      if (!cancelled && useStore.getState().activeConvId === convId) {
        store.setMessages(r.data);
        setLoadingMsgs(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [store.activeConvId]);

  // Auto-scroll
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [store.messages, isActiveTyping]);

  const newConversation = async () => {
    const r = await chatAPI.createConversation("New Conversation", projectScope || null);
    store.addConversation(r.data);
    store.setActiveConv(r.data.id);
    store.setMessages([]);
  };

  const deleteConversation = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await chatAPI.deleteConversation(id);
    store.removeConversation(id);
    if (store.activeConvId === id) store.setActiveConv(null);
  };

  const send = async () => {
    const text = input.trim();
    const targetConvId = store.activeConvId;
    if (!text || !targetConvId || store.typingByConv[targetConvId]) return;

    setInput("");
    const tempId = `temp-${Date.now()}`;
    store.pushMessage({
      id: tempId,
      conversation_id: targetConvId,
      role: "user",
      content: text,
      created_at: new Date().toISOString(),
    });
    store.setConvTyping(targetConvId, true);

    try {
      const r = await chatAPI.send(targetConvId, text);
      const currentState = useStore.getState();
      const targetConv = currentState.conversations.find((c) => c.id === targetConvId);
      const resolvedTitle =
        targetConv && targetConv.title !== "New Conversation"
          ? targetConv.title
          : r.data.user_message.content.slice(0, 45) +
            (r.data.user_message.content.length > 45 ? "…" : "");

      if (targetConv) {
        currentState.updateConversation({
          ...targetConv,
          title: resolvedTitle,
          updated_at: new Date().toISOString(),
        });
      }

      // So injeta na tela se o usuario AINDA estiver nessa mesma conversa
      if (currentState.activeConvId === targetConvId) {
        currentState.replaceMessage(tempId, r.data.user_message);
        currentState.pushMessage(r.data.assistant_message);
      } else {
        // Usuario mudou de chat -> marca como nao lido e dispara notificacao HUD
        currentState.markConvUnread(targetConvId);
        setToast({ convId: targetConvId, title: resolvedTitle });
      }

      // TTS apenas se o usuario ainda estiver no chat ativo
      if (ttsOn && currentState.activeConvId === targetConvId && "speechSynthesis" in window) {
        const utt = new SpeechSynthesisUtterance(
          r.data.assistant_message.content,
        );
        utt.lang = "pt-BR";
        utt.rate = 1.05;
        window.speechSynthesis.speak(utt);
      }
    } catch {
      const currentState = useStore.getState();
      if (currentState.activeConvId === targetConvId) {
        currentState.pushMessage({
          id: Date.now().toString(),
          conversation_id: targetConvId,
          role: "assistant",
          content:
            "Falha ao conectar ao backend do J.A.R.B.A.S. Verifique se o servidor e o Ollama estão ativos.",
          created_at: new Date().toISOString(),
        });
      }
    } finally {
      useStore.getState().setConvTyping(targetConvId, false);
    }
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  const toggleVoice = () => {
    const SR =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SR) {
      alert("Speech recognition not supported. Use Chrome or Edge.");
      return;
    }
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const rec = new SR();
    rec.lang = "pt-BR";
    rec.continuous = false;
    rec.onresult = (e: any) => setInput((p) => p + e.results[0][0].transcript);
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    rec.start();
    recRef.current = rec;
    setListening(true);
  };

  return (
    <div className="flex h-full">
      {/*  Barra lateral  */}
      <div className="w-56 flex-shrink-0 bg-j-surface border-r border-j-border flex flex-col">
        <div className="p-3 space-y-2 border-b border-j-border">
          <button
            onClick={newConversation}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg
                       bg-j-cyan/10 hover:bg-j-cyan/20 text-j-cyan text-sm font-medium
                       transition-all border border-j-cyan/20"
          >
            <Plus className="w-4 h-4" /> New Chat
          </button>
          <select
            value={projectScope}
            onChange={(e) => {
              setProjectScope(e.target.value);
              store.setActiveConv(null);
            }}
            className="w-full bg-j-card border border-j-border rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-j-text outline-none focus:border-j-purple/50"
            title="Filtrar e isolar contexto do Chat por Projeto"
          >
            <option value="">ESCOPO // GERAL (COFRE)</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id} className="bg-j-card">
                PROJETO // {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {loadingConvs ? (
            [1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-9 bg-j-hover rounded-lg animate-pulse"
              />
            ))
          ) : store.conversations.length === 0 ? (
            <p className="text-center text-xs text-j-muted py-8">
              No conversations
            </p>
          ) : (
            store.conversations.map((c) => {
              const isConvTyping = Boolean(store.typingByConv[c.id]);
              const isConvUnread = Boolean(store.unreadByConv[c.id]);
              return (
                <div
                  key={c.id}
                  onClick={() => store.setActiveConv(c.id)}
                  className={`group flex items-center gap-2 px-3 py-2.5 rounded-lg cursor-pointer
                                transition-all ${
                                  store.activeConvId === c.id
                                    ? "bg-j-cyan/10 border border-j-cyan/20 text-j-cyan"
                                    : "border border-transparent text-j-muted hover:bg-j-hover hover:text-j-text"
                                }`}
                >
                  {isConvTyping ? (
                    <Loader2 className="w-3.5 h-3.5 flex-shrink-0 animate-spin text-j-purpleBright" />
                  ) : (
                    <MessageSquare className="w-3.5 h-3.5 flex-shrink-0" />
                  )}
                  <span className="text-xs flex-1 truncate">{c.title}</span>
                  {isConvUnread && !isConvTyping && (
                    <span
                      className="w-2 h-2 rounded-full bg-j-purpleBright flex-shrink-0 animate-core-pulse"
                      title="Nova resposta disponível"
                    />
                  )}
                  <button
                    onClick={(e) => deleteConversation(c.id, e)}
                    className="opacity-0 group-hover:opacity-100 hover:text-red-400 transition-all"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/*  Chat area  */}
      <div className="relative flex-1 flex flex-col min-w-0">
        {/* Notificacao HUD quando outro chat termina em segundo plano */}
        {toast && (
          <div className="absolute top-4 right-5 z-30 hud-panel rounded-lg px-4 py-3 flex items-center gap-3 max-w-sm animate-hud-enter">
            <Bell className="w-4 h-4 text-j-purpleBright flex-shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-mono text-j-purpleBright tracking-wider">
                RESPOSTA PRONTA
              </p>
              <p className="text-xs text-white truncate">{toast.title}</p>
            </div>
            <button
              onClick={() => {
                store.setActiveConv(toast.convId);
                setToast(null);
              }}
              className="px-2.5 py-1 rounded bg-j-purple/20 hover:bg-j-purple/30 text-j-purpleBright text-[11px] font-mono border border-j-purple/40"
            >
              Abrir
            </button>
            <button
              onClick={() => setToast(null)}
              className="text-j-muted hover:text-j-text"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {!store.activeConvId ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-5 text-center p-8 animate-hud-enter">
            <JarbasCore size="lg" active />
            <div>
              <p className="text-[10px] font-mono text-j-purpleBright tracking-[0.22em] uppercase mb-1.5">
                NEURAL_LINK // STANDBY
              </p>
              <h2 className="text-xl font-bold text-white mb-1">
                J.A.R.B.A.S. Pronto
              </h2>
              <p className="text-j-muted text-sm max-w-xs">
                Inicie uma conversa para consultar o Cofre local, planejar projetos ou analisar documentos.
              </p>
            </div>
            <button
              onClick={newConversation}
              className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-j-purple/15
                         hover:bg-j-purple/25 text-j-purpleBright font-mono text-xs tracking-wider uppercase transition-all border border-j-purple/40"
            >
              <Plus className="w-4 h-4" /> Nova Conversa
            </button>
          </div>
        ) : (
          <>
            {/* Banner de contexto isolado do Projeto */}
            {activeConvProject && (
              <div className="px-6 py-2 bg-j-surface border-b border-j-border flex items-center justify-between text-[11px] font-mono">
                <span className="flex items-center gap-2 text-j-purpleBright">
                  <FolderGit2 className="w-3.5 h-3.5" />
                  CONTEXTO ISOLADO // PROJETO: {activeConvProject.name}
                </span>
                <span className="text-[10px] text-j-muted">
                  RAG restrito aos itens deste projeto
                </span>
              </div>
            )}

            {/* Mensagens */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {loadingMsgs ? (
                <div className="flex justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-j-cyan/40" />
                </div>
              ) : store.messages.length === 0 ? (
                <p className="text-center text-j-muted text-sm py-12">
                  Conversation started. Send your first message.
                </p>
              ) : (
                store.messages.map((m) => <Bubble key={m.id} msg={m} />)
              )}

              {isActiveTyping && (
                <div className="flex gap-3 items-start animate-hud-enter">
                  <Avatar assistant />
                  <div className="hud-panel rounded-lg px-4 py-3 flex items-center gap-3">
                    <div className="flex gap-1 items-end h-4">
                      <div className="w-1 h-4 bg-j-purple rounded-sm eq-1" />
                      <div className="w-1 h-4 bg-j-purpleBright rounded-sm eq-2" />
                      <div className="w-1 h-4 bg-j-purple rounded-sm eq-3" />
                      <div className="w-1 h-4 bg-j-purpleBright rounded-sm eq-4" />
                    </div>
                    <span className="text-[10px] font-mono tracking-[0.16em] text-j-purpleBright">
                      PROCESSANDO...
                    </span>
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>

            {/* Input */}
            <div className="p-4 border-t border-j-border">
              <div className="flex gap-2 items-end bg-j-card border border-j-border rounded-xl p-2">
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKey}
                  placeholder="Message J.A.R.B.A.S.  —  Shift+Enter for new line"
                  rows={1}
                  style={{ minHeight: 36, maxHeight: 160 }}
                  className="flex-1 bg-transparent text-sm text-j-text placeholder-j-dim
                             resize-none outline-none px-2 py-1 leading-relaxed"
                  onInput={(e) => {
                    const t = e.currentTarget;
                    t.style.height = "auto";
                    t.style.height = Math.min(t.scrollHeight, 160) + "px";
                  }}
                />
                <div className="flex gap-1.5 flex-shrink-0">
                  {/* TTS toggle */}
                  <button
                    onClick={() => setTtsOn(!ttsOn)}
                    title={
                      ttsOn ? "Disable voice output" : "Enable voice output"
                    }
                    className={`p-2 rounded-lg transition-all ${
                      ttsOn
                        ? "bg-j-cyan/10 text-j-cyan border border-j-cyan/30"
                        : "text-j-muted hover:text-j-text hover:bg-j-hover"
                    }`}
                  >
                    {ttsOn ? (
                      <Volume2 className="w-4 h-4" />
                    ) : (
                      <VolumeX className="w-4 h-4" />
                    )}
                  </button>

                  {/* Input por voz */}
                  <button
                    onClick={toggleVoice}
                    title={listening ? "Stop listening" : "Voice input"}
                    className={`p-2 rounded-lg transition-all ${
                      listening
                        ? "bg-red-400/10 text-red-400 border border-red-400/30 animate-pulse"
                        : "text-j-muted hover:text-j-text hover:bg-j-hover"
                    }`}
                  >
                    {listening ? (
                      <MicOff className="w-4 h-4" />
                    ) : (
                      <Mic className="w-4 h-4" />
                    )}
                  </button>

                  {/* Enviar */}
                  <button
                    onClick={send}
                    disabled={!input.trim() || isActiveTyping}
                    className="p-2 rounded-lg bg-j-cyan/10 hover:bg-j-cyan/20 text-j-cyan
                               transition-all border border-j-cyan/20
                               disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    {isActiveTyping ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
              <p className="text-[10px] text-center text-j-dim mt-2">
                Enter to send · Shift+Enter for newline · Mic for voice input ·
                Speaker for voice output
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Avatar({ assistant = false }: { assistant?: boolean }) {
  return (
    <div
      className={`w-7 h-7 rounded-md flex items-center justify-center flex-shrink-0 mt-0.5 ${
        assistant
          ? "bg-j-hover border border-j-purple/50 text-j-purpleBright"
          : "bg-j-card border border-j-border text-j-muted"
      }`}
    >
      {assistant ? (
        <Bot className="w-3.5 h-3.5" />
      ) : (
        <User className="w-3.5 h-3.5" />
      )}
    </div>
  );
}

function Bubble({ msg }: { msg: Message }) {
  const isUser = msg.role === "user";
  const navigate = useNavigate();
  const sources = msg.sources || [];

  return (
    <div
      className={`flex gap-3 items-start ${isUser ? "flex-row-reverse" : ""}`}
    >
      <Avatar assistant={!isUser} />
      <div
        className={`max-w-[80%] flex flex-col gap-1.5 ${isUser ? "items-end" : "items-start"}`}
      >
        <div
          className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
            isUser
              ? "bg-j-cyan/10 border border-j-cyan/20 text-j-text rounded-tr-sm whitespace-pre-wrap"
              : "bg-j-card border border-j-border text-j-text rounded-tl-sm"
          }`}
        >
          {isUser ? msg.content : <MarkdownViewer content={msg.content} />}

          {/* Rodape deterministico de origem / fontes da resposta */}
          {!isUser && (
            <div className="mt-3 pt-2.5 border-t border-j-border/80 flex flex-wrap items-center gap-1.5">
              {sources.length > 0 ? (
                <>
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono tracking-wider text-j-purpleBright mr-1">
                    <Database className="w-3 h-3" />
                    FONTES DO COFRE:
                  </span>
                  {sources.map((src) => (
                    <button
                      key={`${src.id}-${src.via}`}
                      type="button"
                      onClick={() => navigate(`/knowledge?item=${encodeURIComponent(src.id)}`)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono border transition-colors ${
                        src.via === "graph"
                          ? "bg-j-surface text-j-muted border-j-border hover:border-j-purple/50 hover:text-j-purpleBright"
                          : "bg-j-purple/15 text-j-purpleBright border-j-purple/40 hover:bg-j-purple/25"
                      }`}
                      title={
                        src.via === "graph"
                          ? `Puxado via grafo (${src.link_type || "link"}) — clique para abrir`
                          : `Match direto no Cofre (${src.item_type}) — clique para abrir`
                      }
                    >
                      {src.via === "graph" && <Network className="w-2.5 h-2.5" />}
                      <span>{src.title}</span>
                    </button>
                  ))}
                </>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[10px] font-mono tracking-wider text-j-muted">
                  <Cpu className="w-3 h-3 text-j-dim" />
                  ORIGEM // CONHECIMENTO INTERNO (LLAMA3 LOCAL)
                </span>
              )}
            </div>
          )}
        </div>
        <span className="text-[10px] text-j-dim px-1">
          {formatDistanceToNow(new Date(msg.created_at), { addSuffix: true, locale: ptBR })}
        </span>
      </div>
    </div>
  );
}
