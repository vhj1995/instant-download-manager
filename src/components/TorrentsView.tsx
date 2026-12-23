import { useMemo, useState } from "react";
import { Magnet, Plus, ShieldOff } from "lucide-react";
import type { DownloadItem, DownloadQueue } from "../types";
import { DownloadCard } from "./DownloadCard";

interface TorrentsViewProps {
  torrents: DownloadItem[];
  queueMap: Map<string, DownloadQueue>;
  showSegmentDetails: boolean;
  disableSeedingAfterComplete: boolean;
  onToggleGlobalDisableSeeding: (disable: boolean) => void;
  onAddTorrent: () => void;
  onTogglePause: (item: DownloadItem) => void;
  onDelete: (id: string) => void;
  onUpdateSpeedLimit: (id: string, speedLimitBps: number) => void;
  onOpenFile: (item: DownloadItem) => void;
  onOpenFolder: (item: DownloadItem) => void;
  onOpenPopup: (item: DownloadItem) => void;
}

type TorrentFilter = "all" | "active" | "completed" | "seeding";

export function TorrentsView({
  torrents,
  queueMap,
  showSegmentDetails,
  disableSeedingAfterComplete,
  onToggleGlobalDisableSeeding,
  onAddTorrent,
  onTogglePause,
  onDelete,
  onUpdateSpeedLimit,
  onOpenFile,
  onOpenFolder,
  onOpenPopup,
}: TorrentsViewProps) {
  const [filter, setFilter] = useState<TorrentFilter>("all");

  const stats = useMemo(() => {
    const active = torrents.filter((t) => t.status === "downloading").length;
    const completed = torrents.filter((t) => t.status === "completed").length;
    const seeding = torrents.filter((t) => t.status === "seeding").length;
    return { active, completed, seeding };
  }, [torrents]);

  const filtered = useMemo(() => {
    return torrents.filter((t) => {
      if (filter === "active") return t.status === "downloading" || t.status === "queued" || t.status === "paused";
      if (filter === "completed") return t.status === "completed";
      if (filter === "seeding") return t.status === "seeding";
      return true;
    });
  }, [torrents, filter]);

  return (
    <div className="flex flex-col gap-3">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-2 px-1.5 pt-0.5">
        <div>
          <h1 className="text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">
            Torrents
          </h1>
          <p className="text-[11.5px] text-[var(--text-muted)]">
            BitTorrent & magnet downloads powered by librqbit · peers, trackers & file selection
          </p>
        </div>
        <button
          type="button"
          onClick={onAddTorrent}
          className="glass-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12px] font-semibold"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Magnet / .torrent
        </button>
      </div>

      {/* Global Disable Seeding Toggle Banner */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300">
            <ShieldOff className="h-4.5 w-4.5" />
          </div>
          <div>
            <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
              Disable seeding after download completes
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              Immediately stops uploading the moment a torrent reaches 100%. Overridable per torrent below.
            </div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={disableSeedingAfterComplete}
          onClick={() => onToggleGlobalDisableSeeding(!disableSeedingAfterComplete)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            disableSeedingAfterComplete
              ? "bg-gradient-to-r from-amber-400 to-orange-500 shadow-[0_0_12px_rgba(251,191,36,0.4)]"
              : "bg-slate-400/35 dark:bg-white/15"
          }`}
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
              disableSeedingAfterComplete ? "left-[22px]" : "left-0.5"
            }`}
          />
        </button>
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-1.5">
          {(
            [
              { id: "all", label: `All (${torrents.length})` },
              { id: "active", label: `Active (${stats.active})` },
              { id: "completed", label: `Completed (${stats.completed})` },
              { id: "seeding", label: `Seeding (${stats.seeding})` },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilter(pill.id)}
              className={`rounded-full px-3 py-1 text-[11.5px] font-semibold transition ${
                filter === pill.id
                  ? "sidebar-active text-[var(--text-primary)]"
                  : "glass-pill text-[var(--text-secondary)]"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Torrent Cards */}
      {filtered.length === 0 ? (
        <div className="glass-card flex flex-col items-center justify-center rounded-2xl p-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500 dark:text-amber-300">
            <Magnet className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-[14px] font-semibold text-[var(--text-primary)]">
            {torrents.length === 0 ? "No torrents yet" : "No torrents in this filter"}
          </h3>
          <p className="mt-1 max-w-xs text-[12px] text-[var(--text-muted)]">
            Add a <code className="font-mono">magnet:</code> URI or open a local{" "}
            <code className="font-mono">.torrent</code> file to inspect files, peers, and trackers.
          </p>
          {torrents.length === 0 && (
            <button
              type="button"
              onClick={onAddTorrent}
              className="glass-btn-primary mt-4 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-semibold"
            >
              <Plus className="h-4 w-4" />
              Add Torrent
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 pb-2">
          {filtered.map((item) => (
            <DownloadCard
              key={item.id}
              item={item}
              queue={item.queue_id ? queueMap.get(item.queue_id) : undefined}
              showSegmentDetails={showSegmentDetails}
              onTogglePause={onTogglePause}
              onDelete={onDelete}
              onUpdateSpeedLimit={onUpdateSpeedLimit}
              onOpenFile={onOpenFile}
              onOpenFolder={onOpenFolder}
              onOpenPopup={onOpenPopup}
              defaultPeersOpen
            />
          ))}
        </div>
      )}
    </div>
  );
}
