import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Clapperboard,
  ClipboardPaste,
  Download,
  Film,
  FolderOpen,
  KeyRound,
  Loader2,
  Trash2,
  Wrench,
} from "lucide-react";
import { api } from "../services/api";
import type {
  DownloadItem,
  DownloadQueue,
  StartVideoDownloadInput,
  VideoMetadata,
} from "../types";
import { formatDuration, isInstagramReelUrl } from "../utils/format";
import { DownloadCard } from "./DownloadCard";

interface InstagramReelsViewProps {
  reels: DownloadItem[];
  queueMap: Map<string, DownloadQueue>;
  defaultSavePath: string;
  defaultQueueId: string | null;
  showSegmentDetails: boolean;
  ytdlpAvailable: boolean;
  cookiesPath: string;
  prefillUrl?: string | null;
  autoFetchPrefill?: boolean;
  onConsumePrefill?: () => void;
  onSaveCookiesPath: (path: string) => Promise<void>;
  onOpenYtDlpWizard: () => void;
  onStartReel: (input: StartVideoDownloadInput) => Promise<void>;
  onTogglePause: (item: DownloadItem) => void;
  onDelete: (id: string) => void;
  onUpdateSpeedLimit: (id: string, speedLimitBps: number) => void;
  onOpenFile: (item: DownloadItem) => void;
  onOpenFolder: (item: DownloadItem) => void;
  onOpenPopup: (item: DownloadItem) => void;
}

