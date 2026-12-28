import { useState, useEffect, useMemo, useRef } from "react";
import {
  CheckSquare,
  Film,
  FolderOpen,
  Link2,
  Loader2,
  Magnet,
  Square,
  X,
} from "lucide-react";
import type {
  ClipboardUrlEvent,
  CreateDownloadInput,
  CreateTorrentInput,
  DownloadCategory,
  DownloadQueue,
  InterceptedDownloadEvent,
  StartVideoDownloadInput,
  TorrentInspectResult,
  VideoMetadata,
} from "../types";
import { api } from "../services/api";
import {
  formatBytes,
  formatDuration,
  inferCategoryFromUrl,
  inferFilenameFromUrl,
  isTorrentSource,
  isVideoPlatformUrl,
} from "../utils/format";

interface AddUrlModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultSavePath: string;
  defaultConnections: number;
  defaultAutoStart: boolean;
  disableSeedingDefault: boolean;
  ytdlpAvailable: boolean;
  onOpenYtDlpWizard: () => void;
  onOpenTorrentWizard: (source: string) => void;
  queues: DownloadQueue[];
  prefill?: ClipboardUrlEvent | null;
  intercepted?: InterceptedDownloadEvent | null;
  autoFetchVideo?: boolean;
  onCancelIntercepted?: (url: string) => void;
  onSubmitHttp: (input: CreateDownloadInput) => Promise<void>;
  onSubmitVideo: (input: StartVideoDownloadInput) => Promise<void>;
  onSubmitTorrent: (input: CreateTorrentInput) => Promise<void>;
}

const PRESET_CONNS = [1, 4, 8, 16];

