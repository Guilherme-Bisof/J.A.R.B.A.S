import { useEffect, useState } from "react";
import { agentsAPI, projectsAPI } from "../api/client";
import MarkdownViewer from "../components/MarkdownViewer";
import type { Project } from "../types";
import {
  Bot,
  Play,
  Loader2,
  Clock,
  Plus,
  Trash2,
  Database,
  Power,
} from "lucide-react";

export default function AgentsView() {
  const [tab, setTab] = useState<"agents" | "scheduler">("agents");
  const [agents, setAgents] = useState<any[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [schedules, setSchedules] = useState<any[]>([]);

  const [selectedAgent, setSelectedAgent] = useState<string>("programmer");
  const [prompt, setPrompt] = useState("");
  const [projectId, setProjectId] = useState("");
  const [saveToInbox, setSaveToInbox] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  const [schedDraft, setSchedDraft] = useState({
    name: "",
    task_type: "agent_prompt",
    agent_id: "planner",
    payload: "",
    schedule_time: "08:00",
  });

  const showMsg = (text: string, error = false) => {
    setNotice({ text, error });
    setTimeout(() => setNotice(null), 4500);
  };

  const load = async () => {
    try {
      const [a, p, s] = await Promise.all([
        agentsAPI.list(),
        projectsAPI.getAll(),
        agentsAPI.listSchedules(),
      ]);
      setAgents(a.data);
      setProjects(p.data);
      setSchedules(s.data);
    } catch {}
  };

  useEffect(() => {
    load();
  }, []);

  const handleRunAgent = async () => {
    if (!prompt.trim() || running) return;
    setRunning(true);
    setResult(null);
    try {
      const res = await agentsAPI.run(selectedAgent, {
        prompt: prompt.trim(),
        project_id: projectId || null,
        save_to_inbox: saveToInbox,
      });
      setResult(res.data);
      if (res.data.inbox_suggestion_id) {
        window.dispatchEvent(new Event("jarbas:inbox-updated"));
        showMsg("Resultado também enviado para o Knowledge Inbox.");
      }
    } catch (err: any) {
      showMsg(err.response?.data?.detail || "Falha ao executar agente.", true);
    } finally {
      setRunning(false);
    }
  };

  const handleAddSchedule = async () => {
    if (!schedDraft.name.trim()) return;
    try {
      await agentsAPI.createSchedule({
        name: schedDraft.name,
        task_type: schedDraft.task_type,
        agent_id: schedDraft.agent_id,
        payload: schedDraft.payload,
        schedule_time: schedDraft.schedule_time || null,
      });
      setSchedDraft({
        name: "",
        task_type: "agent_prompt",
        agent_id: "planner",
        payload: "",
        schedule_time: "08:00",
      });
      showMsg("Tarefa agendada criada.");
      load();
    } catch (err: any) {
      showMsg(err.response?.data?.detail || "Erro ao criar agendamento.", true);
    }
  };

  const handleRunScheduleNow = async (s: any) => {
    try {
      const res = await agentsAPI.runScheduleNow(s.id);
      showMsg(`"${s.name}" executada: ${res.data.output?.slice(0, 90)}`);
      load();
    } catch (err: any) {
      showMsg(err.response?.data?.detail || "Execução bloqueada ou com erro.", true);
      load();
    }
  };

  const activeAgentObj = agents.find((a) => a.id === selectedAgent);

  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto animate-fade-in space-y-5">
      <div>
        <h1 className="text-xl font-bold text-white flex items-center gap-2.5">
          <Bot className="w-5 h-5 text-j-purpleBright" />
          Agentes Especializados & Scheduler
        </h1>
        <p className="text-xs text-j-muted mt-1">
          6 especialistas sobre o mesmo núcleo local (Llama 3 + RAG 2.0) e agendador supervisionado pelo Security Engine.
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
        <button
          onClick={() => setTab("agents")}
          className={`px-3 py-1.5 rounded text-xs font-mono border ${
            tab === "agents"
              ? "bg-j-purple/20 text-white border-j-purple/50"
              : "bg-j-surface text-j-muted border-j-border"
          }`}
        >
          Agentes Especializados (6)
        </button>
        <button
          onClick={() => setTab("scheduler")}
          className={`px-3 py-1.5 rounded text-xs font-mono border ${
            tab === "scheduler"
              ? "bg-j-purple/20 text-white border-j-purple/50"
              : "bg-j-surface text-j-muted border-j-border"
          }`}
        >
          Agendador & Gatilhos ({schedules.length})
        </button>
      </div>

      {tab === "agents" ? (
        <div className="space-y-4">
          {/* Grid dos 6 Agentes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {agents.map((a) => {
              const active = selectedAgent === a.id;
              return (
                <button
                  key={a.id}
                  onClick={() => setSelectedAgent(a.id)}
                  className={`text-left rounded-lg p-4 border transition-colors ${
                    active
                      ? "bg-j-purple/20 border-j-purple/60"
                      : "bg-j-card border-j-border hover:border-j-purple/40"
                  }`}
                >
                  <p className="text-sm font-semibold text-white">{a.name}</p>
                  <p className="text-[10px] font-mono text-j-purpleBright mt-0.5 uppercase">
                    {a.role}
                  </p>
                  <p className="text-xs text-j-muted mt-1.5 line-clamp-2">{a.description}</p>
                </button>
              );
            })}
          </div>

          {/* Console do Agente Selecionado */}
          <div className="hud-panel rounded-lg p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-mono text-j-purpleBright uppercase tracking-wider">
                EXECUTAR // {activeAgentObj?.name || selectedAgent}
              </p>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <select
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="bg-j-surface border border-j-border rounded px-2.5 py-1 text-[11px] font-mono text-j-text outline-none"
                >
                  <option value="">Escopo: Cofre Geral</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      Projeto: {p.name}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-1.5 text-[11px] font-mono text-j-muted cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveToInbox}
                    onChange={(e) => setSaveToInbox(e.target.checked)}
                    className="accent-purple-500"
                  />
                  Enviar ao Inbox
                </label>
              </div>
            </div>

            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={`Descreva a tarefa para o ${activeAgentObj?.name || "Agente"}...`}
              className="w-full bg-j-surface border border-j-border rounded-lg p-3 text-sm text-white outline-none focus:border-j-purple/50"
            />

            <div className="flex justify-end">
              <button
                onClick={handleRunAgent}
                disabled={running || !prompt.trim()}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-j-purple/25 hover:bg-j-purple/35 text-white text-xs font-mono border border-j-purple/50 disabled:opacity-40"
              >
                {running ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Processando...
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 text-j-purpleBright" /> Executar Agente
                  </>
                )}
              </button>
            </div>
          </div>

          {result && (
            <div className="hud-panel rounded-lg p-5 space-y-3">
              <p className="text-[11px] font-mono text-j-purpleBright uppercase">
                RESULTADO // {result.agent_name}
              </p>
              <div className="text-sm text-j-text">
                <MarkdownViewer content={result.answer} />
              </div>
              {result.sources && result.sources.length > 0 && (
                <div className="pt-3 border-t border-j-border flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                  <span className="text-j-purpleBright flex items-center gap-1 mr-1">
                    <Database className="w-3 h-3" /> FONTES:
                  </span>
                  {result.sources.map((s: any, idx: number) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded bg-j-surface border border-j-border text-j-muted"
                    >
                      {s.title}
                      {s.page_number ? ` · Pág. ${s.page_number}` : ""}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="hud-panel rounded-lg p-5 space-y-3">
            <h2 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider flex items-center gap-2">
              <Clock className="w-3.5 h-3.5" /> Novo Agendamento Supervisionado
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
              <input
                value={schedDraft.name}
                onChange={(e) => setSchedDraft({ ...schedDraft, name: e.target.value })}
                placeholder="Nome (ex: Briefing Matinal)"
                className="bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs text-white outline-none"
              />
              <select
                value={schedDraft.task_type}
                onChange={(e) => setSchedDraft({ ...schedDraft, task_type: e.target.value })}
                className="bg-j-surface border border-j-border rounded px-2.5 py-1.5 text-xs font-mono text-j-text outline-none"
              >
                <option value="agent_prompt">Agente Especializado</option>
                <option value="pattern_scan">Detectar Padrões (Inbox)</option>
                <option value="routine">Rotina IoT (ID)</option>
              </select>
              <input
                value={schedDraft.schedule_time}
                onChange={(e) => setSchedDraft({ ...schedDraft, schedule_time: e.target.value })}
                placeholder="HH:MM (ex: 08:00)"
                className="bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs font-mono text-white outline-none"
              />
              <input
                value={schedDraft.payload}
                onChange={(e) => setSchedDraft({ ...schedDraft, payload: e.target.value })}
                placeholder="Prompt do agente ou ID da rotina"
                className="bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs text-white outline-none"
              />
              <button
                onClick={handleAddSchedule}
                className="flex items-center justify-center gap-1 px-3 py-1.5 rounded bg-j-purple/20 hover:bg-j-purple/30 text-j-purpleBright text-xs font-mono border border-j-purple/40"
              >
                <Plus className="w-3.5 h-3.5" /> Agendar
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {schedules.map((s) => (
              <div
                key={s.id}
                className="hud-panel rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">
                    {s.name}{" "}
                    {s.schedule_time && (
                      <span className="text-[10px] font-mono text-j-purpleBright ml-1">
                        [{s.schedule_time}]
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] font-mono text-j-muted">
                    {s.task_type} · status: {s.last_status}
                    {s.last_output ? ` — ${s.last_output.slice(0, 80)}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={async () => {
                      await agentsAPI.toggleSchedule(s.id);
                      load();
                    }}
                    className={`p-1.5 rounded border text-xs ${
                      s.enabled
                        ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                        : "bg-j-surface text-j-dim border-j-border"
                    }`}
                    title={s.enabled ? "Desativar" : "Ativar"}
                  >
                    <Power className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => handleRunScheduleNow(s)}
                    className="flex items-center gap-1 px-3 py-1.5 rounded bg-j-purple/20 hover:bg-j-purple/30 text-white text-xs font-mono border border-j-purple/40"
                  >
                    <Play className="w-3 h-3 text-j-purpleBright" /> Executar Agora
                  </button>
                  <button
                    onClick={async () => {
                      await agentsAPI.deleteSchedule(s.id);
                      load();
                    }}
                    className="text-j-muted hover:text-red-400 p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
