import { Routes, Route, NavLink, useLocation } from "react-router-dom";
import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  MessageSquare,
  FileText,
  Brain,
  ChevronLeft,
  ChevronRight,
  FolderGit2,
  Library,
  Inbox as InboxIcon,
  Monitor,
  Cpu,
  Smartphone,
  Bot,
  Layers,
} from "lucide-react";
import Dashboard from "./views/Dashboard";
import Chat from "./views/Chat";
import Notes from "./views/Notes";
import MemoryView from "./views/Memory";
import Projects from "./views/Projects";
import Knowledge from "./views/Knowledge";
import InboxView from "./views/Inbox";
import DesktopView from "./views/Desktop";
import AutomationView from "./views/Automation";
import MobileView from "./views/Mobile";
import AgentsView from "./views/Agents";
import EcosystemView from "./views/Ecosystem";
import JarbasCore from "./components/JarbasCore";
import { learningAPI } from "./api/client";

const NAV = [
  { to: "/", code: "01", label: "Dashboard", sys: "COMMAND_CENTER", icon: LayoutDashboard, end: true },
  { to: "/chat", code: "02", label: "Chat", sys: "NEURAL_LINK", icon: MessageSquare, end: false },
  { to: "/knowledge", code: "03", label: "Knowledge", sys: "UNIFIED_VAULT", icon: Library, end: false },
  { to: "/notes", code: "04", label: "Notes", sys: "MARKDOWN_NOTES", icon: FileText, end: false },
  { to: "/memory", code: "05", label: "Memory", sys: "MEMORY_CORE", icon: Brain, end: false },
  { to: "/projects", code: "06", label: "Projects", sys: "PROJECT_HUB", icon: FolderGit2, end: false },
  { to: "/inbox", code: "07", label: "Inbox", sys: "LEARNING_INBOX", icon: InboxIcon, end: false },
  { to: "/desktop", code: "08", label: "Desktop", sys: "DESKTOP_SECURITY", icon: Monitor, end: false },
  { to: "/automation", code: "09", label: "Automation", sys: "IOT_AUTOMATION", icon: Cpu, end: false },
  { to: "/mobile", code: "10", label: "Mobile", sys: "MOBILE_PWA", icon: Smartphone, end: false },
  { to: "/agents", code: "11", label: "Agents", sys: "AGENT_SWARM", icon: Bot, end: false },
  { to: "/studio", code: "12", label: "Studio", sys: "ECOSYSTEM_STUDIO", icon: Layers, end: false },
];

const MOBILE_BOTTOM_NAV = [
  { to: "/chat", label: "Chat", icon: MessageSquare },
  { to: "/knowledge", label: "Cofre", icon: Library },
  { to: "/automation", label: "Auto", icon: Cpu },
  { to: "/desktop", label: "PC", icon: Monitor },
  { to: "/mobile", label: "Mobile", icon: Smartphone },
];