export function AddUrlModal({
  isOpen,
  onClose,
  defaultSavePath,
  defaultConnections,
  defaultAutoStart,
  disableSeedingDefault,
  ytdlpAvailable,
  onOpenYtDlpWizard,
  onOpenTorrentWizard,
  queues,
  prefill,
  intercepted,
  autoFetchVideo = false,
  onCancelIntercepted,
  onSubmitHttp,
  onSubmitVideo,
  onSubmitTorrent,
}: AddUrlModalProps) {
  const [url, setUrl] = useState("");
  const [filename, setFilename] = useState("");
  const [savePath, setSavePath] = useState(defaultSavePath);
  const [category, setCategory] = useState<DownloadCategory>("general");
  const [queueId, setQueueId] = useState<string>(queues[0]?.id ?? "queue-main");
  const [connections, setConnections] = useState(defaultConnections);
  const [speedLimitMb, setSpeedLimitMb] = useState(0);
  const [startImmediately, setStartImmediately] = useState(defaultAutoStart);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Intercepted / Probe state
  const [probing, setProbing] = useState(false);
  const [probedSize, setProbedSize] = useState<number>(0);
  const [probedMime, setProbedMime] = useState<string | null>(null);
  const [customHeaders, setCustomHeaders] = useState<Record<string, string> | undefined>(undefined);
  const filenameEditedRef = useRef(false);
  const probeIdRef = useRef(0);

  // Video (yt-dlp) state
  const [fetchingVideo, setFetchingVideo] = useState(false);
  const [videoMeta, setVideoMeta] = useState<VideoMetadata | null>(null);
  const [selectedFormatId, setSelectedFormatId] = useState("");

  // Torrent state
  const [inspectingTorrent, setInspectingTorrent] = useState(false);
  const [torrentMeta, setTorrentMeta] = useState<TorrentInspectResult | null>(null);
  const [selectedFileIndices, setSelectedFileIndices] = useState<number[]>([]);
  const [seedOnComplete, setSeedOnComplete] = useState(false);

  const detectedVideo = isVideoPlatformUrl(url);
  const detectedTorrent = isTorrentSource(url);

  useEffect(() => {
    if (isOpen) {
      const initialUrl = intercepted?.url ?? prefill?.url ?? "";
      const initialFilename =
        intercepted?.filename ??
        prefill?.filename ??
        (initialUrl ? inferFilenameFromUrl(initialUrl) : "");
      setUrl(initialUrl);
      setFilename(initialFilename);
      filenameEditedRef.current = false;
      setSavePath(defaultSavePath);
      setCategory(
        (prefill?.category as DownloadCategory) ||
          (initialUrl ? inferCategoryFromUrl(initialUrl) : "general")
      );
      setConnections(defaultConnections);
      setSpeedLimitMb(0);
      setQueueId(queues[0]?.id ?? "queue-main");
      setStartImmediately(intercepted ? true : defaultAutoStart);
      setVideoMeta(null);
      setSelectedFormatId("");
      setTorrentMeta(null);
      setSelectedFileIndices([]);
      setSeedOnComplete(!disableSeedingDefault);
      setProbedSize(intercepted?.fileSize && intercepted.fileSize > 0 ? intercepted.fileSize : 0);
      setProbedMime(intercepted?.mimeType ?? null);
      setCustomHeaders(intercepted?.headers ?? undefined);
      setProbing(false);
      setError(null);

      const currentProbeId = ++probeIdRef.current;

      // Auto-fetch metadata for intercepted direct HTTP downloads
      if (
        intercepted?.url &&
        /^https?:\/\//i.test(intercepted.url) &&
        !isVideoPlatformUrl(intercepted.url) &&
        !isTorrentSource(intercepted.url)
      ) {
        setProbing(true);
        api
          .probeDownloadInfo(intercepted.url, intercepted.headers ?? null)
          .then((info) => {
            if (probeIdRef.current !== currentProbeId) return;
            if (!filenameEditedRef.current && info.filename && info.filename !== "download.bin") {
              setFilename(info.filename);
            }
            if (info.total_size > 0) {
              setProbedSize(info.total_size);
            }
            if (info.mime_type) {
              setProbedMime(info.mime_type);
            }
          })
          .catch(() => {
            // Silently keep fallback filename/size if server rejects HEAD/range probe
          })
          .finally(() => {
            if (probeIdRef.current === currentProbeId) {
              setProbing(false);
            }
          });
      }

      // Auto-fetch video formats when invoked from YouTube extension button
      if (autoFetchVideo && initialUrl && isVideoPlatformUrl(initialUrl) && ytdlpAvailable) {
        setFetchingVideo(true);
        api
          .fetchVideoFormats(initialUrl)
          .then((meta) => {
            if (probeIdRef.current !== currentProbeId) return;
            setVideoMeta(meta);
            setFilename(meta.title);
            setCategory("videos");
            if (meta.formats.length > 0) {
              setSelectedFormatId(meta.formats[0].format_id);
            }
          })
          .catch((err) => {
            if (probeIdRef.current !== currentProbeId) return;
            const msg = err instanceof Error ? err.message : String(err);
            setError(msg);
          })
          .finally(() => {
            if (probeIdRef.current === currentProbeId) {
              setFetchingVideo(false);
            }
          });
      }
    } else {
      probeIdRef.current++;
    }
  }, [
    isOpen,
    defaultSavePath,
    defaultConnections,
    defaultAutoStart,
    disableSeedingDefault,
    queues,
    prefill,
    intercepted,
    autoFetchVideo,
    ytdlpAvailable,
  ]);

  const selectedTorrentBytes = useMemo(() => {
    if (!torrentMeta) return 0;
    if (torrentMeta.files.length === 0) return torrentMeta.total_size;
    return torrentMeta.files
      .filter((f) => selectedFileIndices.includes(f.index))
      .reduce((acc, f) => acc + f.size, 0);
  }, [torrentMeta, selectedFileIndices]);

  if (!isOpen) return null;

  const handleCancel = () => {
    if (intercepted?.url && onCancelIntercepted) {
      onCancelIntercepted(intercepted.url);
    }
    onClose();
  };

  const handleUrlChange = (val: string) => {
    setUrl(val);
    setError(null);
    setVideoMeta(null);
    setTorrentMeta(null);
    setProbedSize(0);
    setProbedMime(null);
    filenameEditedRef.current = false;
    if (val.trim()) {
      setFilename(inferFilenameFromUrl(val));
      setCategory(inferCategoryFromUrl(val));
    }
  };

  const handlePickFolder = async () => {
    const selected = await api.pickFolder(savePath);
    if (selected) setSavePath(selected);
  };

  const handlePickTorrentFile = async () => {
    const file = await api.pickTorrentFile();
    if (file) {
      onClose();
      onOpenTorrentWizard(file);
    }
  };

  const handleFetchVideoFormats = async () => {
    if (!url.trim()) return;
    if (!ytdlpAvailable) {
      onOpenYtDlpWizard();
      return;
    }
    setFetchingVideo(true);
    setError(null);
    try {
      const meta = await api.fetchVideoFormats(url.trim());
      setVideoMeta(meta);
      setFilename(meta.title);
      setCategory("videos");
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
      setFetchingVideo(false);
    }
  };

  const runTorrentInspect = async (source: string) => {
    if (!source.trim()) return;
    setInspectingTorrent(true);
    setError(null);
    try {
      const meta = await api.inspectTorrent(source.trim());
      setTorrentMeta(meta);
      setFilename(meta.name);
      setCategory("torrents");
      setSelectedFileIndices(meta.files.map((f) => f.index));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setInspectingTorrent(false);
    }
  };

  const toggleFileIndex = (idx: number) => {
    setSelectedFileIndices((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) {
      setError("Paste a direct HTTP/HTTPS URL, video link, magnet URI, or .torrent path.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      // Video download via yt-dlp
      if (videoMeta) {
        const chosen =
          videoMeta.formats.find((f) => f.format_id === selectedFormatId) ??
          videoMeta.formats[0];
        await onSubmitVideo({
          url: trimmed,
          title: filename.trim() || videoMeta.title,
          format_id: chosen.format_id,
          ext: chosen.ext,
          save_path: savePath.trim() || defaultSavePath,
          queue_id: queueId || null,
          is_audio_only: chosen.is_audio_only,
        });
        onClose();
        return;
      }

      // Video URL submitted while yt-dlp is missing — open Setup Wizard
      if (detectedVideo && !videoMeta && !ytdlpAvailable) {
        setSubmitting(false);
        onOpenYtDlpWizard();
        return;
      }

      // Torrent / Magnet download MUST go through the pre-download file-selection wizard first
      if ((detectedTorrent || torrentMeta) && !torrentMeta) {
        setSubmitting(false);
        onClose();
        onOpenTorrentWizard(trimmed);
        return;
      }

      if (detectedTorrent || torrentMeta) {
        if (torrentMeta && torrentMeta.files.length > 0 && selectedFileIndices.length === 0) {
          setError("Select at least one file to download from this torrent.");
          setSubmitting(false);
          return;
        }
        await onSubmitTorrent({
          source: trimmed,
          name: filename.trim() || torrentMeta?.name || inferFilenameFromUrl(trimmed),
          save_path: savePath.trim() || defaultSavePath,
          queue_id: queueId || null,
          selected_files: selectedFileIndices,
          seed_on_complete: seedOnComplete,
          total_size: selectedTorrentBytes || torrentMeta?.total_size || 0,
          info_hash: torrentMeta?.info_hash,
          trackers: torrentMeta?.trackers,
          files: torrentMeta?.files,
        });
        onClose();
        return;
      }

      // Direct HTTP/HTTPS multi-threaded download
      const finalName = filename.trim() || inferFilenameFromUrl(trimmed) || "download.bin";
      await onSubmitHttp({
        url: trimmed,
        filename: finalName,
        save_path: savePath.trim() || defaultSavePath,
        category,
        queue_id: queueId || null,
        max_connections: Math.max(1, Math.min(16, connections)),
        speed_limit_bps:
          speedLimitMb > 0 ? Math.round(speedLimitMb * 1024 * 1024) : 0,
        total_size: probedSize > 0 ? probedSize : undefined,
        start_immediately: startImmediately,
        custom_headers: customHeaders,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-md animate-fade-in"
      onMouseDown={(e) => e.target === e.currentTarget && handleCancel()}
    >
      <div className="glass-panel-strong flex max-h-[90vh] w-full max-w-[580px] flex-col overflow-hidden rounded-3xl animate-modal-in">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--glass-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-md ${
                detectedVideo
                  ? "bg-gradient-to-br from-violet-500 to-fuchsia-500 shadow-violet-500/30"
                  : detectedTorrent
                    ? "bg-gradient-to-br from-amber-500 to-orange-500 shadow-amber-500/30"
                    : "bg-gradient-to-br from-sky-400 to-indigo-500 shadow-sky-500/30"
              }`}
            >
              {detectedVideo ? (
                <Film className="h-4.5 w-4.5" />
              ) : detectedTorrent ? (
                <Magnet className="h-4.5 w-4.5" />
              ) : (
                <Link2 className="h-4.5 w-4.5" />
              )}
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                {detectedVideo
                  ? "Add Video Download"
                  : detectedTorrent
                    ? "Add Torrent / Magnet"
                    : "Add New Download"}
              </h2>
              <p className="text-[11.5px] text-[var(--text-muted)]">
                {detectedVideo
                  ? "Powered by yt-dlp — fetch formats & pick resolution"
                  : detectedTorrent
                    ? "Select files & seeding preference before downloading"
                    : "Multi-threaded HTTP/HTTPS download with Range resume"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            className="flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="glass-scroll flex flex-col gap-3.5 overflow-y-auto p-5"
        >
          {/* URL input + browse .torrent */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                URL, Video Link, Magnet, or .torrent File
              </label>
              <button
                type="button"
                onClick={handlePickTorrentFile}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 hover:underline dark:text-amber-300"
              >
                <Magnet className="h-3 w-3" />
                Open .torrent file
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                autoFocus
                value={url}
                onChange={(e) => handleUrlChange(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData("text");
                  if (!pasted) return;
                  if (isTorrentSource(pasted)) {
                    e.preventDefault();
                    onClose();
                    onOpenTorrentWizard(pasted.trim());
                    return;
                  }
                  if (isVideoPlatformUrl(pasted) && !ytdlpAvailable) {
                    setTimeout(() => onOpenYtDlpWizard(), 120);
                  }
                }}
                placeholder="https://..., YouTube/Vimeo link, or magnet:?xt=..."
                className="glass-input flex-1 rounded-xl px-3.5 py-2.5 text-[12.5px] placeholder:text-[var(--text-muted)]"
              />
              {detectedVideo && (
                <button
                  type="button"
                  onClick={handleFetchVideoFormats}
                  disabled={fetchingVideo}
                  className="glass-pill inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-[12px] font-semibold text-violet-700 disabled:opacity-60 dark:text-violet-300"
                >
                  {fetchingVideo ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Film className="h-3.5 w-3.5" />
                  )}
                  <span>{fetchingVideo ? "Fetching…" : "Formats"}</span>
                </button>
              )}
              {detectedTorrent && (
                <button
                  type="button"
                  onClick={() => runTorrentInspect(url)}
                  disabled={inspectingTorrent}
                  className="glass-pill inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-[12px] font-semibold text-amber-700 disabled:opacity-60 dark:text-amber-300"
                >
                  {inspectingTorrent ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Magnet className="h-3.5 w-3.5" />
                  )}
                  <span>{inspectingTorrent ? "Inspecting…" : "List Files"}</span>
                </button>
              )}
            </div>
          </div>

          {/* Video engine missing prompt */}
          {detectedVideo && !ytdlpAvailable && (
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-amber-500/10 px-3.5 py-2.5 text-[12px] ring-1 ring-inset ring-amber-400/35">
              <div className="text-amber-800 dark:text-amber-200">
                <strong>yt-dlp is not set up yet.</strong> Install or locate it to fetch video formats.
              </div>
              <button
                type="button"
                onClick={onOpenYtDlpWizard}
                className="glass-btn-primary shrink-0 rounded-lg px-3 py-1.5 text-[11.5px] font-semibold"
              >
                Setup Wizard
              </button>
            </div>
          )}

          {/* Video format picker */}
          {videoMeta && (
            <div className="rounded-2xl bg-violet-500/10 p-3 ring-1 ring-inset ring-violet-400/30 animate-fade-in">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                    {videoMeta.title}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {videoMeta.uploader ?? "Video"}
                    {videoMeta.duration_secs
                      ? ` · ${formatDuration(videoMeta.duration_secs)}`
                      : ""}
                  </div>
                </div>
              </div>
              <div className="mt-2.5 flex max-h-40 flex-col gap-1 overflow-y-auto glass-scroll pr-1">
                {videoMeta.formats.map((f) => {
                  const selected = selectedFormatId === f.format_id;
                  return (
                    <button
                      key={f.format_id}
                      type="button"
                      onClick={() => setSelectedFormatId(f.format_id)}
                      className={`flex items-center justify-between rounded-xl px-3 py-2 text-left text-[12px] transition ${
                        selected
                          ? "bg-violet-500/25 font-semibold text-violet-900 ring-1 ring-violet-400/50 dark:text-violet-100"
                          : "bg-black/[0.04] text-[var(--text-secondary)] hover:bg-black/[0.08] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
                      }`}
                    >
                      <span>
                        {f.label}
                        {f.note ? (
                          <span className="ml-1.5 text-[10.5px] font-normal text-[var(--text-muted)]">
                            · {f.note}
                          </span>
                        ) : null}
                      </span>
                      <span className="tabular-nums text-[11px] text-[var(--text-muted)]">
                        {f.filesize ? formatBytes(f.filesize) : f.ext.toUpperCase()}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Torrent file-selection checklist */}
          {torrentMeta && (
            <div className="rounded-2xl bg-amber-500/10 p-3 ring-1 ring-inset ring-amber-400/30 animate-fade-in">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                    {torrentMeta.name}
                  </div>
                  <div className="text-[11px] tabular-nums text-[var(--text-muted)]">
                    {selectedFileIndices.length}/{torrentMeta.files.length} files ·{" "}
                    {formatBytes(selectedTorrentBytes)}
                    {torrentMeta.trackers.length > 0
                      ? ` · ${torrentMeta.trackers.length} trackers`
                      : ""}
                  </div>
                </div>
                {torrentMeta.files.length > 0 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedFileIndices(torrentMeta.files.map((f) => f.index))
                      }
                      className="glass-pill rounded-lg px-2 py-1 text-[10.5px] font-medium"
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedFileIndices([])}
                      className="glass-pill rounded-lg px-2 py-1 text-[10.5px] font-medium"
                    >
                      None
                    </button>
                  </div>
                )}
              </div>

              {torrentMeta.files.length > 0 && (
                <div className="mt-2.5 flex max-h-40 flex-col gap-1 overflow-y-auto glass-scroll pr-1">
                  {torrentMeta.files.map((file) => {
                    const checked = selectedFileIndices.includes(file.index);
                    return (
                      <button
                        key={file.index}
                        type="button"
                        onClick={() => toggleFileIndex(file.index)}
                        className="flex items-center justify-between gap-2 rounded-lg bg-black/[0.04] px-2.5 py-1.5 text-left text-[11.5px] hover:bg-black/[0.08] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {checked ? (
                            <CheckSquare className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                          ) : (
                            <Square className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                          )}
                          <span className="truncate text-[var(--text-primary)]">
                            {file.path}
                          </span>
                        </span>
                        <span className="shrink-0 tabular-nums text-[10.5px] text-[var(--text-muted)]">
                          {formatBytes(file.size)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Probing / Resolved File Info indicator */}
          {(probing || probedSize > 0 || (intercepted && !detectedVideo && !detectedTorrent)) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sky-500/10 px-3 py-2 text-[11.5px] ring-1 ring-inset ring-sky-400/30">
              {probing ? (
                <span className="inline-flex items-center gap-2 text-sky-700 dark:text-sky-200">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Fetching file info...
                </span>
              ) : (
                <span className="text-[var(--text-secondary)]">
                  {probedSize > 0 ? (
                    <>
                      File size:{" "}
                      <strong className="tabular-nums text-[var(--text-primary)]">
                        {formatBytes(probedSize)}
                      </strong>
                    </>
                  ) : (
                    "File size: Unknown"
                  )}
                  {probedMime ? ` · ${probedMime}` : ""}
                </span>
              )}
              {intercepted && (
                <span className="text-[10.5px] text-[var(--text-muted)]">
                  Cancel sends download back to browser
                </span>
              )}
            </div>
          )}

          {/* Save As + Category */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Save As
              </label>
              <input
                type="text"
                value={filename}
                onChange={(e) => {
                  filenameEditedRef.current = true;
                  setFilename(e.target.value);
                }}
                placeholder="Auto-detected"
                className="glass-input w-full rounded-xl px-3 py-2 text-[12.5px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as DownloadCategory)}
                className="glass-input w-full rounded-xl px-3 py-2 text-[12.5px]"
              >
                <option value="general" className="bg-slate-900 text-white">
                  General
                </option>
                <option value="videos" className="bg-slate-900 text-white">
                  Videos
                </option>
                <option value="torrents" className="bg-slate-900 text-white">
                  Torrents
                </option>
              </select>
            </div>
          </div>

          {/* Save Folder */}
          <div>
            <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
              Save Folder
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={savePath}
                onChange={(e) => setSavePath(e.target.value)}
                className="glass-input flex-1 rounded-xl px-3 py-2 font-mono text-[12.5px]"
              />
              <button
                type="button"
                onClick={handlePickFolder}
                className="glass-pill inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-[12px] font-medium text-[var(--text-primary)]"
              >
                <FolderOpen className="h-3.5 w-3.5 text-sky-500 dark:text-sky-300" />
                <span>Browse</span>
              </button>
            </div>
          </div>

          {/* HTTP connections panel OR Torrent seeding toggle */}
          {detectedTorrent || torrentMeta ? (
            <label className="flex cursor-pointer items-center justify-between rounded-2xl bg-black/[0.035] px-3.5 py-2.5 ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.035]">
              <div>
                <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                  Disable seeding after download completes
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Stops uploading automatically the moment the torrent reaches 100%
                </div>
              </div>
              <input
                type="checkbox"
                checked={!seedOnComplete}
                onChange={(e) => setSeedOnComplete(!e.target.checked)}
                className="h-4 w-4 rounded accent-amber-500"
              />
            </label>
          ) : !videoMeta ? (
            <div className="rounded-2xl bg-black/[0.035] p-3 ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.035]">
              <div className="flex items-center justify-between">
                <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Parallel Connections (Segments)
                </label>
                <span className="tabular-nums rounded-lg bg-sky-500/15 px-2 py-0.5 text-[12px] font-semibold text-sky-700 dark:text-sky-300">
                  {connections} {connections === 1 ? "thread" : "threads"}
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={16}
                value={connections}
                onChange={(e) => setConnections(Number(e.target.value))}
                className="glass-range mt-2.5 w-full"
              />
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {PRESET_CONNS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setConnections(n)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold tabular-nums transition ${
                        connections === n
                          ? "bg-sky-500/25 text-sky-700 ring-1 ring-sky-400/50 dark:text-sky-200"
                          : "glass-pill text-[var(--text-muted)]"
                      }`}
                    >
                      {n}x
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    step={0.5}
                    value={speedLimitMb}
                    onChange={(e) =>
                      setSpeedLimitMb(Math.max(0, Number(e.target.value) || 0))
                    }
                    title="Per-download speed limit in MB/s (0 = unlimited)"
                    placeholder="Cap MB/s"
                    className="glass-input w-20 rounded-lg px-2 py-1 text-[11.5px] tabular-nums"
                  />
                  <select
                    value={queueId}
                    onChange={(e) => setQueueId(e.target.value)}
                    className="glass-input rounded-lg px-2.5 py-1 text-[11.5px]"
                  >
                    {queues.map((q) => (
                      <option
                        key={q.id}
                        value={q.id}
                        className="bg-slate-900 text-white"
                      >
                        {q.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          ) : null}

          {error && (
            <div className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-200">
              {error}
            </div>
          )}

          {/* Footer actions */}
          <div className="mt-1 flex items-center justify-between pt-1">
            {!videoMeta && !detectedTorrent && !torrentMeta ? (
              <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={startImmediately}
                  onChange={(e) => setStartImmediately(e.target.checked)}
                  className="rounded accent-sky-500"
                />
                Start download immediately
              </label>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)]">
                {videoMeta
                  ? "Streams live progress under Videos"
                  : "Streams peers & progress under Torrents"}
              </span>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCancel}
                className="glass-pill rounded-xl px-3.5 py-2 text-[12.5px] font-medium text-[var(--text-secondary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="glass-btn-primary rounded-xl px-4 py-2 text-[12.5px] font-semibold disabled:opacity-60"
              >
                {submitting
                  ? "Starting…"
                  : videoMeta
                    ? "Download Video"
                    : detectedTorrent || torrentMeta
                      ? "Start Torrent"
                      : intercepted
                        ? "Download"
                        : "Add Download"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
