import { useEffect, useState } from "react";
import { Copy, Minus, Moon, Square, Sun, X } from "lucide-react";
import { api, isTauri } from "../services/api";
import type { AppTheme } from "../types";
import { formatSpeed } from "../utils/format";

interface TitlebarProps {
  theme: "light" | "dark";
  uiTheme: AppTheme;
  onToggleTheme: () => void;
  totalSpeedBps: number;
  activeCount: number;
}

export function Titlebar({
  theme,
  uiTheme,
  onToggleTheme,
  totalSpeedBps,
  activeCount,
}: TitlebarProps) {
  const [maximized, setMaximized] = useState(false);
  const runningInTauri = isTauri();
  const supportsLightDark =
    uiTheme === "ios" || uiTheme === "win11" || uiTheme === "crystal-glass";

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
      className="app-titlebar relative z-20 flex h-12 shrink-0 select-none items-center justify-between border-b border-[var(--glass-border)] px-3.5"
    >
      {/* Left: Purple App Icon + Clean App Name Only */}
      <div className="flex items-center gap-2.5" data-tauri-drag-region>
        <img
          src="/app-icon.png"
          alt="Instant Download Manager Free"
          data-tauri-drag-region
          className="h-7 w-7 shrink-0 rounded-lg shadow-md shadow-purple-500/30"
          draggable={false}
        />
        <span
          className="app-titlebar-text text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)]"
          data-tauri-drag-region
        >
          Instant Download Manager Free
        </span>
      </div>

      {/* Center: Live Telemetry Pill */}
      <div className="hidden items-center gap-2 sm:flex" data-tauri-drag-region>
        <div className="telemetry-pill glass-pill flex items-center gap-2 rounded-full px-3 py-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
          <span
            className={`telemetry-dot h-1.5 w-1.5 rounded-full ${
              activeCount > 0
                ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]"
                : "bg-slate-400/70"
            }`}
          />
          <span className="lcd-readout tabular-nums">
            {activeCount > 0
              ? `${activeCount} active · ${formatSpeed(totalSpeedBps)}`
              : "Idle"}
          </span>
        </div>
      </div>

      {/* Right: Optional Light/Dark toggle + native window controls */}
      <div className="flex items-center gap-1">
        {supportsLightDark && (
          <>
            <button
              type="button"
              onClick={onToggleTheme}
              title={`Switch to ${theme === "dark" ? "Light" : "Dark"} mode`}
              className="win-btn flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)]"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4 text-amber-300" />
              ) : (
                <Moon className="h-4 w-4 text-purple-500" />
              )}
            </button>
            <div className="titlebar-sep mx-1 h-4 w-px bg-[var(--glass-border)]" />
          </>
        )}

        <button
          type="button"
          onClick={() => api.windowControls.minimize()}
          aria-label="Minimize"
          className="win-btn flex h-8 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={handleToggleMax}
          aria-label={maximized ? "Restore" : "Maximize"}
          className="win-btn flex h-8 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)]"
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
          className="win-btn-close flex h-8 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-rose-500/85 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}
