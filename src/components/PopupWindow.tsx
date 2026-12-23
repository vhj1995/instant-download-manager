import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  FolderOpen,
  Minus,
  Pause,
  Pin,
  PinOff,
  Play,
  RotateCw,
  X,
} from "lucide-react";
import { api } from "../services/api";
import type { AppTheme, DownloadItem } from "../types";
import {
  formatBytes,
  formatEta,
  formatSpeed,
  parseSegments,
} from "../utils/format";
import { SegmentedProgressBar } from "./SegmentedProgressBar";

interface PopupWindowProps {
  downloadId: string;
}

const STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  downloading: {
    label: "Downloading",
    cls: "bg-sky-500/15 text-sky-700 ring-sky-400/35 dark:text-sky-300",
  },
  seeding: {
    label: "Seeding",
    cls: "bg-teal-500/15 text-teal-700 ring-teal-400/35 dark:text-teal-300",
  },
  paused: {
    label: "Paused",
    cls: "bg-amber-500/15 text-amber-700 ring-amber-400/35 dark:text-amber-300",
  },
  completed: {
    label: "Completed",
    cls: "bg-emerald-500/15 text-emerald-700 ring-emerald-400/35 dark:text-emerald-300",
  },
  queued: {
    label: "Queued",
    cls: "bg-indigo-500/15 text-indigo-700 ring-indigo-400/35 dark:text-indigo-300",
  },
  error: {
    label: "Error",
    cls: "bg-rose-500/15 text-rose-700 ring-rose-400/35 dark:text-rose-300",
  },
};

