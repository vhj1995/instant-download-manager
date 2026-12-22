/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Segoe UI Variable Display"',
          '"Segoe UI Variable Text"',
          '"Segoe UI"',
          "system-ui",
          "-apple-system",
          "sans-serif",
        ],
        mono: ['"Cascadia Code"', '"Consolas"', "ui-monospace", "monospace"],
      },
      animation: {
        "mesh-drift-a": "meshDriftA 22s ease-in-out infinite alternate",
        "mesh-drift-b": "meshDriftB 28s ease-in-out infinite alternate",
        "mesh-drift-c": "meshDriftC 19s ease-in-out infinite alternate",
        shimmer: "shimmer 2.2s linear infinite",
        "modal-in": "modalIn 180ms cubic-bezier(0.22, 1, 0.36, 1)",
        "fade-in": "fadeIn 150ms ease-out",
      },
      keyframes: {
        meshDriftA: {
          "0%": { transform: "translate3d(-6%, -4%, 0) scale(1)" },
          "100%": { transform: "translate3d(8%, 6%, 0) scale(1.12)" },
        },
        meshDriftB: {
          "0%": { transform: "translate3d(6%, 8%, 0) scale(1.06)" },
          "100%": { transform: "translate3d(-8%, -6%, 0) scale(0.96)" },
        },
        meshDriftC: {
          "0%": { transform: "translate3d(-2%, 10%, 0) scale(0.95)" },
          "100%": { transform: "translate3d(6%, -10%, 0) scale(1.08)" },
        },
        shimmer: {
          "0%": { transform: "translateX(-100%)" },
          "100%": { transform: "translateX(200%)" },
        },
        modalIn: {
          "0%": { opacity: "0", transform: "translate3d(0, 10px, 0) scale(0.97)" },
          "100%": { opacity: "1", transform: "translate3d(0, 0, 0) scale(1)" },
        },
        fadeIn: {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
      },
    },
  },
  plugins: [],
};
