import { useEffect, useRef } from "react";

export type PresenceState = "idle" | "listening" | "thinking" | "speaking";

interface JarbasPresenceProps {
  state?: PresenceState;
  compact?: boolean;
  label?: string;
}

interface Point3D {
  x: number;
  y: number;
  z: number;
  ring: number;
  bright?: boolean;
  kind?: "head" | "eye" | "crest" | "shoulder" | "mouth";
}

/**
 * Gera uma malha 3D parametrica de busto holografico (cranio, rosto, mandibula, pescoco e ombros)
 * inspirada na Gideon / J.A.R.V.I.S. em nuvem de pontos + wireframe roxo.
 */
function buildBustMesh(): { points: Point3D[]; edges: [number, number][] } {
  const points: Point3D[] = [];
  const edges: [number, number][] = [];

  // 1. Aneis horizontais do busto (y de -1.15 topo do cranio ate +1.25 ombros)
  const layers = 26;
  const cols = 30;
  const ringIndices: number[][] = [];

  for (let i = 0; i <= layers; i++) {
    const t = i / layers; // 0 = topo, 1 = base ombros
    const y = -1.12 + t * 2.32;
    let rx = 0.01;
    let rz = 0.01;

    if (t < 0.14) {
      // Topo do cranio
      const u = t / 0.14;
      rx = Math.sin(u * (Math.PI / 2)) * 0.62;
      rz = Math.sin(u * (Math.PI / 2)) * 0.72;
    } else if (t < 0.48) {
      // Testa -> olhos -> macas do rosto
      const u = (t - 0.14) / 0.34;
      rx = 0.62 + Math.sin(u * Math.PI) * 0.07;
      rz = 0.72 - u * 0.04;
    } else if (t < 0.7) {
      // Mandibula ate o queixo
      const u = (t - 0.48) / 0.22;
      rx = 0.62 * (1 - u * 0.56);
      rz = 0.68 * (1 - u * 0.42);
    } else if (t < 0.83) {
      // Pescoco
      const u = (t - 0.7) / 0.13;
      rx = 0.28 + u * 0.06;
      rz = 0.34 + u * 0.04;
    } else {
      // Ombros
      const u = (t - 0.83) / 0.17;
      rx = 0.34 + Math.pow(u, 0.75) * 1.15;
      rz = 0.38 + u * 0.22;
    }

    const row: number[] = [];
    for (let j = 0; j < cols; j++) {
      const a = (j / cols) * Math.PI * 2;
      let px = Math.cos(a) * rx;
      let pz = Math.sin(a) * rz;

      // Escultura facial frontal (sin(a) > 0 e frente)
      const isFront = Math.sin(a) > 0.15;
      if (isFront && t > 0.28 && t < 0.65) {
        // Ponte do nariz
        if (Math.abs(px) < 0.12 && t > 0.34 && t < 0.52) {
          pz += 0.11 * (1 - Math.abs(px) / 0.12);
        }
        // Cavidade ocular leve
        if (Math.abs(Math.abs(px) - 0.23) < 0.12 && t > 0.32 && t < 0.41) {
          pz -= 0.06;
        }
        // Queixo mais definido
        if (Math.abs(px) < 0.2 && t > 0.6 && t < 0.69) {
          pz += 0.05;
        }
      }

      const isMouth = isFront && Math.abs(px) < 0.22 && t > 0.53 && t < 0.6;
      const isCrest = isFront && Math.abs(px) < 0.28 && t >= 0.14 && t <= 0.24;
      const idx = points.length;
      points.push({
        x: px,
        y,
        z: pz,
        ring: i,
        bright: isCrest,
        kind: t >= 0.83 ? "shoulder" : isMouth ? "mouth" : isCrest ? "crest" : "head",
      });
      row.push(idx);
    }
    ringIndices.push(row);
  }

  // Conectar aneis horizontais e meridianos espacados (efeito wireframe limpo)
  for (let i = 0; i < ringIndices.length; i++) {
    const row = ringIndices[i];
    for (let j = 0; j < cols; j++) {
      const curr = row[j];
      const next = row[(j + 1) % cols];
      if (i % 2 === 0) edges.push([curr, next]);
      if (i < ringIndices.length - 1 && j % 3 === 0) {
        edges.push([curr, ringIndices[i + 1][j]]);
      }
    }
  }

  // 2. Olhos luminosos (pontos em destaque)
  for (const side of [-1, 1]) {
    for (let k = -2; k <= 2; k++) {
      points.push({
        x: side * (0.23 + k * 0.032),
        y: -0.25 + Math.abs(k) * 0.008,
        z: 0.67,
        ring: 10,
        bright: true,
        kind: "eye",
      });
    }
  }

  return { points, edges };
}

