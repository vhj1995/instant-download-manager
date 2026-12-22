import { useEffect, useState } from "react";
import {
  ArrowDownToLine,
  Minus,
  Moon,
  Square,
  Copy,
  Sun,
  X,
} from "lucide-react";
import { api, isTauri } from "../services/api";
import { formatSpeed } from "../utils/format";

interface TitlebarProps {
  theme: "light" | "dark";
  onToggleTheme: () => void;
  totalSpeedBps: number;
  activeCount: number;
  vibrancyMode: string;
}

export function Titlebar({
  theme,
  onToggleTheme,
  totalSpeedBps,
  activeCount,
  vibrancyMode,
}: TitlebarProps) {
  const [maximized, setMaximized] = useState(false);
  const runningInTauri = isTauri();

  useEffect(() => {
    if (!runningInTauri) return;
    api.windowControls.isMaximized().then(setMaximized).catch(() => {});
  }, [runningInTauri]);

  const handleToggleMax = async () => {
    await api.windowControls.toggleMaximize();
    const isMax = await api.windowControls.isMaximized().catch(() => !maximized);
    setMaximized(isMax);
  };

  return (
    <header
      data-tauri-drag-region
      className="relative z-20 flex h-12 shrink-0 select-none items-center justify-between border-b border-[var(--glass-border)] px-4"
    >
      {/* Left: App Icon + Title */}
      <div className="flex items-center gap-2.5" data-tauri-drag-region>
        <div
          className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400 to-indigo-500 text-white shadow-md shadow-sky-500/30 ring-1 ring-white/40"
          data-tauri-drag-region
        >
          <ArrowDownToLine className="h-4 w-4 stroke-[2.4]" />
        </div>
        <div className="flex items-center gap-2" data-tauri-drag-region>
          <span
            className="text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)]"
            data-tauri-drag-region
          >
            Instant Download Manager Free
          </span>
          <span className="glass-pill rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-sky-600 dark:text-sky-300">
            {runningInTauri ? `${vibrancyMode}` : "UI Preview"}
          </span>
        </div>
      </div>

      {/* Center: Live Telemetry Pill */}
      <div className="hidden items-center gap-2 sm:flex" data-tauri-drag-region>
        <div className="glass-pill flex items-center gap-2 rounded-full px-3 py-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              activeCount > 0
                ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]"
                : "bg-slate-400/70"
            }`}
          />
          <span className="tabular-nums">
            {activeCount > 0
              ? `${activeCount} active · ${formatSpeed(totalSpeedBps)}`
              : "Idle"}
          </span>
        </div>
      </div>

      {/* Right: Theme toggle + native window controls */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onToggleTheme}
          title={`Switch to ${theme === "dark" ? "Light" : "Dark"} mode`}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)]"
        >
          {theme === "dark" ? (
            <Sun className="h-4 w-4 text-amber-300" />
          ) : (
            <Moon className="h-4 w-4 text-indigo-500" />
          )}
        </button>

        <div className="mx-1 h-4 w-px bg-[var(--glass-border)]" />

        <button
          type="button"
          onClick={() => api.windowControls.minimize()}
          aria-label="Minimize"
          className="flex h-8 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={handleToggleMax}
          aria-label={maximized ? "Restore" : "Maximize"}
          className="flex h-8 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)]"
        >
          {maximized ? (
            <Copy className="h-3 w-3 rotate-180" />
          ) : (
            <Square className="h-3 w-3" />
          )}
        </button>
        <button
          type="button"
          onClick={() => api.windowControls.close()}
          aria-label="Close"
          className="flex h-8 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-rose-500/85 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}