export default function App() {
  const [collapsed, setCollapsed] = useState(false);
  const [pendingInbox, setPendingInbox] = useState(0);
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString("pt-BR", { hour12: false }),
  );
  const location = useLocation();

  useEffect(() => {
    const id = setInterval(() => {
      setClock(new Date().toLocaleTimeString("pt-BR", { hour12: false }));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Captura ?pair_token=... ao abrir o link de pareamento no celular
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const pairToken = params.get("pair_token");
    if (pairToken) {
      try {
        localStorage.setItem("jarbas_pair_token", pairToken);
      } catch {}
      params.delete("pair_token");
      const cleanUrl = `${location.pathname}${params.toString() ? `?${params.toString()}` : ""}`;
      window.history.replaceState({}, "", cleanUrl);
    }
  }, [location.search]);

  useEffect(() => {
    const refreshInboxCount = () => {
      learningAPI
        .getInbox("pending")
        .then((r) => setPendingInbox(r.data.counts?.pending || 0))
        .catch(() => {});
    };
    refreshInboxCount();
    window.addEventListener("jarbas:inbox-updated", refreshInboxCount);
    return () => window.removeEventListener("jarbas:inbox-updated", refreshInboxCount);
  }, [location.pathname]);

  const activeNav =
    NAV.find((n) => (n.end ? location.pathname === n.to : location.pathname.startsWith(n.to))) ||
    NAV[0];

  return (
    <div className="flex h-[100dvh] bg-j-bg text-j-text overflow-hidden">
      {/* Sidebar HUD solida (oculta em telas mobile < md) */}
      <aside
        className={`hidden md:flex flex-col bg-j-surface border-r border-j-border flex-shrink-0
                    transition-[width] duration-200 ${collapsed ? "w-16" : "w-56"}`}
      >
        {/* Logo + Core Animado */}
        <div
          className={`flex items-center gap-3 py-4 border-b border-j-border hud-scan-line
                      ${collapsed ? "justify-center px-2" : "px-4"}`}
        >
          <JarbasCore size="sm" active />
          {!collapsed && (
            <div className="min-w-0">
              <p className="text-xs font-mono font-semibold text-white tracking-[0.22em]">
                J.A.R.B.A.S.
              </p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-j-purple animate-core-pulse" />
                <p className="text-[9px] font-mono text-j-purpleBright/80 tracking-[0.18em]">
                  CORE // ONLINE
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Nav */}
        <nav className="flex-1 p-2 pt-3 space-y-1">
          {NAV.map(({ to, code, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `group relative flex items-center gap-3 px-3 py-2.5 rounded-md text-xs font-medium
                 transition-all duration-150 ${collapsed ? "justify-center" : ""}
                 ${
                   isActive
                     ? "bg-j-hover text-white border border-j-purple/50"
                     : "text-j-muted hover:text-j-text hover:bg-j-card border border-transparent"
                 }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] bg-j-purple rounded-r" />
                  )}
                  <Icon
                    className={`w-4 h-4 flex-shrink-0 transition-colors ${
                      isActive ? "text-j-purpleBright" : "text-j-muted group-hover:text-j-purpleBright"
                    }`}
                  />
                  {!collapsed && (
                    <>
                      <span className="flex-1 tracking-wide">{label}</span>
                      {to === "/inbox" && pendingInbox > 0 ? (
                        <span className="px-1.5 py-0.5 rounded bg-j-purple/30 text-j-purpleBright text-[10px] font-mono border border-j-purple/50">
                          {pendingInbox}
                        </span>
                      ) : (
                        <span
                          className={`text-[10px] font-mono ${
                            isActive ? "text-j-purpleBright" : "text-j-dim group-hover:text-j-muted"
                          }`}
                        >
                          {code}
                        </span>
                      )}
                    </>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Collapse toggle */}
        <div className="p-2 border-t border-j-border">
          <button
            onClick={() => setCollapsed(!collapsed)}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-md
                        text-j-muted hover:text-j-purpleBright hover:bg-j-card
                        border border-transparent hover:border-j-border
                        transition-all text-[11px] font-mono ${collapsed ? "justify-center" : ""}`}
          >
            {collapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <>
                <ChevronLeft className="w-4 h-4" />
                <span>RECOLHER</span>
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Main area com Telemetry Topbar */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="h-9 flex-shrink-0 bg-j-surface border-b border-j-border px-5 flex items-center justify-between text-[10px] font-mono tracking-[0.16em] text-j-muted select-none">
          <div className="flex items-center gap-2">
            <span className="text-j-purpleBright">SYS //</span>
            <span className="text-j-text">{activeNav.sys}</span>
          </div>
          <div className="flex items-center gap-4">
            <span className="hidden sm:inline text-j-muted">
              LOCAL-FIRST · OLLAMA
            </span>
            <span className="flex items-center gap-1.5 text-j-purpleBright">
              <span className="w-1.5 h-1.5 rounded-full bg-j-purple animate-core-pulse" />
              {clock}
            </span>
          </div>
        </header>

        <main className="flex-1 overflow-hidden hud-grid">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/chat" element={<Chat />} />
            <Route path="/notes" element={<Notes />} />
            <Route path="/memory" element={<MemoryView />} />
            <Route path="/projects" element={<Projects />} />
            <Route path="/knowledge" element={<Knowledge />} />
            <Route path="/inbox" element={<InboxView />} />
            <Route path="/desktop" element={<DesktopView />} />
            <Route path="/automation" element={<AutomationView />} />
            <Route path="/mobile" element={<MobileView />} />
            <Route path="/agents" element={<AgentsView />} />
            <Route path="/studio" element={<EcosystemView />} />
          </Routes>
        </main>

        {/* Bottom Navigation para celular (< md) */}
        <nav className="md:hidden h-14 flex-shrink-0 bg-j-surface border-t border-j-border grid grid-cols-5">
          {MOBILE_BOTTOM_NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-0.5 text-[10px] font-mono transition-colors ${
                  isActive ? "text-j-purpleBright" : "text-j-muted"
                }`
              }
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
