import { useEffect, useState } from "react";
import { desktopAPI } from "../api/client";
import {
  Monitor,
  ShieldAlert,
  ShieldCheck,
  Cpu,
  HardDrive,
  Camera,
  FolderOpen,
  Globe,
  Terminal,
  Trash2,
  Plus,
  RefreshCw,
  ScrollText,
  File,
  Folder,
  ExternalLink,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ptBR } from "date-fns/locale";

export default function DesktopView() {
  const [tab, setTab] = useState<"monitor" | "security" | "audit">("monitor");
  const [metrics, setMetrics] = useState<any>(null);
  const [security, setSecurity] = useState<{
    kill_switch: boolean;
    authorized_paths: any[];
    authorized_apps: any[];
  }>({ kill_switch: false, authorized_paths: [], authorized_apps: [] });
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  // Acoes rapidas
  const [browserQuery, setBrowserQuery] = useState("");
  const [shot, setShot] = useState<{ url: string; width: number; height: number } | null>(null);
  const [dirView, setDirView] = useState<{ path: string; entries: any[] } | null>(null);

  // Formularios de seguranca
  const [newPath, setNewPath] = useState("");
  const [newPathLabel, setNewPathLabel] = useState("");
  const [newApp, setNewApp] = useState({ alias: "", display_name: "", command: "", risk_level: 1 });

  const showMsg = (text: string, error = false) => {
    setNotice({ text, error });
    setTimeout(() => setNotice(null), 4500);
  };

  const loadAll = async () => {
    try {
      const [m, s, a] = await Promise.all([
        desktopAPI.getMetrics(),
        desktopAPI.getSecurity(),
        desktopAPI.getAudit(60),
      ]);
      setMetrics(m.data);
      setSecurity(s.data);
      setAuditLogs(a.data);
    } catch {}
  };

  useEffect(() => {
    loadAll();
    const id = setInterval(() => {
      desktopAPI.getMetrics().then((r) => setMetrics(r.data)).catch(() => {});
    }, 4000);
    return () => clearInterval(id);
  }, []);

  const handleKillSwitch = async () => {
    try {
      const res = await desktopAPI.setKillSwitch(!security.kill_switch);
      setSecurity((prev) => ({ ...prev, kill_switch: res.data.kill_switch }));
      showMsg(
        res.data.kill_switch
          ? "KILL SWITCH ATIVO — todas as ações do Desktop Agent estão bloqueadas."
          : "Kill Switch desativado — ações autorizadas liberadas.",
        res.data.kill_switch,
      );
      desktopAPI.getAudit(60).then((r) => setAuditLogs(r.data));
    } catch {}
  };

  const runAction = async (fn: () => Promise<any>, okMsg: string) => {
    try {
      const res = await fn();
      showMsg(okMsg);
      desktopAPI.getAudit(60).then((r) => setAuditLogs(r.data));
      return res;
    } catch (err: any) {
      showMsg(err.response?.data?.detail || err.message || "Ação bloqueada.", true);
      desktopAPI.getAudit(60).then((r) => setAuditLogs(r.data));
      return null;
    }
  };

  const handleOpenDir = async (path: string) => {
    const res = await runAction(
      () => desktopAPI.listDir(path),
      `Listando pasta autorizada: ${path}`,
    );
    if (res?.data) setDirView(res.data);
  };

  const handleScreenshot = async () => {
    const res = await runAction(
      () => desktopAPI.screenshot(),
      "Captura de tela realizada sob demanda.",
    );
    if (res?.data) setShot({ ...res.data, url: `${res.data.url}?t=${Date.now()}` });
  };

  const handleAddPath = async () => {
    if (!newPath.trim()) return;
    const res = await runAction(
      () => desktopAPI.addPath(newPath.trim(), newPathLabel.trim()),
      "Pasta adicionada à whitelist do Security Engine.",
    );
    if (res) {
      setNewPath("");
      setNewPathLabel("");
      loadAll();
    }
  };

  const handleAddApp = async () => {
    if (!newApp.alias.trim() || !newApp.command.trim()) return;
    const res = await runAction(
      () => desktopAPI.addApp(newApp),
      `Aplicativo "${newApp.display_name || newApp.alias}" autorizado.`,
    );
    if (res) {
      setNewApp({ alias: "", display_name: "", command: "", risk_level: 1 });
      loadAll();
    }
  };

  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto animate-fade-in">
      {/* Cabecalho + Kill Switch */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
        <div>
          <h1 className="text-xl font-bold text-white flex items-center gap-2.5">
            <Monitor className="w-5 h-5 text-j-purpleBright" />
            Desktop Agent & Security Engine
          </h1>
          <p className="text-xs text-j-muted mt-1">
            Controle autorizado do Windows protegido por whitelist, níveis de risco (1–4) e auditoria completa.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={loadAll}
            className="p-2 rounded-lg bg-j-surface hover:bg-j-hover text-j-muted hover:text-white border border-j-border"
            title="Atualizar telemetria"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            onClick={handleKillSwitch}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-mono border transition-colors ${
              security.kill_switch
                ? "bg-red-500/20 text-red-300 border-red-500/60"
                : "bg-j-surface hover:bg-red-500/15 text-j-muted hover:text-red-300 border-j-border"
            }`}
          >
            {security.kill_switch ? (
              <>
                <ShieldAlert className="w-4 h-4 text-red-400" /> KILL SWITCH ATIVO (BLOQUEADO)
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4 text-emerald-400" /> SECURITY ENGINE: ONLINE
              </>
            )}
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`mb-4 px-4 py-2.5 rounded-lg text-xs font-mono border ${
            notice.error
              ? "bg-red-500/15 border-red-500/40 text-red-300"
              : "bg-j-purple/15 border-j-purple/40 text-j-purpleBright"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Abas */}
      <div className="flex items-center gap-2 mb-5 border-b border-j-border pb-3">
        {[
          { k: "monitor", label: "Monitor & Ações" },
          { k: "security", label: "Segurança & Whitelist" },
          { k: "audit", label: `Auditoria (${auditLogs.length})` },
        ].map((item) => (
          <button
            key={item.k}
            onClick={() => setTab(item.k as any)}
            className={`px-3 py-1.5 rounded text-xs font-mono border transition-colors ${
              tab === item.k
                ? "bg-j-purple/20 text-white border-j-purple/50"
                : "bg-j-surface text-j-muted border-j-border hover:text-j-text"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "monitor" && (
        <div className="space-y-5">
          {/* Telemetria Hardware */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="hud-panel rounded-lg p-4">
              <div className="flex items-center justify-between text-[10px] font-mono text-j-muted mb-2">
                <span>CPU</span>
                <Cpu className="w-3.5 h-3.5 text-j-purpleBright" />
              </div>
              <p className="text-2xl font-mono font-bold text-white">
                {metrics ? `${metrics.cpu.percent}%` : "--"}
              </p>
              <p className="text-[11px] font-mono text-j-dim mt-1">
                {metrics
                  ? `${metrics.cpu.cores_physical}C/${metrics.cpu.cores_logical}T · ${metrics.cpu.freq_mhz || "--"} MHz`
                  : "Lendo..."}
              </p>
            </div>

            <div className="hud-panel rounded-lg p-4">
              <div className="flex items-center justify-between text-[10px] font-mono text-j-muted mb-2">
                <span>MEMÓRIA RAM</span>
                <span className="text-j-purpleBright">
                  {metrics ? `${metrics.ram.percent}%` : ""}
                </span>
              </div>
              <p className="text-2xl font-mono font-bold text-white">
                {metrics ? `${metrics.ram.used_gb} GB` : "--"}
              </p>
              <p className="text-[11px] font-mono text-j-dim mt-1">
                {metrics ? `de ${metrics.ram.total_gb} GB totais` : "Lendo..."}
              </p>
            </div>

            <div className="hud-panel rounded-lg p-4">
              <div className="flex items-center justify-between text-[10px] font-mono text-j-muted mb-2">
                <span>GPU DEDICADA</span>
                <span className="text-j-purpleBright">
                  {metrics?.gpu ? `${metrics.gpu.temperature_c}°C` : "N/A"}
                </span>
              </div>
              <p className="text-2xl font-mono font-bold text-white">
                {metrics?.gpu
                  ? `${(metrics.gpu.vram_used_mb / 1024).toFixed(1)} GB`
                  : "--"}
              </p>
              <p className="text-[11px] font-mono text-j-dim mt-1 truncate">
                {metrics?.gpu
                  ? `${metrics.gpu.name} (${(metrics.gpu.vram_total_mb / 1024).toFixed(0)} GB)`
                  : "Sem telemetria NVIDIA"}
              </p>
            </div>

            <div className="hud-panel rounded-lg p-4">
              <div className="flex items-center justify-between text-[10px] font-mono text-j-muted mb-2">
                <span>ARMAZENAMENTO</span>
                <HardDrive className="w-3.5 h-3.5 text-j-purpleBright" />
              </div>
              <div className="space-y-1">
                {(metrics?.disks || []).slice(0, 2).map((d: any) => (
                  <div key={d.mount} className="flex items-center justify-between text-xs font-mono">
                    <span className="text-white">{d.mount}</span>
                    <span className="text-j-muted">
                      {d.used_gb}/{d.total_gb} GB ({d.percent}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Acoes Autorizadas: Apps + Navegador + Tela */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="hud-panel rounded-lg p-5 space-y-4">
              <h2 className="text-xs font-mono text-j-purpleBright tracking-wider uppercase flex items-center gap-2">
                <Terminal className="w-3.5 h-3.5" /> Aplicativos Autorizados (Nível 1)
              </h2>
              <div className="flex flex-wrap gap-2">
                {security.authorized_apps.map((app) => (
                  <button
                    key={app.id}
                    onClick={() =>
                      runAction(
                        () => desktopAPI.openApp(app.alias),
                        `Abrindo ${app.display_name}...`,
                      )
                    }
                    className="px-3 py-1.5 rounded bg-j-surface hover:bg-j-purple/20 text-xs font-mono text-j-text hover:text-white border border-j-border hover:border-j-purple/50 transition-colors"
                  >
                    {app.display_name}
                  </button>
                ))}
              </div>

              <div className="pt-3 border-t border-j-border space-y-2">
                <label className="text-[11px] font-mono text-j-muted flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-j-purpleBright" /> Abrir Pesquisa / URL no Navegador
                </label>
                <div className="flex gap-2">
                  <input
                    value={browserQuery}
                    onChange={(e) => setBrowserQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && browserQuery.trim()) {
                        runAction(
                          () => desktopAPI.browserSearch(browserQuery),
                          "Aberto no navegador padrão.",
                        );
                        setBrowserQuery("");
                      }
                    }}
                    placeholder="Ex: artigos sobre interface cérebro-computador ou https://..."
                    className="flex-1 bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs text-white outline-none focus:border-j-purple/50"
                  />
                  <button
                    onClick={() => {
                      if (!browserQuery.trim()) return;
                      runAction(
                        () => desktopAPI.browserSearch(browserQuery),
                        "Aberto no navegador padrão.",
                      );
                      setBrowserQuery("");
                    }}
                    className="px-3 py-1.5 rounded bg-j-purple/20 hover:bg-j-purple/30 text-j-purpleBright text-xs font-mono border border-j-purple/40"
                  >
                    Abrir
                  </button>
                </div>
              </div>
            </div>

            <div className="hud-panel rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-mono text-j-purpleBright tracking-wider uppercase flex items-center gap-2">
                  <Camera className="w-3.5 h-3.5" /> Captura de Tela Sob Demanda (Nível 2)
                </h2>
                <button
                  onClick={handleScreenshot}
                  className="px-3 py-1.5 rounded bg-j-purple/20 hover:bg-j-purple/30 text-white text-xs font-mono border border-j-purple/50"
                >
                  Capturar Tela
                </button>
              </div>
              {shot ? (
                <div className="space-y-1.5">
                  <img
                    src={shot.url}
                    alt="Captura da tela"
                    className="w-full max-h-48 object-contain rounded border border-j-border bg-black"
                  />
                  <p className="text-[10px] font-mono text-j-dim">
                    Resolução: {shot.width}x{shot.height}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-j-muted py-6 text-center bg-j-surface border border-j-border rounded">
                  Nenhuma captura ativa. O J.A.R.B.A.S. só captura a tela quando você solicita.
                </p>
              )}
            </div>
          </div>

          {/* Explorador de Pastas Autorizadas */}
          <div className="hud-panel rounded-lg p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-mono text-j-purpleBright tracking-wider uppercase flex items-center gap-2">
                <FolderOpen className="w-3.5 h-3.5" /> Pastas Autorizadas (File System Controller)
              </h2>
              <div className="flex flex-wrap gap-2">
                {security.authorized_paths.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => handleOpenDir(p.path)}
                    className="px-2.5 py-1 rounded bg-j-surface hover:bg-j-purple/20 text-xs font-mono text-j-text border border-j-border hover:border-j-purple/50"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {dirView && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-mono text-j-muted bg-j-surface px-3 py-1.5 rounded border border-j-border">
                  <span className="truncate">{dirView.path}</span>
                  <button
                    onClick={() =>
                      runAction(
                        () => desktopAPI.openPath(dirView.path),
                        "Pasta aberta no Windows Explorer.",
                      )
                    }
                    className="flex items-center gap-1 text-j-purpleBright hover:underline flex-shrink-0 ml-2"
                  >
                    <ExternalLink className="w-3 h-3" /> Abrir no Explorer
                  </button>
                </div>
                <div className="max-h-56 overflow-y-auto divide-y divide-j-border bg-j-surface rounded border border-j-border">
                  {dirView.entries.map((entry) => (
                    <div
                      key={entry.path}
                      className="flex items-center justify-between px-3 py-2 text-xs hover:bg-j-hover"
                    >
                      <button
                        onClick={() =>
                          entry.is_dir
                            ? handleOpenDir(entry.path)
                            : runAction(
                                () => desktopAPI.openPath(entry.path),
                                `Abrindo ${entry.name}...`,
                              )
                        }
                        className="flex items-center gap-2 text-left text-j-text hover:text-white truncate"
                      >
                        {entry.is_dir ? (
                          <Folder className="w-3.5 h-3.5 text-j-purpleBright flex-shrink-0" />
                        ) : (
                          <File className="w-3.5 h-3.5 text-j-muted flex-shrink-0" />
                        )}
                        <span className="truncate">{entry.name}</span>
                      </button>
                      <span className="text-[10px] font-mono text-j-dim flex-shrink-0 ml-2">
                        {entry.is_dir
                          ? "PASTA"
                          : `${(entry.size_bytes / 1024).toFixed(1)} KB`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "security" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Whitelist de Pastas */}
          <div className="hud-panel rounded-lg p-5 space-y-3">
            <h2 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider">
              Pastas Autorizadas
            </h2>
            <div className="flex gap-2">
              <input
                value={newPath}
                onChange={(e) => setNewPath(e.target.value)}
                placeholder="C:\Users\Guilherme Bisof\Documents\..."
                className="flex-1 bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs text-white outline-none"
              />
              <input
                value={newPathLabel}
                onChange={(e) => setNewPathLabel(e.target.value)}
                placeholder="Rótulo"
                className="w-28 bg-j-surface border border-j-border rounded px-2.5 py-1.5 text-xs text-white outline-none"
              />
              <button
                onClick={handleAddPath}
                className="px-3 py-1.5 rounded bg-j-purple/20 text-j-purpleBright border border-j-purple/40 text-xs font-mono flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>
            <div className="space-y-2">
              {security.authorized_paths.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between bg-j-surface border border-j-border rounded px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="text-white font-medium">{p.label}</p>
                    <p className="text-[11px] font-mono text-j-muted truncate">{p.path}</p>
                  </div>
                  <button
                    onClick={async () => {
                      await desktopAPI.removePath(p.id);
                      loadAll();
                    }}
                    className="text-j-muted hover:text-red-400 p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Whitelist de Apps */}
          <div className="hud-panel rounded-lg p-5 space-y-3">
            <h2 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider">
              Aplicativos Autorizados
            </h2>
            <div className="grid grid-cols-3 gap-2">
              <input
                value={newApp.alias}
                onChange={(e) => setNewApp({ ...newApp, alias: e.target.value })}
                placeholder="alias (ex: spotify)"
                className="bg-j-surface border border-j-border rounded px-2.5 py-1.5 text-xs text-white outline-none"
              />
              <input
                value={newApp.display_name}
                onChange={(e) => setNewApp({ ...newApp, display_name: e.target.value })}
                placeholder="Nome"
                className="bg-j-surface border border-j-border rounded px-2.5 py-1.5 text-xs text-white outline-none"
              />
              <div className="flex gap-1.5">
                <input
                  value={newApp.command}
                  onChange={(e) => setNewApp({ ...newApp, command: e.target.value })}
                  placeholder="executável"
                  className="flex-1 min-w-0 bg-j-surface border border-j-border rounded px-2.5 py-1.5 text-xs text-white outline-none"
                />
                <button
                  onClick={handleAddApp}
                  className="px-2.5 rounded bg-j-purple/20 text-j-purpleBright border border-j-purple/40"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {security.authorized_apps.map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between bg-j-surface border border-j-border rounded px-3 py-2 text-xs"
                >
                  <div>
                    <p className="text-white font-medium">
                      {a.display_name}{" "}
                      <span className="text-[10px] font-mono text-j-purpleBright">
                        [{a.alias} · Nível {a.risk_level}]
                      </span>
                    </p>
                    <p className="text-[11px] font-mono text-j-muted">{a.command}</p>
                  </div>
                  <button
                    onClick={async () => {
                      await desktopAPI.removeApp(a.id);
                      loadAll();
                    }}
                    className="text-j-muted hover:text-red-400 p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === "audit" && (
        <div className="hud-panel rounded-lg p-5">
          <h2 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider mb-3 flex items-center gap-2">
            <ScrollText className="w-3.5 h-3.5" /> Registro de Auditoria do Security Engine
          </h2>
          {auditLogs.length === 0 ? (
            <p className="text-xs text-j-muted py-6 text-center">Nenhuma ação registrada ainda.</p>
          ) : (
            <div className="divide-y divide-j-border max-h-[520px] overflow-y-auto">
              {auditLogs.map((log) => (
                <div key={log.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-mono text-[11px]">
                      <span
                        className={`px-1.5 py-0.5 rounded uppercase text-[10px] ${
                          log.status === "allowed"
                            ? "bg-emerald-500/15 text-emerald-400"
                            : log.status === "blocked"
                              ? "bg-red-500/15 text-red-400"
                              : "bg-amber-500/15 text-amber-300"
                        }`}
                      >
                        {log.status}
                      </span>
                      <span className="text-white font-semibold">{log.action}</span>
                      <span className="text-j-dim">Nível {log.risk_level}</span>
                    </div>
                    <p className="text-[11px] font-mono text-j-muted truncate mt-0.5">
                      {log.target} {log.details ? `— ${log.details}` : ""}
                    </p>
                  </div>
                  <span className="text-[10px] font-mono text-j-dim flex-shrink-0">
                    {formatDistanceToNow(new Date(log.created_at), {
                      addSuffix: true,
                      locale: ptBR,
                    })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
