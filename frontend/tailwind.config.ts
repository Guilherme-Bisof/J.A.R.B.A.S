import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Inter"', "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "monospace"],
      },
      colors: {
        j: {
          bg: "#06050a",
          surface: "#0a0812",
          card: "#0f0c1a",
          border: "#221b38",
          hover: "#171229",
          purple: "#a855f7",
          purpleBright: "#c084fc",
          purpleDeep: "#7e22ce",
          cyan: "#a855f7",
          violet: "#c084fc",
          emerald: "#34d399",
          amber: "#f59e0b",
          red: "#f87171",
          text: "#eae6f8",
          muted: "#7c729c",
          dim: "#3c325e",
        },
      },
    },
  },
  plugins: [],
} satisfies Config;
