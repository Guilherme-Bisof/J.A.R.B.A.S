interface JarbasCoreProps {
  size?: "sm" | "md" | "lg";
  active?: boolean;
}

const SIZES = {
  sm: 34,
  md: 56,
  lg: 78,
};

/**
 * Nucleo geometrico minimalista estilo J.A.R.V.I.S. em roxo assinatura.
 * 100% SVG vetorial, sem blur/glassmorphism, com aneis concentricos animados.
 */
export default function JarbasCore({ size = "sm", active = true }: JarbasCoreProps) {
  const px = SIZES[size];

  return (
    <div
      className="relative flex items-center justify-center flex-shrink-0 select-none"
      style={{ width: px, height: px }}
      aria-hidden="true"
    >
      <svg
        width={px}
        height={px}
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Anel externo tracejado (rotacao horaria) */}
        <g className={active ? "animate-hud-spin" : ""} style={{ transformOrigin: "50px 50px" }}>
          <circle
            cx="50"
            cy="50"
            r="44"
            stroke="#583b96"
            strokeWidth="1.5"
            strokeDasharray="16 8 4 8"
          />
          <circle
            cx="50"
            cy="50"
            r="44"
            stroke="#a855f7"
            strokeWidth="2"
            strokeDasharray="22 255"
            strokeLinecap="round"
          />
        </g>

        {/* Anel intermediario segmentado (rotacao anti-horaria) */}
        <g className={active ? "animate-hud-spin-rev" : ""} style={{ transformOrigin: "50px 50px" }}>
          <circle
            cx="50"
            cy="50"
            r="32"
            stroke="#3c325e"
            strokeWidth="1.5"
          />
          <path
            d="M 50 18 A 32 32 0 0 1 82 50"
            stroke="#c084fc"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <path
            d="M 50 82 A 32 32 0 0 1 18 50"
            stroke="#a855f7"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </g>

        {/* Reticula interna fixa */}
        <line x1="50" y1="6" x2="50" y2="14" stroke="#7e22ce" strokeWidth="1.5" />
        <line x1="50" y1="86" x2="50" y2="94" stroke="#7e22ce" strokeWidth="1.5" />
        <line x1="6" y1="50" x2="14" y2="50" stroke="#7e22ce" strokeWidth="1.5" />
        <line x1="86" y1="50" x2="94" y2="50" stroke="#7e22ce" strokeWidth="1.5" />

        {/* Nucleo central pulsante */}
        <g className={active ? "animate-core-pulse" : ""} style={{ transformOrigin: "50px 50px" }}>
          <circle cx="50" cy="50" r="14" fill="#171229" stroke="#a855f7" strokeWidth="1.8" />
          <circle cx="50" cy="50" r="6" fill="#c084fc" />
        </g>
      </svg>
    </div>
  );
}
