import { useEffect, useState } from "react";
import { mobileAPI } from "../api/client";
import MarkdownViewer from "../components/MarkdownViewer";
import {
  Smartphone,
  RefreshCw,
  Copy,
  Check,
  Download,
  WifiOff,
  Search,
  Shield,
  KeyRound,
  X,
} from "lucide-react";

const OFFLINE_KEY = "jarbas_offline_vault_v1";

interface OfflineBundle {
  synced_at: string;
  counts: { items: number; projects: number };
  projects: any[];
  items: any[];
}

export default function MobileView() {
  const [pairing, setPairing] = useState<any>(null);
  const [copied, setCopied] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [offlineBundle, setOfflineBundle] = useState<OfflineBundle | null>(() => {
    try {
      const raw = localStorage.getItem(OFFLINE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [offlineQuery, setOfflineQuery] = useState("");
  const [selectedOfflineItem, setSelectedOfflineItem] = useState<any>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const showMsg = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4000);
  };

  useEffect(() => {
    mobileAPI
      .getPairing()
      .then((r) => setPairing(r.data))
      .catch(() => {});
  }, []);

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleRotate = async () => {
    setRotating(true);
    try {
      const res = await mobileAPI.rotateToken();
      setPairing((prev: any) => ({
        ...prev,
        token: res.data.token,
        pairing_url: res.data.pairing_url,
      }));
      showMsg("Novo token gerado. Dispositivos antigos foram desconectados.");
    } finally {
      setRotating(false);
    }
  };

  const handleSyncOffline = async () => {
    setSyncing(true);
    try {
      const res = await mobileAPI.getSyncBundle();
      const jsonStr = JSON.stringify(res.data);
      localStorage.setItem(OFFLINE_KEY, jsonStr);
      setOfflineBundle(res.data);
      showMsg(
        `Cofre offline sincronizado (${res.data.counts.items} registros · ${(jsonStr.length / 1024).toFixed(1)} KB).`,
      );
    } catch {
      showMsg("Não foi possível alcançar o servidor — usando cópia offline salva.");
    } finally {
      setSyncing(false);
    }
  };

  const offlineMatches = (offlineBundle?.items || []).filter((it) => {
    const q = offlineQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      (it.title || "").toLowerCase().includes(q) ||
      (it.content || "").toLowerCase().includes(q) ||
      (it.tags || "").toLowerCase().includes(q)
    );
  });

  const bundleSizeKb = offlineBundle
    ? (JSON.stringify(offlineBundle).length / 1024).toFixed(1)
    : "0";

  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto animate-fade-in space-y-5">
      <div>
        <h1 className="text-xl font-bold text-white flex items-center gap-2.5">
          <Smartphone className="w-5 h-5 text-j-purpleBright" />
          Mobile Companion (PWA) & Cofre Offline
        </h1>
        <p className="text-xs text-j-muted mt-1">
          Conecte seu celular ao mesmo núcleo J.A.R.B.A.S. com autenticação por token e mantenha uma cópia offline de emergência.
        </p>
      </div>

      {notice && (
        <div className="px-4 py-2.5 rounded-lg bg-j-purple/15 border border-j-purple/40 text-xs font-mono text-j-purpleBright">
          {notice}
        </div>
      )}

      {/* Pareamento & Seguranca */}
      <div className="hud-panel rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider flex items-center gap-2">
            <KeyRound className="w-3.5 h-3.5" /> Pareamento Autenticado (Wi-Fi / Tailscale)
          </h2>
          <button
            onClick={handleRotate}
            disabled={rotating}
            className="flex items-center gap-1.5 px-3 py-1 rounded bg-j-surface hover:bg-j-hover text-[11px] font-mono text-j-muted hover:text-white border border-j-border"
          >
            <RefreshCw className={`w-3 h-3 ${rotating ? "animate-spin" : ""}`} />
            Rotacionar Token
          </button>
        </div>

        {pairing ? (
          <div className="space-y-3">
            <div className="bg-j-surface border border-j-border rounded p-3 space-y-2">
              <p className="text-[10px] font-mono text-j-muted">
                LINK DE PAREAMENTO AUTOMÁTICO (ABRA NO CELULAR NA MESMA REDE)
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 text-xs font-mono text-j-purpleBright break-all">
                  {pairing.pairing_url}
                </code>
                <button
                  onClick={() => handleCopy(pairing.pairing_url)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-j-purple/20 hover:bg-j-purple/30 text-white text-xs font-mono border border-j-purple/40 flex-shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? "Copiado" : "Copiar"}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-j-muted">
              <div className="bg-j-surface border border-j-border rounded p-3 space-y-1">
                <p className="font-mono text-[11px] text-white flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-j-purpleBright" /> Instalar como App (Android / iPhone)
                </p>
                <p>
                  Abra o link acima no Chrome (Android) ou Safari (iOS) e toque em{" "}
                  <strong className="text-j-text">Adicionar à Tela Inicial</strong>. O token fica salvo automaticamente no aparelho.
                </p>
              </div>
              <div className="bg-j-surface border border-j-border rounded p-3 space-y-1">
                <p className="font-mono text-[11px] text-white flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-emerald-400" /> Acesso fora de casa (Segurança)
                </p>
                <p>
                  Nunca abra a porta 8000 direto no roteador. Use <strong className="text-j-text">Tailscale</strong> (VPN privada gratuita) para acessar do 4G/5G com criptografia + token.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <p className="text-xs font-mono text-j-muted">
            Servidor principal offline neste momento — use o Cofre Offline abaixo para consultar seus dados salvos.
          </p>
        )}
      </div>

      {/* Sincronizacao Offline */}
      <div className="hud-panel rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xs font-mono text-j-purpleBright uppercase tracking-wider flex items-center gap-2">
              <WifiOff className="w-3.5 h-3.5" /> Cofre Offline no Dispositivo (Emergência / Sem Internet)
            </h2>
            <p className="text-[11px] font-mono text-j-muted mt-1">
              {offlineBundle
                ? `Última sincronização: ${new Date(offlineBundle.synced_at).toLocaleString("pt-BR")} · ${offlineBundle.counts.items} itens · ${bundleSizeKb} KB`
                : "Nenhuma cópia offline salva neste dispositivo ainda."}
            </p>
          </div>
          <button
            onClick={handleSyncOffline}
            disabled={syncing}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-j-purple/25 hover:bg-j-purple/35 text-white text-xs font-mono border border-j-purple/50 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-j-purpleBright" />
            {syncing ? "Sincronizando..." : "Sincronizar Agora"}
          </button>
        </div>

        {offlineBundle && (
          <div className="space-y-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-j-dim absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={offlineQuery}
                onChange={(e) => setOfflineQuery(e.target.value)}
                placeholder="Pesquisar no Cofre Offline (funciona mesmo sem conexão com o PC)..."
                className="w-full bg-j-surface border border-j-border rounded pl-9 pr-3 py-2 text-xs text-white outline-none focus:border-j-purple/50"
              />
            </div>

            {selectedOfflineItem ? (
              <div className="bg-j-surface border border-j-purple/40 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">
                    {selectedOfflineItem.title}
                  </h3>
                  <button
                    onClick={() => setSelectedOfflineItem(null)}
                    className="text-j-muted hover:text-white p-1"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="text-xs text-j-text max-h-80 overflow-y-auto">
                  <MarkdownViewer content={selectedOfflineItem.content || ""} />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-72 overflow-y-auto">
                {offlineMatches.slice(0, 30).map((it) => (
                  <button
                    key={it.id}
                    onClick={() => setSelectedOfflineItem(it)}
                    className="text-left bg-j-surface hover:bg-j-hover border border-j-border hover:border-j-purple/40 rounded p-3 transition-colors"
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono text-j-purpleBright mb-1">
                      <span className="uppercase">{it.item_type}</span>
                      <span className="text-j-dim">{it.category}</span>
                    </div>
                    <p className="text-xs font-semibold text-white truncate">{it.title}</p>
                    <p className="text-[11px] text-j-muted line-clamp-2 mt-0.5">{it.content}</p>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
