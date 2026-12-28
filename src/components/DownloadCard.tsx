import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  ExternalLink,
  FileArchive,
  FileCode2,
  FileText,
  Film,
  FolderOpen,
  Gauge,
  HardDrive,
  Magnet,
  Network,
  Pause,
  PictureInPicture2,
  Play,
  RotateCw,
  Trash2,
} from "lucide-react";
import type {
  DownloadItem,
  DownloadQueue,
  TorrentFileInfo,
  TorrentPeerStats,
} from "../types";
import { api } from "../services/api";
import {
  extractHost,
  formatBytes,
  formatEta,
  formatSpeed,
  getExtension,
  parseSegments,
} from "../utils/format";
import { SegmentedProgressBar } from "./SegmentedProgressBar";

interface DownloadCardProps {
  item: DownloadItem;
  queue?: DownloadQueue;
  showSegmentDetails: boolean;
  onTogglePause: (item: DownloadItem) => void;
  onDelete: (id: string) => void;
  onUpdateSpeedLimit: (id: string, speedLimitBps: number) => void;
  onOpenFile?: (item: DownloadItem) => void;
  onOpenFolder?: (item: DownloadItem) => void;
  onOpenPopup?: (item: DownloadItem) => void;
  defaultPeersOpen?: boolean;
}

const SPEED_PRESETS = [
  { label: "Unlimited", bps: 0 },
  { label: "512 KB/s", bps: 512 * 1024 },
  { label: "1 MB/s", bps: 1024 * 1024 },
  { label: "2.5 MB/s", bps: Math.round(2.5 * 1024 * 1024) },
  { label: "5 MB/s", bps: 5 * 1024 * 1024 },
  { label: "10 MB/s", bps: 10 * 1024 * 1024 },
];

function FileBadge({ item }: { item: DownloadItem }) {
  const ext = getExtension(item.filename);
  if (
    item.category === "instagram" ||
    item.url.toLowerCase().includes("instagram.com")
  ) {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-500/25 to-pink-500/20 text-fuchsia-600 ring-1 ring-inset ring-fuchsia-400/35 dark:text-fuchsia-300">
        <Clapperboard className="h-5 w-5" />
      </div>
    );
  }
  if (item.category === "videos" || ["mp4", "mkv", "webm", "mov", "m4a"].includes(ext)) {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500/25 to-fuchsia-500/20 text-violet-600 ring-1 ring-inset ring-violet-400/35 dark:text-violet-300">
        <Film className="h-5 w-5" />
      </div>
    );
  }
  if (item.category === "torrents" || ext === "torrent") {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500/25 to-orange-500/20 text-amber-600 ring-1 ring-inset ring-amber-400/35 dark:text-amber-300">
        <Magnet className="h-5 w-5" />
      </div>
    );
  }
  if (["zip", "rar", "7z", "tar", "gz", "xz"].includes(ext)) {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500/25 to-teal-500/20 text-emerald-600 ring-1 ring-inset ring-emerald-400/35 dark:text-emerald-300">
        <FileArchive className="h-5 w-5" />
      </div>
    );
  }
  if (["iso", "img", "exe", "msi"].includes(ext)) {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500/25 to-indigo-500/20 text-sky-600 ring-1 ring-inset ring-sky-400/35 dark:text-sky-300">
        <HardDrive className="h-5 w-5" />
      </div>
    );
  }
  if (["js", "ts", "rs", "py", "json"].includes(ext)) {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500/25 to-blue-500/20 text-cyan-600 ring-1 ring-inset ring-cyan-400/35 dark:text-cyan-300">
        <FileCode2 className="h-5 w-5" />
      </div>
    );
  }
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-slate-500/20 to-sky-500/15 text-slate-600 ring-1 ring-inset ring-slate-400/30 dark:text-slate-300">
      <FileText className="h-5 w-5" />
    </div>
  );
}

const STATUS_BADGE: Record<string, { label: string; className: string }> = {
  downloading: {
    label: "Downloading",
    className:
      "bg-sky-500/15 text-sky-700 ring-sky-400/30 dark:bg-sky-400/15 dark:text-sky-300",
  },
  seeding: {
    label: "Seeding",
    className:
      "bg-teal-500/15 text-teal-700 ring-teal-400/30 dark:bg-teal-400/15 dark:text-teal-300",
  },
  paused: {
    label: "Paused",
    className:
      "bg-amber-500/15 text-amber-700 ring-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300",
  },
  completed: {
    label: "Completed",
    className:
      "bg-emerald-500/15 text-emerald-700 ring-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300",
  },
  queued: {
    label: "Queued",
    className:
      "bg-indigo-500/15 text-indigo-700 ring-indigo-400/30 dark:bg-indigo-400/15 dark:text-indigo-300",
  },
  error: {
    label: "Error",
    className:
      "bg-rose-500/15 text-rose-700 ring-rose-400/30 dark:bg-rose-400/15 dark:text-rose-300",
  },
};

