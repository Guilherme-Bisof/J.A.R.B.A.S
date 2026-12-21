import { useEffect, useState } from "react";
import { automationAPI } from "../api/client";
import {
  Cpu,
  Power,
  Wifi,
  Plus,
  Trash2,
  Play,
  Zap,
  Clock,
} from "lucide-react";

export default function AutomationView() {
  const [devices, setDevices] = useState<any[]>([]);
  const [routines, setRoutines] = useState<any[]>([]);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  // Wake-on-LAN rapido
  const [wolMac, setWolMac] = useState("");

  // Novo dispositivo
  const [devDraft, setDevDraft] = useState({
    name: "",
    device_type: "esp32",
    protocol: "http",
    address: "",
    room: "escritorio",
    risk_level: 2,
  });

  // Nova rotina
  const [routineDraft, setRoutineDraft] = useState({
    name: "",
    description: "",
    trigger_time: "",
    device_id: "",
    action: "on",
  });

  const showMsg = (text: string, error = false) => {
    setNotice({ text, error });
    setTimeout(() => setNotice(null), 4500);
  };

  const load = async () => {
    try {
      const [d, r] = await Promise.all([
        automationAPI.listDevices(),
        automationAPI.listRoutines(),
      ]);
      setDevices(d.data);
      setRoutines(r.data);
    } catch {}
  };

  useEffect(() => {
    load();
  }, []);

  const handleWol = async () => {
    if (!wolMac.trim()) return;
    try {
      const res = await automationAPI.sendWol(wolMac.trim());
      showMsg(`Pacote mágico Wake-on-LAN enviado para ${res.data.mac} (${res.data.bytes} bytes).`);
    } catch (err: any) {
      showMsg(err.response?.data?.detail || "Falha ao enviar Wake-on-LAN.", true);
    }
  };

  const handleAddDevice = async () => {
    if (!devDraft.name.trim() || !devDraft.address.trim()) return;
    try {
      await automationAPI.createDevice(devDraft);
      setDevDraft({
        name: "",
        device_type: "esp32",
        protocol: "http",
        address: "",
        room: "escritorio",
        risk_level: 2,
      });
      showMsg("Dispositivo IoT cadastrado.");
      load();
    } catch (err: any) {
      showMsg(err.response?.data?.detail || "Erro ao cadastrar dispositivo.", true);
    }
  };

  const handleCommand = async (dev: any, action: string) => {
    try {
      await automationAPI.commandDevice(dev.id, action);
      showMsg(`Comando '${action}' enviado para ${dev.name}.`);
      load();
    } catch (err: any) {
      showMsg(err.response?.data?.detail || `Erro ao acionar ${dev.name}.`, true);
    }
  };

  const handleAddRoutine = async () => {
    if (!routineDraft.name.trim() || !routineDraft.device_id) return;
    try {
      await automationAPI.createRoutine({
        name: routineDraft.name,
        description: routineDraft.description,
        trigger_time: routineDraft.trigger_time || null,
        steps: [{ device_id: routineDraft.device_id, action: routineDraft.action }],
      });
      setRoutineDraft({ name: "", description: "", trigger_time: "", device_id: "", action: "on" });
      showMsg("Rotina automatizada criada.");
      load();
    } catch (err: any) {
      showMsg(err.response?.data?.detail || "Erro ao criar rotina.", true);
    }
  };

  const handleRunRoutine = async (r: any) => {
    try {
      const res = await automationAPI.runRoutine(r.id);
      const okCount = (res.data.results || []).filter((x: any) => x.ok).length;
      showMsg(`Rotina "${r.name}" executada (${okCount}/${res.data.results.length} etapas OK).`);
      load();
    } catch (err: any) {
      showMsg(err.response?.data?.detail || "Rotina bloqueada.", true);
    }
  };

  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto animate-fade-in space-y-5">
      <div>
        <h1 className="text-xl font-bold text-white flex items-center gap-2.5">
          <Cpu className="w-5 h-5 text-j-purpleBright" />
          Automation Engine & IoT
        </h1>
        <p className="text-xs text-j-muted mt-1">
          Controle local de ESP32, Arduino, MQTT, HTTP, Wake-on-LAN e rotinas — protegido pelo Security Engine.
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

      {/* Wake-on-LAN Rapido */}
      <div className="hud-panel rounded-lg p-5 space-y-3">
        <h2 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider flex items-center gap-2">
          <Zap className="w-3.5 h-3.5" /> Wake-on-LAN (Ligar PC na Rede Local)
        </h2>
        <div className="flex flex-wrap gap-2">
          <input
            value={wolMac}
            onChange={(e) => setWolMac(e.target.value)}
            placeholder="MAC Address (ex: AA:BB:CC:DD:EE:FF)"
            className="flex-1 min-w-[240px] bg-j-surface border border-j-border rounded px-3 py-2 text-xs font-mono text-white outline-none focus:border-j-purple/50"
          />
          <button
            onClick={handleWol}
            className="flex items-center gap-1.5 px-4 py-2 rounded bg-j-purple/25 hover:bg-j-purple/35 text-xs font-mono text-white border border-j-purple/50"
          >
            <Power className="w-3.5 h-3.5 text-j-purpleBright" /> Enviar Pacote Mágico
          </button>
        </div>
      </div>

      {/* Dispositivos IoT */}
      <div className="hud-panel rounded-lg p-5 space-y-4">
        <h2 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider flex items-center gap-2">
          <Wifi className="w-3.5 h-3.5" /> Device Manager (ESP32 · MQTT · HTTP · WoL)
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-6 gap-2">
          <input
            value={devDraft.name}
            onChange={(e) => setDevDraft({ ...devDraft, name: e.target.value })}
            placeholder="Nome (ex: Luz Escritório)"
            className="md:col-span-2 bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs text-white outline-none"
          />
          <select
            value={devDraft.protocol}
            onChange={(e) => setDevDraft({ ...devDraft, protocol: e.target.value })}
            className="bg-j-surface border border-j-border rounded px-2.5 py-1.5 text-xs font-mono text-j-text outline-none"
          >
            <option value="http">HTTP (ESP32)</option>
            <option value="mqtt">MQTT (Broker)</option>
            <option value="wol">Wake-on-LAN</option>
          </select>
          <input
            value={devDraft.address}
            onChange={(e) => setDevDraft({ ...devDraft, address: e.target.value })}
            placeholder={
              devDraft.protocol === "wol"
                ? "AA:BB:CC:DD:EE:FF"
                : devDraft.protocol === "mqtt"
                  ? "192.168.1.10:1883/casa/luz"
                  : "http://192.168.1.50/relay"
            }
            className="md:col-span-2 bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs font-mono text-white outline-none"
          />
          <button
            onClick={handleAddDevice}
            className="flex items-center justify-center gap-1 px-3 py-1.5 rounded bg-j-purple/20 hover:bg-j-purple/30 text-j-purpleBright text-xs font-mono border border-j-purple/40"
          >
            <Plus className="w-3.5 h-3.5" /> Cadastrar
          </button>
        </div>

        {devices.length === 0 ? (
          <p className="text-xs text-j-muted py-4 text-center bg-j-surface border border-j-border rounded">
            Nenhum dispositivo cadastrado ainda. Cadastre um PC (WoL), ESP32 (HTTP) ou tópico MQTT acima.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {devices.map((d) => (
              <div key={d.id} className="bg-j-surface border border-j-border rounded-lg p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{d.name}</p>
                    <p className="text-[10px] font-mono text-j-muted truncate">
                      {d.protocol.toUpperCase()} · {d.address}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase ${
                      d.state === "on"
                        ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                        : "bg-j-card text-j-dim border border-j-border"
                    }`}
                  >
                    {d.state}
                  </span>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-j-border">
                  <div className="flex gap-1.5">
                    {d.protocol === "wol" ? (
                      <button
                        onClick={() => handleCommand(d, "wake")}
                        className="px-2.5 py-1 rounded bg-j-purple/20 hover:bg-j-purple/30 text-j-purpleBright text-[11px] font-mono border border-j-purple/40"
                      >
                        Acordar PC
                      </button>
                    ) : (
                      <>
                        <button
                          onClick={() => handleCommand(d, "on")}
                          className="px-2.5 py-1 rounded bg-j-purple/20 hover:bg-j-purple/30 text-white text-[11px] font-mono border border-j-purple/40"
                        >
                          Ligar
                        </button>
                        <button
                          onClick={() => handleCommand(d, "off")}
                          className="px-2.5 py-1 rounded bg-j-card hover:bg-j-hover text-j-muted text-[11px] font-mono border border-j-border"
                        >
                          Desligar
                        </button>
                      </>
                    )}
                  </div>
                  <button
                    onClick={async () => {
                      await automationAPI.deleteDevice(d.id);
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
        )}
      </div>

      {/* Rotinas Automatizadas */}
      <div className="hud-panel rounded-lg p-5 space-y-4">
        <h2 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider flex items-center gap-2">
          <Clock className="w-3.5 h-3.5" /> Rotinas Automatizadas
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
          <input
            value={routineDraft.name}
            onChange={(e) => setRoutineDraft({ ...routineDraft, name: e.target.value })}
            placeholder="Nome (ex: Rotina Noturna)"
            className="bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs text-white outline-none"
          />
          <input
            value={routineDraft.trigger_time}
            onChange={(e) => setRoutineDraft({ ...routineDraft, trigger_time: e.target.value })}
            placeholder="Horário (ex: 22:30)"
            className="bg-j-surface border border-j-border rounded px-3 py-1.5 text-xs font-mono text-white outline-none"
          />
          <select
            value={routineDraft.device_id}
            onChange={(e) => setRoutineDraft({ ...routineDraft, device_id: e.target.value })}
            className="bg-j-surface border border-j-border rounded px-2.5 py-1.5 text-xs text-j-text outline-none"
          >
            <option value="">Selecionar dispositivo...</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select
            value={routineDraft.action}
            onChange={(e) => setRoutineDraft({ ...routineDraft, action: e.target.value })}
            className="bg-j-surface border border-j-border rounded px-2.5 py-1.5 text-xs font-mono text-j-text outline-none"
          >
            <option value="on">Ação: Ligar / Wake</option>
            <option value="off">Ação: Desligar</option>
            <option value="toggle">Ação: Alternar</option>
          </select>
          <button
            onClick={handleAddRoutine}
            disabled={!routineDraft.name.trim() || !routineDraft.device_id}
            className="flex items-center justify-center gap-1 px-3 py-1.5 rounded bg-j-purple/20 hover:bg-j-purple/30 text-j-purpleBright text-xs font-mono border border-j-purple/40 disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" /> Criar Rotina
          </button>
        </div>

        <div className="space-y-2">
          {routines.map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between bg-j-surface border border-j-border rounded-lg px-4 py-3"
            >
              <div>
                <p className="text-sm font-semibold text-white">
                  {r.name}{" "}
                  {r.trigger_time && (
                    <span className="text-[10px] font-mono text-j-purpleBright ml-1">
                      [{r.trigger_time}]
                    </span>
                  )}
                </p>
                <p className="text-[11px] font-mono text-j-muted">
                  {r.steps.length} etapa(s) configurada(s)
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleRunRoutine(r)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-j-purple/25 hover:bg-j-purple/35 text-white text-xs font-mono border border-j-purple/50"
                >
                  <Play className="w-3 h-3 text-j-purpleBright" /> Executar
                </button>
                <button
                  onClick={async () => {
                    await automationAPI.deleteRoutine(r.id);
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
    </div>
  );
}
