import { useRef, useEffect } from "react";
import {
  Gauge,
  Pause,
  Play,
  Plus,
  Search,
  X,
} from "lucide-react";
import { formatSpeed } from "../utils/format";

interface TopActionBarProps {
  searchQuery: string;
  onSearchChange: (val: string) => void;
  onAddUrl: () => void;
  onPauseAll: () => void;
  onResumeAll: () => void;
  speedLimitEnabled: boolean;
  speedLimitBps: number;
  onToggleSpeedLimit: () => void;
  hasActive: boolean;
  hasPausedOrQueued: boolean;
}

export function TopActionBar({
  searchQuery,
  onSearchChange,
  onAddUrl,
  onPauseAll,
  onResumeAll,
  speedLimitEnabled,
  speedLimitBps,
  onToggleSpeedLimit,
  hasActive,
  hasPausedOrQueued,
}: TopActionBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="glass-panel flex flex-wrap items-center justify-between gap-2.5 rounded-2xl px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onAddUrl}
          className="glass-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12.5px] font-semibold"
        >
          <Plus className="h-4 w-4 stroke-[2.5]" />
          <span>Add URL</span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onPauseAll}
            disabled={!hasActive}
            title="Pause all active downloads"
            className="glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12px] font-medium text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Pause className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
            <span>Pause All</span>
          </button>
          <button
            type="button"
            onClick={onResumeAll}
            disabled={!hasPausedOrQueued}
            title="Resume all paused downloads"
            className="glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12px] font-medium text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Play className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />
            <span>Resume All</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleSpeedLimit}
          title="Toggle global download speed limit"
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[12px] font-medium transition ${
            speedLimitEnabled
              ? "border-amber-400/50 bg-amber-500/20 text-amber-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.3)] dark:text-amber-200"
              : "glass-pill text-[var(--text-secondary)]"
          }`}
        >
          <Gauge
            className={`h-3.5 w-3.5 ${
              speedLimitEnabled
                ? "text-amber-600 dark:text-amber-300"
                : "text-[var(--text-muted)]"
            }`}
          />
          <span className="tabular-nums">
            {speedLimitEnabled
              ? `Limit: ${formatSpeed(speedLimitBps)}`
              : "Unlimited"}
          </span>
        </button>
      </div>

      {/* Glass Search Input */}
      <div className="relative min-w-[200px] flex-1 max-w-[290px]">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
        <input
          ref={inputRef}
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search downloads… (Ctrl+K)"
          className="glass-input w-full rounded-xl py-2 pl-8 pr-7 text-[12.5px] placeholder:text-[var(--text-muted)]"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
