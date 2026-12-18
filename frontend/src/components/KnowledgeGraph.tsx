import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import type { GraphData, GraphNode } from "../types";

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface KnowledgeGraphProps {
  data: GraphData;
  onSelectNode: (nodeId: string) => void;
}

const TYPE_COLOR: Record<string, string> = {
  note: "#a855f7",
  memory: "#34d399",
  document: "#f59e0b",
  fact: "#c084fc",
};

const WIDTH = 960;
const HEIGHT = 520;

export default function KnowledgeGraph({ data, onSelectNode }: KnowledgeGraphProps) {
  const [simNodes, setSimNodes] = useState<SimNode[]>([]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const nodesRef = useRef<SimNode[]>([]);
  const dragMovedRef = useRef(false);
  const svgRef = useRef<SVGSVGElement>(null);

  const initLayout = () => {
    const cx = WIDTH / 2;
    const cy = HEIGHT / 2;
    const count = Math.max(data.nodes.length, 1);
    const radius = Math.min(WIDTH, HEIGHT) * 0.3;

    const initial: SimNode[] = data.nodes.map((n, i) => {
      const angle = (2 * Math.PI * i) / count - Math.PI / 2;
      return {
        ...n,
        x: cx + Math.cos(angle) * (count === 1 ? 0 : radius),
        y: cy + Math.sin(angle) * (count === 1 ? 0 : radius),
        vx: 0,
        vy: 0,
      };
    });
    nodesRef.current = initial;
    setSimNodes(initial);
  };

  useEffect(() => {
    initLayout();
  }, [data]);

  // Simulacao fisica leve (repulsao + mola nas arestas + gravidade central)
  useEffect(() => {
    if (data.nodes.length === 0) return;
    let rafId = 0;
    let frame = 0;

    const tick = () => {
      const nodes = nodesRef.current;
      const byId = new Map(nodes.map((n) => [n.id, n]));
      const cx = WIDTH / 2;
      const cy = HEIGHT / 2;

      // 1. Repulsao entre pares
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const dx = b.x - a.x || 0.01;
          const dy = b.y - a.y || 0.01;
          const distSq = dx * dx + dy * dy + 100;
          const dist = Math.sqrt(distSq);
          const force = 5200 / distSq;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          if (a.id !== draggingId) {
            a.vx -= fx;
            a.vy -= fy;
          }
          if (b.id !== draggingId) {
            b.vx += fx;
            b.vy += fy;
          }
        }
      }

      // 2. Atracao nas arestas (mola)
      for (const edge of data.edges) {
        const a = byId.get(edge.source);
        const b = byId.get(edge.target);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const targetDist = 140;
        const force = (dist - targetDist) * 0.018;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        if (a.id !== draggingId) {
          a.vx += fx;
          a.vy += fy;
        }
        if (b.id !== draggingId) {
          b.vx -= fx;
          b.vy -= fy;
        }
      }

      // 3. Gravidade central + amortecimento + limites
      for (const n of nodes) {
        if (n.id === draggingId) continue;
        n.vx += (cx - n.x) * 0.008;
        n.vy += (cy - n.y) * 0.008;
        n.vx *= 0.84;
        n.vy *= 0.84;
        n.x = Math.max(48, Math.min(WIDTH - 48, n.x + n.vx));
        n.y = Math.max(44, Math.min(HEIGHT - 44, n.y + n.vy));
      }

      setSimNodes([...nodes]);
      frame++;
      if (frame < 240 || draggingId) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [data, draggingId]);

  const toSvgCoords = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return { x: WIDTH / 2, y: HEIGHT / 2 };
    const rect = svg.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * WIDTH,
      y: ((e.clientY - rect.top) / rect.height) * HEIGHT,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!draggingId) return;
    dragMovedRef.current = true;
    const { x, y } = toSvgCoords(e);
    const node = nodesRef.current.find((n) => n.id === draggingId);
    if (node) {
      node.x = Math.max(36, Math.min(WIDTH - 36, x));
      node.y = Math.max(36, Math.min(HEIGHT - 36, y));
      node.vx = 0;
      node.vy = 0;
      setSimNodes([...nodesRef.current]);
    }
  };

  const handleMouseUp = () => {
    setDraggingId(null);
  };

  // Vizinhos conectados ao no em hover
  const connectedIds = new Set<string>();
  if (hoveredId) {
    connectedIds.add(hoveredId);
    for (const e of data.edges) {
      if (e.source === hoveredId) connectedIds.add(e.target);
      if (e.target === hoveredId) connectedIds.add(e.source);
    }
  }

  const nodeMap = new Map(simNodes.map((n) => [n.id, n]));

  if (data.nodes.length === 0) {
    return (
      <div className="hud-panel rounded-lg p-12 text-center">
        <p className="text-xs font-mono text-j-muted">
          GRAPH_ENGINE // NENHUM NO NO COFRE AINDA
        </p>
      </div>
    );
  }

  return (
    <div className="hud-panel rounded-lg overflow-hidden flex flex-col animate-hud-enter">
      {/* Header do Grafo */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-j-surface border-b border-j-border text-[11px] font-mono">
        <div className="flex items-center gap-4 text-j-muted">
          <span className="text-j-purpleBright">
            NEURAL_GRAPH // {data.nodes.length} NOS · {data.edges.length} CONEXOES
          </span>
          <span className="hidden md:inline text-j-dim">
            Arraste os nos · Clique para abrir
          </span>
        </div>
        <button
          onClick={initLayout}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-j-card hover:bg-j-hover border border-j-border text-j-muted hover:text-j-purpleBright transition-colors"
        >
          <RotateCcw className="w-3 h-3" /> Reorganizar
        </button>
      </div>

      {/* Canvas SVG solido */}
      <div className="relative bg-j-bg">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="w-full h-[500px] select-none cursor-default"
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
        >
          {/* Arestas */}
          {data.edges.map((edge) => {
            const a = nodeMap.get(edge.source);
            const b = nodeMap.get(edge.target);
            if (!a || !b) return null;
            const highlighted =
              !hoveredId || edge.source === hoveredId || edge.target === hoveredId;
            const isWiki = edge.link_type === "wikilink";
            const midX = (a.x + b.x) / 2;
            const midY = (a.y + b.y) / 2;

            return (
              <g key={edge.id}>
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={isWiki ? "#c084fc" : "#7e22ce"}
                  strokeWidth={highlighted && hoveredId ? 2 : 1.3}
                  strokeDasharray={edge.link_type === "related" ? "5 4" : undefined}
                  opacity={highlighted ? 0.85 : 0.14}
                />
                {hoveredId && highlighted && (
                  <text
                    x={midX}
                    y={midY - 5}
                    textAnchor="middle"
                    fill="#c084fc"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {edge.link_type}
                  </text>
                )}
              </g>
            );
          })}

          {/* Nos */}
          {simNodes.map((node) => {
            const color = TYPE_COLOR[node.item_type] || "#a855f7";
            const r = Math.min(20, 9 + node.degree * 2.2);
            const active = !hoveredId || connectedIds.has(node.id);
            const isHovered = hoveredId === node.id;

            return (
              <g
                key={node.id}
                transform={`translate(${node.x}, ${node.y})`}
                opacity={active ? 1 : 0.22}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredId(node.id)}
                onMouseLeave={() => setHoveredId(null)}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  dragMovedRef.current = false;
                  setDraggingId(node.id);
                }}
                onClick={() => {
                  if (!dragMovedRef.current) {
                    onSelectNode(node.id);
                  }
                }}
              >
                {isHovered && (
                  <circle
                    r={r + 6}
                    fill="none"
                    stroke="#a855f7"
                    strokeWidth="1.2"
                    strokeDasharray="4 3"
                  />
                )}
                <circle
                  r={r}
                  fill="#0f0c1a"
                  stroke={color}
                  strokeWidth={isHovered ? 2.5 : 1.8}
                />
                <circle r={Math.max(3, r * 0.35)} fill={color} />
                <text
                  y={r + 14}
                  textAnchor="middle"
                  fill={isHovered ? "#ffffff" : "#eae6f8"}
                  fontSize="11"
                  fontWeight={isHovered ? "600" : "400"}
                  fontFamily="Inter, sans-serif"
                >
                  {node.title.length > 26 ? node.title.slice(0, 26) + "…" : node.title}
                </text>
              </g>
            );
          })}
        </svg>

        {/* Legenda compacta */}
        <div className="flex items-center justify-between px-4 py-2 bg-j-surface border-t border-j-border text-[10px] font-mono text-j-muted">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#a855f7]" /> Nota
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#34d399]" /> Memória
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#f59e0b]" /> Documento
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#c084fc]" /> Fato
            </span>
          </div>
          <div className="hidden sm:flex items-center gap-3">
            <span>━━ wikilink / manual</span>
            <span>╌╌ related (Mapear Cérebro)</span>
          </div>
        </div>
      </div>
    </div>
  );
}
