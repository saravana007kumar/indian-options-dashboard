import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        terminal: {
          bg: "#0a0e17",
          panel: "#0f1623",
          border: "#1e293b",
          green: "#22c55e",
          red: "#ef4444",
          yellow: "#eab308",
        },
        card: "#161b22",
        border: "#30363d",
        buy: "#3fb950",
        sell: "#f85149",
        call: "#58a6ff",
        put: "#bc8cff",
      },
      fontFamily: {
        sans: ["IBM Plex Sans", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "monospace"],
      },
    },
  },
  plugins: [],
};
export default config;