export function DownloadCard({
  item,
  queue,
  showSegmentDetails,
  onTogglePause,
  onDelete,
  onUpdateSpeedLimit,
  onOpenFile,
  onOpenFolder,
  onOpenPopup,
  defaultPeersOpen = false,
}: DownloadCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [peersOpen, setPeersOpen] = useState(defaultPeersOpen);
  const [peerStats, setPeerStats] = useState<TorrentPeerStats | null>(null);
  const [limitOpen, setLimitOpen] = useState(false);

  const isTorrent = item.category === "torrents";
  const torrentMeta = (() => {
    if (!isTorrent || !item.extra_meta_json) return null;
    try {
      const parsed = JSON.parse(item.extra_meta_json) as {
        files?: TorrentFileInfo[];
        selected_files?: number[];
        seed_on_complete?: boolean;
      };
      return parsed;
    } catch {
      return null;
    }
  })();
  const segments = parseSegments(item.segments_json);
  const hasKnownSize = item.total_size > 0;
  const pct = hasKnownSize
    ? Math.min(100, (item.downloaded_size / item.total_size) * 100)
    : item.status === "completed" || item.status === "seeding"
      ? 100
      : 0;
  const remaining = hasKnownSize
    ? Math.max(0, item.total_size - item.downloaded_size)
    : 0;
  const badge = STATUS_BADGE[item.status] ?? STATUS_BADGE.queued;
  const host = extractHost(item.url);

  useEffect(() => {
    if (!isTorrent || !peersOpen) return;
    let cancelled = false;
    const poll = () => {
      api
        .getTorrentPeerStats(item.id)
        .then((stats) => {
          if (!cancelled) setPeerStats(stats);
        })
        .catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isTorrent, peersOpen, item.id]);

  const handleToggleDisableSeed = async (disable: boolean) => {
    const nextSeed = !disable;
    await api.setTorrentSeeding(item.id, nextSeed);
    setPeerStats((prev) =>
      prev ? { ...prev, seed_on_complete: nextSeed } : prev
    );
  };

  const handleCardDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest("button, input, label, select, a")) return;
    onOpenPopup?.(item);
  };

  return (
    <article
      onDoubleClick={handleCardDoubleClick}
      className="glass-card relative rounded-2xl p-3.5"
      title={onOpenPopup ? "Double-click to open progress window" : undefined}
    >
      <div className="flex items-start gap-3">
        <FileBadge item={item} />

        <div className="min-w-0 flex-1">
          {/* Top row */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3
                  className="max-w-[380px] truncate text-[13.5px] font-semibold text-[var(--text-primary)]"
                  title={item.filename}
                >
                  {item.filename}
                </h3>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ring-inset ${badge.className}`}
                >
                  {badge.label}
                </span>
                {item.speed_limit_bps > 0 && (
                  <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                    Cap {formatSpeed(item.speed_limit_bps)}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--text-muted)]">
                <span className="max-w-[200px] truncate">{host}</span>
                <span>·</span>
                <span className="tabular-nums">
                  {isTorrent
                    ? "BitTorrent"
                    : item.supports_ranges
                      ? `${segments.length || item.max_connections} chunks`
                      : "Single stream"}
                </span>
                {queue && !isTorrent && (
                  <>
                    <span>·</span>
                    <span>{queue.name}</span>
                  </>
                )}
              </div>
            </div>

            {/* Right quick actions */}
            <div className="relative flex shrink-0 items-center gap-1">
              {isTorrent && (
                <button
                  type="button"
                  onClick={() => setPeersOpen((v) => !v)}
                  title="Peers, trackers & seeding"
                  className={`glass-pill flex h-8 w-8 items-center justify-center rounded-xl ${
                    peersOpen
                      ? "border-amber-400/50 bg-amber-500/20 text-amber-600 dark:text-amber-300"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  <Network className="h-3.5 w-3.5" />
                </button>
              )}

              {item.status !== "completed" && (
                <>
                  {!isTorrent && (
                    <button
                      type="button"
                      onClick={() => setLimitOpen((v) => !v)}
                      title="Set per-download speed limit"
                      className={`glass-pill flex h-8 w-8 items-center justify-center rounded-xl ${
                        item.speed_limit_bps > 0
                          ? "border-amber-400/50 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      <Gauge className="h-3.5 w-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onTogglePause(item)}
                    title={
                      item.status === "downloading" || item.status === "seeding"
                        ? "Pause"
                        : item.status === "error"
                          ? "Retry"
                          : "Resume"
                    }
                    className="glass-pill flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-primary)]"
                  >
                    {item.status === "downloading" || item.status === "seeding" ? (
                      <Pause className="h-3.5 w-3.5 text-amber-500 dark:text-amber-300" />
                    ) : item.status === "error" ? (
                      <RotateCw className="h-3.5 w-3.5 text-sky-500 dark:text-sky-300" />
                    ) : (
                      <Play className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-300" />
                    )}
                  </button>
                </>
              )}

              {showSegmentDetails && segments.length > 0 && (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  title="Inspect chunk segments"
                  className="glass-pill flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-secondary)]"
                >
                  {expanded ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              )}

              {onOpenPopup && (
                <button
                  type="button"
                  onClick={() => onOpenPopup(item)}
                  title="Open pop-out progress window"
                  className="glass-pill flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-secondary)]"
                >
                  <PictureInPicture2 className="h-3.5 w-3.5" />
                </button>
              )}

              {item.status === "completed" && onOpenFile && (
                <button
                  type="button"
                  onClick={() => onOpenFile(item)}
                  title="Open downloaded file"
                  className="glass-btn-primary inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-[11.5px] font-semibold"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>Open</span>
                </button>
              )}

              {item.status === "completed" && onOpenFolder && (
                <button
                  type="button"
                  onClick={() => onOpenFolder(item)}
                  title="Open containing folder"
                  className="glass-pill flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-secondary)]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => onDelete(item.id)}
                title="Remove download"
                className="glass-pill flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-muted)] hover:border-rose-400/45 hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>

              {limitOpen && (
                <div className="glass-panel-strong absolute right-0 top-10 z-30 w-44 rounded-2xl p-1.5 animate-modal-in">
                  <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    File Speed Cap
                  </div>
                  {SPEED_PRESETS.map((preset) => (
                    <button
                      key={preset.bps}
                      type="button"
                      onClick={() => {
                        onUpdateSpeedLimit(item.id, preset.bps);
                        setLimitOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] transition ${
                        item.speed_limit_bps === preset.bps
                          ? "bg-sky-500/20 font-semibold text-sky-700 dark:text-sky-200"
                          : "text-[var(--text-secondary)] hover:bg-[var(--glass-bg-hover)]"
                      }`}
                    >
                      <span className="tabular-nums">{preset.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Segmented progress bar */}
          <div className="mt-2.5">
            <SegmentedProgressBar
              segments={segments}
              status={item.status === "seeding" ? "completed" : item.status}
            />
          </div>

          {/* Error banner */}
          {item.status === "error" && item.error_message && (
            <div className="mt-2 flex items-center gap-1.5 rounded-xl bg-rose-500/10 px-2.5 py-1.5 text-[11.5px] text-rose-700 ring-1 ring-inset ring-rose-400/30 dark:text-rose-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate" title={item.error_message}>
                {item.error_message}
              </span>
            </div>
          )}

          {/* Metrics row */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
            <div className="tabular-nums text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--text-primary)]">
                {formatBytes(item.downloaded_size)}
              </span>{" "}
              <span className="text-[var(--text-muted)]">
                / {hasKnownSize ? formatBytes(item.total_size) : "Unknown"}
              </span>{" "}
              {hasKnownSize && (
                <span className="ml-1 font-semibold text-sky-600 dark:text-sky-300">
                  ({pct.toFixed(1)}%)
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 tabular-nums">
              <span
                className={`lcd-readout ${
                  item.status === "downloading"
                    ? "font-semibold text-emerald-600 dark:text-emerald-300"
                    : item.status === "seeding"
                      ? "font-semibold text-teal-600 dark:text-teal-300"
                      : "text-[var(--text-muted)]"
                }`}
              >
                {item.status === "downloading"
                  ? formatSpeed(item.speed_bps)
                  : item.status === "seeding"
                    ? "Seeding"
                    : item.status === "completed"
                      ? "Complete"
                      : "0 B/s"}
              </span>
              <span className="text-[var(--text-muted)]">
                ETA{" "}
                <strong className="lcd-readout font-medium text-[var(--text-secondary)]">
                  {item.status === "downloading"
                    ? hasKnownSize
                      ? formatEta(remaining, item.speed_bps)
                      : "Calculating"
                    : item.status === "completed" || item.status === "seeding"
                      ? "Done"
                      : "—"}
                </strong>
              </span>
            </div>
          </div>

          {/* Torrent Peers & Trackers Drawer */}
          {isTorrent && peersOpen && peerStats && (
            <div className="mt-3 rounded-xl bg-amber-500/[0.06] p-3 ring-1 ring-inset ring-amber-400/25 animate-fade-in">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3 text-[11.5px] tabular-nums">
                  <span>
                    <strong className="text-emerald-600 dark:text-emerald-300">
                      {peerStats.peers_live}
                    </strong>{" "}
                    <span className="text-[var(--text-muted)]">live peers</span>
                  </span>
                  <span>
                    <strong className="text-[var(--text-primary)]">
                      {peerStats.peers_queued}
                    </strong>{" "}
                    <span className="text-[var(--text-muted)]">queued</span>
                  </span>
                  <span>
                    <strong className="text-[var(--text-primary)]">
                      {peerStats.peers_seen}
                    </strong>{" "}
                    <span className="text-[var(--text-muted)]">seen</span>
                  </span>
                  <span>
                    <span className="text-[var(--text-muted)]">Up:</span>{" "}
                    <strong className="text-teal-600 dark:text-teal-300">
                      {formatSpeed(peerStats.upload_speed_bps)}
                    </strong>{" "}
                    <span className="text-[var(--text-muted)]">
                      ({formatBytes(peerStats.uploaded_bytes)})
                    </span>
                  </span>
                </div>

                <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={!peerStats.seed_on_complete}
                    onChange={(e) => handleToggleDisableSeed(e.target.checked)}
                    className="rounded accent-amber-500"
                  />
                  Disable seeding after completion
                </label>
              </div>

              {peerStats.info_hash && (
                <div className="mt-2 truncate font-mono text-[10px] text-[var(--text-muted)]">
                  Hash: {peerStats.info_hash}
                </div>
              )}

              {torrentMeta?.files && torrentMeta.files.length > 0 && (
                <div className="mt-2">
                  <div className="mb-1 text-[10.5px] font-semibold text-[var(--text-secondary)]">
                    Files ({torrentMeta.selected_files?.length || torrentMeta.files.length}/
                    {torrentMeta.files.length} selected)
                  </div>
                  <div className="glass-scroll flex max-h-24 flex-col gap-0.5 overflow-y-auto rounded-lg bg-black/[0.04] p-1.5 dark:bg-white/[0.04]">
                    {torrentMeta.files.map((f) => {
                      const selected =
                        !torrentMeta.selected_files?.length ||
                        torrentMeta.selected_files.includes(f.index);
                      return (
                        <div
                          key={f.index}
                          className={`flex items-center justify-between gap-2 text-[10.5px] ${
                            selected
                              ? "text-[var(--text-primary)]"
                              : "text-[var(--text-muted)] line-through opacity-60"
                          }`}
                        >
                          <span className="truncate">{f.path}</span>
                          <span className="shrink-0 tabular-nums text-[10px] text-[var(--text-muted)]">
                            {formatBytes(f.size)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {peerStats.trackers.length > 0 && (
                <div className="mt-1.5 flex max-h-20 flex-col gap-0.5 overflow-y-auto glass-scroll">
                  {peerStats.trackers.map((tr) => (
                    <div
                      key={tr}
                      className="truncate font-mono text-[10px] text-[var(--text-secondary)]"
                    >
                      • {tr}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Expandable chunk inspector */}
          {expanded && showSegmentDetails && segments.length > 0 && (
            <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-[var(--glass-border)] pt-2.5 sm:grid-cols-4 animate-fade-in">
              {segments.map((seg) => {
                const len = Math.max(0, seg.end - seg.start);
                const spct = len > 0 ? Math.min(100, (seg.downloaded / len) * 100) : 0;
                return (
                  <div
                    key={seg.index}
                    className="rounded-lg bg-black/[0.04] px-2 py-1.5 ring-1 ring-inset ring-black/5 dark:bg-white/[0.04] dark:ring-white/[0.06]"
                  >
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="font-semibold text-[var(--text-secondary)]">
                        #{seg.index + 1}
                      </span>
                      <span className="tabular-nums text-[var(--text-muted)]">
                        {len > 0 ? `${spct.toFixed(0)}%` : "stream"}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[9.5px] text-[var(--text-muted)]">
                      {formatBytes(seg.downloaded, 0)}
                      {len > 0 ? `/${formatBytes(len, 0)}` : ""}
                    </div>
                    <div className="mt-0.5 text-[9.5px] tabular-nums text-sky-600 dark:text-sky-300">
                      {seg.status === "completed"
                        ? "Done"
                        : item.status === "downloading"
                          ? formatSpeed(seg.speed_bps)
                          : seg.status}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