const MESH = buildBustMesh();

// Constelacao neural lateral fixa (ecos do Knowledge Graph)
const CONSTELLATION = [
  { x: -245, y: -62 }, { x: -205, y: -98 }, { x: -175, y: -38 }, { x: -228, y: -8 }, { x: -158, y: -82 },
  { x: 245, y: -58 }, { x: 202, y: -96 }, { x: 174, y: -34 }, { x: 226, y: -4 }, { x: 158, y: -78 },
];
const CONST_EDGES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [0, 3], [1, 4], [4, 2],
  [5, 6], [6, 7], [7, 8], [5, 8], [6, 9], [9, 7],
];

const STATE_LABEL: Record<PresenceState, string> = {
  idle: "PRESENCE // STANDBY",
  listening: "VOICE_INPUT // LISTENING",
  thinking: "NEURAL_CORE // PROCESSING",
  speaking: "VOICE_SYNTH // SPEAKING",
};

export default function JarbasPresence({
  state = "idle",
  compact = false,
  label,
}: JarbasPresenceProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mouseRef = useRef({ x: 0, y: 0 });
  const stateRef = useRef<PresenceState>(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = compact ? 520 : 760;
    const h = compact ? 230 : 340;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let rafId = 0;
    let t = 0;

    const render = () => {
      const curState = stateRef.current;
      const speed =
        curState === "thinking" ? 0.048 : curState === "speaking" ? 0.036 : curState === "listening" ? 0.03 : 0.014;
      t += speed;

      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h * 0.47;
      const scale = compact ? 74 : 108;

      // Rotacao suave acompanhando mouse + respiracao
      const targetYaw = mouseRef.current.x * 0.28 + Math.sin(t * 0.65) * 0.08;
      const targetPitch = mouseRef.current.y * 0.14 + Math.cos(t * 0.5) * 0.03;
      const cosY = Math.cos(targetYaw);
      const sinY = Math.sin(targetYaw);
      const cosX = Math.cos(targetPitch);
      const sinX = Math.sin(targetPitch);

      // 1. Constelacao neural nas laterais (apenas no modo completo)
      if (!compact) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.strokeStyle = curState === "thinking" ? "rgba(192,132,252,0.34)" : "rgba(168,85,247,0.2)";
        ctx.lineWidth = 1;
        for (const [a, b] of CONST_EDGES) {
          const pa = CONSTELLATION[a];
          const pb = CONSTELLATION[b];
          ctx.beginPath();
          ctx.moveTo(pa.x, pa.y + Math.sin(t + a) * 3);
          ctx.lineTo(pb.x, pb.y + Math.sin(t + b) * 3);
          ctx.stroke();
        }
        for (let i = 0; i < CONSTELLATION.length; i++) {
          const p = CONSTELLATION[i];
          ctx.fillStyle = curState === "thinking" ? "#c084fc" : "#a855f7";
          ctx.beginPath();
          ctx.arc(p.x, p.y + Math.sin(t + i) * 3, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 2. Aneis acusticos + ondas laterais (esquerda e direita)
      const sideOffset = compact ? 175 : 265;
      const waveAmp =
        curState === "speaking" ? 26 : curState === "listening" ? 22 : curState === "thinking" ? 14 : 6;
      const ringR = compact ? 28 : 42;

      for (const dir of [-1, 1]) {
        const sx = cx + dir * sideOffset;
        const sy = cy + 8;

        // Aneis HUD laterais rotativos
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(dir * t * 0.6);
        ctx.strokeStyle = "rgba(168, 85, 247, 0.45)";
        ctx.lineWidth = 1.4;
        ctx.setLineDash([12, 6, 3, 6]);
        ctx.beginPath();
        ctx.arc(0, 0, ringR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.rotate(-dir * t * 1.2);
        ctx.strokeStyle = "rgba(192, 132, 252, 0.7)";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(0, 0, ringR * 0.68, 0, Math.PI * 1.15);
        ctx.stroke();
        ctx.restore();

        // Onda acustica horizontal saindo do anel
        ctx.beginPath();
        const waveLen = compact ? 70 : 115;
        for (let x = -waveLen; x <= waveLen; x += 3) {
          const env = Math.cos((x / waveLen) * (Math.PI / 2));
          const yOff =
            Math.sin(x * 0.14 + t * 5 * dir) *
            Math.cos(x * 0.05 - t * 2) *
            waveAmp *
            env *
            env;
          if (x === -waveLen) ctx.moveTo(sx + x, sy + yOff);
          else ctx.lineTo(sx + x, sy + yOff);
        }
        ctx.strokeStyle =
          curState === "speaking" || curState === "listening"
            ? "rgba(216, 180, 254, 0.85)"
            : "rgba(168, 85, 247, 0.45)";
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }

      // 3. Base holografica (aneis elipticos orbitais abaixo dos ombros)
      const baseY = cy + scale * 1.12;
      for (let r = 0; r < 3; r++) {
        const rx = scale * (0.95 + r * 0.32);
        const ry = rx * 0.2;
        ctx.save();
        ctx.strokeStyle = r === 1 ? "rgba(192,132,252,0.55)" : "rgba(126,34,206,0.4)";
        ctx.lineWidth = r === 1 ? 1.6 : 1;
        ctx.setLineDash(r === 1 ? [18, 10] : [6, 8]);
        ctx.lineDashOffset = (r % 2 === 0 ? 1 : -1) * t * 18;
        ctx.beginPath();
        ctx.ellipse(cx, baseY, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 4. Projetar pontos 3D do busto
      const scanY = -1.2 + ((t * 0.9) % 2.5);
      const projected = MESH.points.map((pt) => {
        let py = pt.y;
        let pz = pt.z;

        // Modulacao sutil na regiao da boca ao falar
        if (curState === "speaking" && pt.kind === "mouth") {
          py += Math.sin(t * 14 + pt.x * 10) * 0.025;
          pz += Math.abs(Math.sin(t * 10)) * 0.03;
        }

        // Rotacao 3D (Yaw -> Pitch)
        const x1 = pt.x * cosY + pz * sinY;
        const z1 = -pt.x * sinY + pz * cosY;
        const y2 = py * cosX - z1 * sinX;
        const z2 = py * sinX + z1 * cosX;

        const fov = 3.6;
        const persp = fov / (fov - z2 * 0.85);
        return {
          sx: cx + x1 * scale * persp,
          sy: cy + y2 * scale * persp,
          z: z2,
          pt,
        };
      });

      // 5. Desenhar wireframe sutil
      ctx.lineWidth = 0.7;
      for (const [iA, iB] of MESH.edges) {
        const a = projected[iA];
        const b = projected[iB];
        const avgZ = (a.z + b.z) * 0.5;
        if (avgZ < -0.55) continue;
        const alpha = Math.max(0.06, Math.min(0.32, (avgZ + 0.8) * 0.22));
        ctx.strokeStyle = `rgba(168, 85, 247, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }

      // 6. Desenhar nuvem de pontos do busto
      for (const p of projected) {
        if (p.z < -0.65) continue;
        const depthAlpha = Math.max(0.12, Math.min(1, (p.z + 0.85) * 0.62));
        const inScan =
          curState === "thinking" && Math.abs(p.pt.y - scanY) < 0.14;

        if (p.pt.kind === "eye") {
          ctx.fillStyle = curState === "listening" ? "#f5d0fe" : "#e9d5ff";
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, compact ? 1.9 : 2.5, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.pt.bright || inScan) {
          ctx.fillStyle = `rgba(216, 180, 254, ${Math.min(1, depthAlpha + 0.35).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, compact ? 1.5 : 2.0, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `rgba(168, 85, 247, ${depthAlpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, compact ? 1.05 : 1.35, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [compact]);

  return (
    <div
      className="relative flex flex-col items-center justify-center select-none"
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        mouseRef.current = {
          x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
          y: ((e.clientY - rect.top) / rect.height) * 2 - 1,
        };
      }}
      onMouseLeave={() => {
        mouseRef.current = { x: 0, y: 0 };
      }}
    >
      <canvas
        ref={canvasRef}
        className={compact ? "w-[520px] max-w-full h-[230px]" : "w-[760px] max-w-full h-[340px]"}
      />
      <div className="flex items-center gap-2 -mt-2 text-[10px] font-mono tracking-[0.22em] text-j-purpleBright uppercase">
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            state === "listening"
              ? "bg-j-red animate-pulse"
              : state === "thinking"
                ? "bg-j-purpleBright animate-ping"
                : "bg-j-purple animate-core-pulse"
          }`}
        />
        <span>{label || STATE_LABEL[state]}</span>
      </div>
    </div>
  );
}