export function InstagramReelsView({
  reels,
  queueMap,
  defaultSavePath,
  defaultQueueId,
  showSegmentDetails,
  ytdlpAvailable,
  cookiesPath,
  prefillUrl,
  autoFetchPrefill = false,
  onConsumePrefill,
  onSaveCookiesPath,
  onOpenYtDlpWizard,
  onStartReel,
  onTogglePause,
  onDelete,
  onUpdateSpeedLimit,
  onOpenFile,
  onOpenFolder,
  onOpenPopup,
}: InstagramReelsViewProps) {
  const [url, setUrl] = useState("");
  const [fetching, setFetching] = useState(false);
  const [starting, setStarting] = useState(false);
  const [metadata, setMetadata] = useState<VideoMetadata | null>(null);
  const [selectedFormatId, setSelectedFormatId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [autoPrompted, setAutoPrompted] = useState(false);

  // Auto-open Setup Wizard when entering the Instagram Reels tab while yt-dlp is missing
  useEffect(() => {
    if (!ytdlpAvailable && !autoPrompted) {
      setAutoPrompted(true);
      onOpenYtDlpWizard();
    }
  }, [ytdlpAvailable, autoPrompted, onOpenYtDlpWizard]);

  // Populate prefilled Reel URL from clipboard monitor or browser extension button
  useEffect(() => {
    if (prefillUrl && prefillUrl.trim()) {
      const target = prefillUrl.trim();
      setUrl(target);
      setMetadata(null);
      setError(null);
      onConsumePrefill?.();

      if (autoFetchPrefill && ytdlpAvailable && isInstagramReelUrl(target)) {
        setFetching(true);
        api
          .fetchVideoFormats(target, cookiesPath.trim() || undefined)
          .then((meta) => {
            setMetadata(meta);
            if (meta.formats.length > 0) {
              setSelectedFormatId(meta.formats[0].format_id);
            }
          })
          .catch((err) => {
            const msg = err instanceof Error ? err.message : String(err);
            setError(msg);
          })
          .finally(() => {
            setFetching(false);
          });
      }
    }
  }, [prefillUrl, autoFetchPrefill, ytdlpAvailable, cookiesPath, onConsumePrefill]);

  const handlePaste = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) {
        setUrl(text);
        setMetadata(null);
        setError(null);
      }
    } catch {
      setError("Could not read clipboard. Paste directly into the input box.");
    }
  };

  const handleFetchReel = async () => {
    const trimmed = url.trim();
    if (!trimmed) {
      setError("Paste a Reel or post URL first.");
      return;
    }
    if (!isInstagramReelUrl(trimmed)) {
      setError("Enter a valid Reel or post link (/reel/..., /reels/..., or /p/...).");
      return;
    }
    if (!ytdlpAvailable) {
      onOpenYtDlpWizard();
      return;
    }

    setFetching(true);
    setError(null);
    setMetadata(null);
    try {
      const meta = await api.fetchVideoFormats(
        trimmed,
        cookiesPath.trim() || undefined
      );
      setMetadata(meta);
      if (meta.formats.length > 0) {
        setSelectedFormatId(meta.formats[0].format_id);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      if (msg.toLowerCase().includes("yt-dlp was not found")) {
        onOpenYtDlpWizard();
      }
    } finally {
      setFetching(false);
    }
  };

  const handleDownloadReel = async () => {
    if (!metadata) return;
    const chosen =
      metadata.formats.find((f) => f.format_id === selectedFormatId) ??
      metadata.formats[0];
    if (!chosen) return;

    setStarting(true);
    setError(null);
    try {
      await onStartReel({
        url: metadata.url,
        title: metadata.title || "Reel Download",
        format_id: chosen.format_id,
        ext: chosen.ext,
        save_path: defaultSavePath,
        queue_id: defaultQueueId,
        is_audio_only: chosen.is_audio_only,
        category: "instagram",
        cookies_path: cookiesPath.trim() || null,
      });
      setMetadata(null);
      setUrl("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false);
    }
  };

  const handlePickCookies = async () => {
    const picked = await api.pickCookiesFile();
    if (picked) {
      await onSaveCookiesPath(picked);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-2 px-1.5 pt-0.5">
        <div>
          <h1 className="text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">
            Reels Downloader
          </h1>
          <p className="text-[11.5px] text-[var(--text-muted)]">
            Save short-form reels, clips & MP3 audio tracks you own or have permission to download
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenYtDlpWizard}
          className="glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)]"
        >
          <Wrench className="h-3.5 w-3.5 text-fuchsia-500 dark:text-fuchsia-300" />
          <span>{ytdlpAvailable ? "Video Engine Ready" : "Setup Video Engine"}</span>
        </button>
      </div>

      {/* Fetch Card */}
      <div className="glass-card flex flex-col gap-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1">
            <Clapperboard className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fuchsia-500 dark:text-fuchsia-300" />
            <input
              type="text"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleFetchReel();
              }}
              placeholder="Paste reel or post URL (https://.../reel/...)"
              className="glass-input w-full rounded-xl py-2.5 pl-9 pr-3 text-[12.5px] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <button
            type="button"
            onClick={handlePaste}
            className="glass-pill inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2.5 text-[12px] font-medium text-[var(--text-primary)]"
          >
            <ClipboardPaste className="h-3.5 w-3.5 text-sky-500 dark:text-sky-300" />
            <span>Paste</span>
          </button>

          <button
            type="button"
            onClick={handleFetchReel}
            disabled={fetching}
            className="glass-btn-primary inline-flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2.5 text-[12px] font-semibold disabled:opacity-60"
          >
            {fetching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Film className="h-3.5 w-3.5" />
            )}
            <span>{fetching ? "Fetching…" : "Fetch Reel"}</span>
          </button>
        </div>

        {/* Optional cookies.txt setting */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--glass-border)] pt-2.5">
          <div className="flex min-w-0 items-center gap-2 text-[11.5px] text-[var(--text-secondary)]">
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-300" />
            <span className="truncate font-medium">
              Use cookies.txt (for private/rate-limited Reels):
            </span>
            {cookiesPath ? (
              <span
                className="max-w-[260px] truncate rounded-md bg-black/5 px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] dark:bg-white/10"
                title={cookiesPath}
              >
                {cookiesPath}
              </span>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)]">Not set (optional)</span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handlePickCookies}
              className="glass-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)]"
            >
              <FolderOpen className="h-3 w-3 text-sky-500 dark:text-sky-300" />
              Browse
            </button>
            {cookiesPath && (
              <button
                type="button"
                onClick={() => onSaveCookiesPath("")}
                title="Clear cookies.txt"
                className="glass-pill flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-rose-500"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {!ytdlpAvailable && (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-amber-500/10 px-3 py-2 text-[12px] ring-1 ring-inset ring-amber-400/35">
            <span className="text-amber-800 dark:text-amber-200">
              Video engine (<strong>yt-dlp</strong>) is required to fetch Reels.
            </span>
            <button
              type="button"
              onClick={onOpenYtDlpWizard}
              className="glass-btn-primary shrink-0 rounded-lg px-3 py-1 text-[11.5px] font-semibold"
            >
              Setup Wizard
            </button>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Preview Card */}
      {metadata && (
        <div className="glass-card flex flex-col gap-3 rounded-2xl p-4 animate-fade-in sm:flex-row">
          {metadata.thumbnail ? (
            <img
              src={metadata.thumbnail}
              alt={metadata.title}
              className="h-44 w-full shrink-0 rounded-xl object-cover ring-1 ring-[var(--glass-border)] sm:w-32"
            />
          ) : (
            <div className="flex h-44 w-full shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-500/20 to-purple-500/20 text-fuchsia-400 sm:w-32">
              <Clapperboard className="h-10 w-10" />
            </div>
          )}

          <div className="flex min-w-0 flex-1 flex-col justify-between gap-3">
            <div>
              <h3 className="line-clamp-2 text-[14px] font-semibold text-[var(--text-primary)]">
                {metadata.title}
              </h3>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
                {metadata.uploader && (
                  <span className="font-medium text-fuchsia-600 dark:text-fuchsia-300">
                    @{metadata.uploader.replace(/^@/, "")}
                  </span>
                )}
                {metadata.duration_secs ? (
                  <span>· {formatDuration(metadata.duration_secs)}</span>
                ) : null}
              </div>

              {/* Format / Quality Picker */}
              <div className="mt-3 flex flex-wrap gap-1.5">
                {metadata.formats.slice(0, 4).map((f) => {
                  const selected = selectedFormatId === f.format_id;
                  return (
                    <button
                      key={f.format_id}
                      type="button"
                      onClick={() => setSelectedFormatId(f.format_id)}
                      className={`rounded-xl px-3 py-1.5 text-[11.5px] font-semibold transition ${
                        selected
                          ? "sidebar-active text-[var(--text-primary)]"
                          : "glass-pill text-[var(--text-secondary)]"
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setMetadata(null)}
                className="glass-pill rounded-xl px-3 py-2 text-[12px] font-medium text-[var(--text-secondary)]"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={handleDownloadReel}
                disabled={starting}
                className="glass-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-semibold disabled:opacity-60"
              >
                {starting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                <span>{starting ? "Starting…" : "Download Reel"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Downloaded Reels List */}
      {reels.length === 0 && !metadata ? (
        <div className="glass-card flex flex-col items-center justify-center rounded-2xl p-10 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-fuchsia-500/15 text-fuchsia-500 dark:text-fuchsia-300">
            <Clapperboard className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-[14px] font-semibold text-[var(--text-primary)]">
            No Reels yet
          </h3>
          <p className="mt-1 max-w-sm text-[12px] text-[var(--text-muted)]">
            Paste any <code className="font-mono">/reel/</code>,{" "}
            <code className="font-mono">/reels/</code>, or{" "}
            <code className="font-mono">/p/</code> link above — or copy one while
            Clipboard Monitoring is enabled to jump straight here.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 pb-2">
          {reels.map((item) => (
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
            />
          ))}
        </div>
      )}
    </div>
  );
}