export function PopupWindow({ downloadId }: PopupWindowProps) {
  const [item, setItem] = useState<DownloadItem | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("dark");
  const [uiTheme, setUiTheme] = useState<AppTheme>("ios");
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [vibrancySupported, setVibrancySupported] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getDownload(downloadId),
      api.getSettings(),
      api.getAppInfo(),
    ])
      .then(([dl, settings, info]) => {
        if (!active) return;
        setItem(dl);
        setTheme(settings.theme === "light" ? "light" : "dark");
        const savedUi = settings.ui_theme as AppTheme | undefined;
        setUiTheme(
          savedUi && ["ios", "win11", "winxp", "win98", "winamp"].includes(savedUi)
            ? savedUi
            : "ios"
        );
        setVibrancySupported(info.vibrancy_supported);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [downloadId]);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", uiTheme);
    const shouldBeDark =
      uiTheme === "winamp"
        ? true
        : uiTheme === "winxp" || uiTheme === "win98"
          ? false
          : theme === "dark";
    if (shouldBeDark) root.classList.add("dark");
    else root.classList.remove("dark");
  }, [theme, uiTheme]);

  useEffect(() => {
    let unlistenTheme: (() => void) | null = null;
    api
      .onThemeChanged((evt) => {
        if (evt.ui_theme) setUiTheme(evt.ui_theme);
        if (evt.theme) setTheme(evt.theme === "light" ? "light" : "dark");
      })
      .then((fn) => {
        unlistenTheme = fn;
      });
    return () => {
      unlistenTheme?.();
    };
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    api
      .onDownloadProgress((evt) => {
        if (evt.id !== downloadId) return;
        setItem((prev) =>
          prev
            ? {
                ...prev,
                downloaded_size: evt.downloaded_size,
                total_size: evt.total_size,
                speed_bps: evt.speed_bps,
                status: evt.status,
                segments_json: JSON.stringify(evt.segments),
                supports_ranges: evt.supports_ranges,
                filename: evt.filename,
                error_message: evt.error_message,
                extra_meta_json: evt.extra_meta_json ?? prev.extra_meta_json,
              }
            : prev
        );
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, [downloadId]);

  const handleTogglePin = async () => {
    const next = !alwaysOnTop;
    setAlwaysOnTop(next);
    await api.setPopupAlwaysOnTop(next).catch(() => {});
  };

  const handleTogglePause = async () => {
    if (!item) return;
    setError(null);
    try {
      const updated =
        item.status === "downloading" || item.status === "seeding"
          ? await api.pauseDownload(item.id)
          : await api.startDownload(item.id);
      if (updated) setItem(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancel = async () => {
    if (!item) return;
    try {
      if (item.status === "downloading" || item.status === "seeding") {
        await api.pauseDownload(item.id);
      }
    } finally {
      await api.windowControls.close();
    }
  };

  const handleOpenFile = async () => {
    if (!item) return;
    setError(null);
    try {
      await api.openDownloadFile(item.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenFolder = async () => {
    if (!item) return;
    setError(null);
    try {
      await api.openDownloadFolder(item.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const segments = item ? parseSegments(item.segments_json) : [];
  const hasKnownSize = item ? item.total_size > 0 : false;
  const pct =
    item && hasKnownSize
      ? Math.min(100, (item.downloaded_size / item.total_size) * 100)
      : item?.status === "completed" || item?.status === "seeding"
        ? 100
        : 0;
  const remaining =
    item && hasKnownSize ? Math.max(0, item.total_size - item.downloaded_size) : 0;
  const isCompleted = item?.status === "completed";
  const isRunning = item?.status === "downloading" || item?.status === "seeding";
  const badge = item ? STATUS_STYLE[item.status] ?? STATUS_STYLE.queued : null;

  const isGlassTheme = uiTheme === "ios" || uiTheme === "win11";

  return (
    <div
      className="app-shell flex h-screen w-screen flex-col overflow-hidden rounded-xl"
      style={
        !vibrancySupported && isGlassTheme
          ? {
              background:
                theme === "dark"
                  ? "rgba(11, 16, 28, 0.96)"
                  : "rgba(241, 245, 255, 0.97)",
            }
          : undefined
      }
    >
      {/* Compact Draggable Header */}
      <header
        data-tauri-drag-region
        className="app-titlebar flex h-10 shrink-0 select-none items-center justify-between border-b border-[var(--glass-border)] px-3"
      >
        <div
          data-tauri-drag-region
          className="app-titlebar-text flex min-w-0 items-center gap-2 text-[12px] font-semibold text-[var(--text-primary)]"
        >
          <img
            src="/app-icon.png"
            alt="Icon"
            data-tauri-drag-region
            className="h-5 w-5 shrink-0 rounded-md"
            draggable={false}
          />
          <span className="truncate" data-tauri-drag-region>
            {item ? `${pct.toFixed(0)}% · ${item.filename}` : "Download Progress"}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={handleTogglePin}
            title={alwaysOnTop ? "Unpin window" : "Always on top"}
            className={`win-btn flex h-7 w-7 items-center justify-center rounded-md transition ${
              alwaysOnTop
                ? "bg-purple-500/20 text-purple-500 dark:text-purple-300"
                : "text-[var(--text-muted)] hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            {alwaysOnTop ? (
              <PinOff className="h-3.5 w-3.5" />
            ) : (
              <Pin className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => api.windowControls.minimize()}
            aria-label="Minimize"
            className="win-btn flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => api.windowControls.close()}
            aria-label="Close"
            className="win-btn-close flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-rose-500/85 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Body */}
      <main className="flex flex-1 flex-col justify-between gap-3 p-4">
        {loading ? (
          <div className="flex flex-1 items-center justify-center text-[12.5px] text-[var(--text-muted)]">
            Loading transfer details…
          </div>
        ) : !item ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-[12.5px] text-[var(--text-muted)]">
            <AlertTriangle className="h-5 w-5 text-amber-400" />
            <span>This download is no longer in the library.</span>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-2.5">
              {/* Filename + Status */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h1
                    className="truncate text-[14px] font-semibold text-[var(--text-primary)]"
                    title={item.filename}
                  >
                    {item.filename}
                  </h1>
                  <p
                    className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--text-muted)]"
                    title={item.url}
                  >
                    {item.url}
                  </p>
                </div>
                {badge && (
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ring-1 ring-inset ${badge.cls}`}
                  >
                    {badge.label}
                  </span>
                )}
              </div>

              {/* IDM-style Detail Grid */}
              <div className="glass-card grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl px-3 py-2.5 text-[11.5px]">
                <InfoRow
                  label="File size"
                  value={hasKnownSize ? formatBytes(item.total_size) : "Unknown"}
                />
                <InfoRow
                  label="Downloaded"
                  value={`${formatBytes(item.downloaded_size)}${
                    hasKnownSize ? ` (${pct.toFixed(1)}%)` : ""
                  }`}
                />
                <InfoRow
                  label="Transfer rate"
                  value={isRunning ? formatSpeed(item.speed_bps) : "0 B/s"}
                  highlight={isRunning}
                  lcd
                />
                <InfoRow
                  label="Time left"
                  value={
                    isRunning
                      ? hasKnownSize
                        ? formatEta(remaining, item.speed_bps)
                        : "Calculating…"
                      : isCompleted
                        ? "Done"
                        : "—"
                  }
                  lcd
                />
                <InfoRow
                  label="Resume capability"
                  value={item.supports_ranges ? "Yes" : "No"}
                />
                <InfoRow
                  label="Connections"
                  value={
                    item.category === "torrents"
                      ? "BitTorrent"
                      : `${segments.length || item.max_connections} streams`
                  }
                />
              </div>

              {/* Segmented Progress Bar */}
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>Progress</span>
                  <span className="tabular-nums font-semibold text-[var(--text-primary)]">
                    {pct.toFixed(1)}%
                  </span>
                </div>
                <SegmentedProgressBar
                  segments={segments}
                  status={item.status === "seeding" ? "completed" : item.status}
                />
              </div>

              {(error || item.error_message) && (
                <div className="flex items-center gap-1.5 rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-700 ring-1 ring-inset ring-rose-400/30 dark:text-rose-300">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{error || item.error_message}</span>
                </div>
              )}
            </div>

            {/* Bottom Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--glass-border)] pt-3">
              {isCompleted ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleOpenFile}
                    className="glass-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[12px] font-semibold"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenFolder}
                    className="glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)]"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-sky-500 dark:text-sky-300" />
                    Open Folder
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleTogglePause}
                    className="glass-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[12px] font-semibold"
                  >
                    {isRunning ? (
                      <>
                        <Pause className="h-3.5 w-3.5" />
                        Pause
                      </>
                    ) : item.status === "error" ? (
                      <>
                        <RotateCw className="h-3.5 w-3.5" />
                        Retry
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" />
                        Resume
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="glass-pill rounded-xl px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:border-rose-400/45 hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-300"
                  >
                    Cancel
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => api.windowControls.close()}
                className="glass-pill rounded-xl px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)]"
              >
                Close
              </button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function InfoRow({
  label,
  value,
  highlight = false,
  lcd = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
  lcd?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[var(--text-muted)]">{label}</span>
      <span
        className={`truncate tabular-nums font-semibold ${
          lcd ? "lcd-readout " : ""
        }${
          highlight
            ? "text-emerald-600 dark:text-emerald-300"
            : "text-[var(--text-primary)]"
        }`}
      >
        {value}
      </span>
    </div>
  );
}
