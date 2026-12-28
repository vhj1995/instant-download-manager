import {
  Activity,
  CheckCircle2,
  Database,
  Film,
  Instagram,
  Layers,
  ListOrdered,
  Magnet,
  Settings,
} from "lucide-react";
import type { SidebarSection } from "../types";
import { formatSpeed } from "../utils/format";

interface SidebarProps {
  activeSection: SidebarSection;
  onSelectSection: (section: SidebarSection) => void;
  counts: Record<SidebarSection, number>;
  totalSpeedBps: number;
  activeConnections: number;
  portableMode: boolean;
  speedLimitEnabled: boolean;
  speedLimitBps: number;
  onOpenSettings: () => void;
}

const NAV_ITEMS: {
  id: SidebarSection;
  label: string;
  icon: typeof Layers;
  accent: string;
}[] = [
  { id: "all", label: "All Downloads", icon: Layers, accent: "text-sky-500 dark:text-sky-400" },
  { id: "active", label: "Active", icon: Activity, accent: "text-emerald-500 dark:text-emerald-400" },
  { id: "completed", label: "Completed", icon: CheckCircle2, accent: "text-teal-500 dark:text-teal-300" },
  { id: "videos", label: "Videos", icon: Film, accent: "text-violet-500 dark:text-violet-400" },
  { id: "instagram", label: "Instagram Reels", icon: Instagram, accent: "text-fuchsia-500 dark:text-fuchsia-400" },
  { id: "torrents", label: "Torrents", icon: Magnet, accent: "text-amber-500 dark:text-amber-400" },
  { id: "queues", label: "Queues", icon: ListOrdered, accent: "text-indigo-500 dark:text-indigo-400" },
];

export function Sidebar({
  activeSection,
  onSelectSection,
  counts,
  totalSpeedBps,
  activeConnections,
  portableMode,
  speedLimitEnabled,
  speedLimitBps,
  onOpenSettings,
}: SidebarProps) {
  return (
    <aside className="glass-panel flex w-[228px] shrink-0 flex-col justify-between rounded-2xl p-3">
      <div>
        <div className="mb-2 px-2.5 pt-1 text-[10.5px] font-semibold uppercase tracking-widest text-[var(--text-muted)]">
          Library
        </div>
        <nav className="flex flex-col gap-1">
          {NAV_ITEMS.map(({ id, label, icon: Icon, accent }) => {
            const isActive = activeSection === id;
            const count = counts[id] ?? 0;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectSection(id)}
                className={`group flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[13px] font-medium transition-all duration-150 ${
                  isActive
                    ? "sidebar-active text-[var(--text-primary)]"
                    : "border border-transparent text-[var(--text-secondary)] hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 transition-transform duration-150 group-hover:scale-105 ${
                      isActive ? accent : "text-[var(--text-muted)] group-hover:" + accent
                    }`}
                  />
                  <span>{label}</span>
                </span>
                <span
                  className={`tabular-nums rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    isActive
                      ? "bg-sky-500/20 text-sky-700 dark:bg-sky-400/25 dark:text-sky-200"
                      : "bg-black/5 text-[var(--text-muted)] dark:bg-white/10"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Stats + Settings */}
      <div className="flex flex-col gap-2">
        <div className="glass-pill rounded-xl p-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-muted)]">
            <span>Total Speed</span>
            <span className="tabular-nums text-[var(--text-secondary)]">
              {activeConnections} threads
            </span>
          </div>
          <div className="lcd-readout mt-1 tabular-nums text-[17px] font-semibold tracking-tight text-[var(--text-primary)]">
            {totalSpeedBps > 0 ? formatSpeed(totalSpeedBps) : "0.00 MB/s"}
          </div>
          {speedLimitEnabled && (
            <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
              Capped at {formatSpeed(speedLimitBps)}
            </div>
          )}
          <div className="mt-2.5 flex items-center gap-1.5 border-t border-[var(--glass-border)] pt-2 text-[10.5px] text-[var(--text-muted)]">
            <Database className="h-3 w-3 shrink-0 text-sky-500 dark:text-sky-400" />
            <span className="truncate">
              SQLite · {portableMode ? "Portable" : "Local AppData"}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          className="glass-pill flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-[12.5px] font-medium text-[var(--text-primary)]"
        >
          <Settings className="h-3.5 w-3.5 text-sky-500 dark:text-sky-400" />
          <span>Settings</span>
        </button>
      </div>
    </aside>
  );
}
