import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckSquare,
  FolderOpen,
  Loader2,
  Magnet,
  Square,
  X,
} from "lucide-react";
import { api } from "../services/api";
import type {
  CreateTorrentInput,
  DownloadQueue,
  TorrentInspectResult,
} from "../types";
import { formatBytes, inferFilenameFromUrl } from "../utils/format";

interface TorrentWizardModalProps {
  isOpen: boolean;
  initialSource?: string;
  defaultSavePath: string;
  disableSeedingDefault: boolean;
  queues: DownloadQueue[];
  onClose: () => void;
  onStartTorrent: (input: CreateTorrentInput) => Promise<void>;
}

type WizardStep = "source" | "fetching" | "select";

export function TorrentWizardModal({
  isOpen,
  initialSource = "",
  defaultSavePath,
  disableSeedingDefault,
  queues,
  onClose,
  onStartTorrent,
}: TorrentWizardModalProps) {
  const [step, setStep] = useState<WizardStep>("source");
  const [source, setSource] = useState("");
  const [savePath, setSavePath] = useState(defaultSavePath);
  const [queueId, setQueueId] = useState<string>(queues[0]?.id ?? "queue-main");
  const [disableSeeding, setDisableSeeding] = useState(disableSeedingDefault);
  const [metadata, setMetadata] = useState<TorrentInspectResult | null>(null);
  const [name, setName] = useState("");
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const runInspect = async (targetSource: string) => {
    const trimmed = targetSource.trim();
    if (!trimmed) {
      setError("Paste a magnet: link or select a .torrent file.");
      return;
    }

    const reqId = ++requestIdRef.current;
    setError(null);
    setMetadata(null);
    setStep("fetching");

    try {
      const result = await api.inspectTorrent(trimmed);
      if (requestIdRef.current !== reqId) return; // Cancelled
      setMetadata(result);
      setName(result.name || inferFilenameFromUrl(trimmed));
      setSelectedIndices(result.files.map((f) => f.index));
      setStep("select");
    } catch (err) {
      if (requestIdRef.current !== reqId) return; // Cancelled
      setError(err instanceof Error ? err.message : String(err));
      setStep("source");
    }
  };

  useEffect(() => {
    if (!isOpen) {
      requestIdRef.current++;
      return;
    }
    const cleanSource = initialSource.trim();
    setSource(cleanSource);
    setSavePath(defaultSavePath);
    setQueueId(queues[0]?.id ?? "queue-main");
    setDisableSeeding(disableSeedingDefault);
    setMetadata(null);
    setSelectedIndices([]);
    setName("");
    setError(null);
    setStarting(false);

    if (cleanSource && cleanSource !== "magnet:?xt=urn:btih:") {
      runInspect(cleanSource);
    } else {
      setStep("source");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialSource, defaultSavePath, disableSeedingDefault]);

  const handleCancelFetch = () => {
    requestIdRef.current++;
    setError("Metadata fetch cancelled.");
    setStep("source");
  };

  const handlePickTorrentFile = async () => {
    const file = await api.pickTorrentFile();
    if (file) {
      setSource(file);
      await runInspect(file);
    }
  };

  const handlePickFolder = async () => {
    const folder = await api.pickFolder(savePath);
    if (folder) setSavePath(folder);
  };

  const toggleIndex = (idx: number) => {
    setSelectedIndices((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
    );
  };

  const totalSelectedBytes = useMemo(() => {
    if (!metadata) return 0;
    if (metadata.files.length === 0) return metadata.total_size;
    return metadata.files
      .filter((f) => selectedIndices.includes(f.index))
      .reduce((acc, f) => acc + f.size, 0);
  }, [metadata, selectedIndices]);

  const handleStart = async () => {
    if (!metadata) return;
    if (metadata.files.length > 0 && selectedIndices.length === 0) {
      setError("Select at least one file to download.");
      return;
    }

    setStarting(true);
    setError(null);
    try {
      await onStartTorrent({
        source: metadata.source,
        name: name.trim() || metadata.name,
        save_path: savePath.trim() || defaultSavePath,
        queue_id: queueId || null,
        selected_files: selectedIndices,
        seed_on_complete: !disableSeeding,
        total_size: totalSelectedBytes || metadata.total_size,
        info_hash: metadata.info_hash,
        trackers: metadata.trackers,
        files: metadata.files,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false);
    }
  };

  if (!isOpen) return null;

  const isMagnet = source.trim().toLowerCase().startsWith("magnet:");

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-md animate-fade-in"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !starting) {
          requestIdRef.current++;
          onClose();
        }
      }}
    >
      <div className="glass-panel-strong flex max-h-[90vh] w-full max-w-[600px] flex-col overflow-hidden rounded-3xl animate-modal-in">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--glass-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 text-white shadow-md shadow-amber-500/30">
              <Magnet className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                Torrent Setup Wizard
              </h2>
              <p className="text-[11.5px] text-[var(--text-muted)]">
                {step === "source"
                  ? "Step 1 · Choose a .torrent file or paste a magnet link"
                  : step === "fetching"
                    ? "Step 1 · Fetching metadata before downloading starts"
                    : "Step 2 · Pick files to download & choose save options"}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={starting}
            onClick={() => {
              requestIdRef.current++;
              onClose();
            }}
            className="flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="glass-scroll flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-5">
          {step === "source" && (
            <>
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Magnet Link or .torrent File Path
                  </label>
                  <button
                    type="button"
                    onClick={handlePickTorrentFile}
                    className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-amber-600 hover:underline dark:text-amber-300"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Browse .torrent file
                  </button>
                </div>
                <input
                  type="text"
                  autoFocus
                  value={source}
                  onChange={(e) => {
                    setSource(e.target.value);
                    setError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && source.trim()) {
                      runInspect(source);
                    }
                  }}
                  placeholder="magnet:?xt=urn:btih:... or C:\path\to\file.torrent"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-[12.5px] placeholder:text-[var(--text-muted)]"
                />
              </div>

              <div className="rounded-2xl bg-black/[0.035] p-3.5 text-[12px] text-[var(--text-secondary)] ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.035]">
                No files will be downloaded until you inspect the contents and click{" "}
                <strong>Start Download</strong>. Unchecked files are completely skipped.
              </div>
            </>
          )}

          {step === "fetching" && (
            <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500 dark:text-amber-300">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                  {isMagnet
                    ? "Fetching torrent metadata from peers..."
                    : "Reading .torrent file metadata..."}
                </h3>
                <p className="mt-1 max-w-sm text-[11.5px] text-[var(--text-muted)]">
                  Using metadata-only inspection (no files are downloaded yet).
                </p>
              </div>
              <button
                type="button"
                onClick={handleCancelFetch}
                className="glass-pill mt-2 rounded-xl px-4 py-1.5 text-[12px] font-medium text-[var(--text-secondary)]"
              >
                Cancel
              </button>
            </div>
          )}

          {step === "select" && metadata && (
            <>
              {/* Name */}
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                  Torrent Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-[12.5px]"
                />
              </div>

              {/* File Checklist */}
              <div className="rounded-2xl bg-amber-500/[0.08] p-3 ring-1 ring-inset ring-amber-400/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                    Files to Download
                    <span className="ml-2 tabular-nums text-[11.5px] font-medium text-[var(--text-muted)]">
                      {selectedIndices.length}/{metadata.files.length} selected ·{" "}
                      <strong className="text-emerald-600 dark:text-emerald-300">
                        Total Selected Size: {formatBytes(totalSelectedBytes)}
                      </strong>
                    </span>
                  </div>
                  {metadata.files.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedIndices(metadata.files.map((f) => f.index))
                        }
                        className="glass-pill rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedIndices([])}
                        className="glass-pill rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                      >
                        Deselect All
                      </button>
                    </div>
                  )}
                </div>

                {metadata.files.length > 0 ? (
                  <div className="glass-scroll mt-2.5 flex max-h-52 flex-col gap-1 overflow-y-auto pr-1">
                    {metadata.files.map((file) => {
                      const checked = selectedIndices.includes(file.index);
                      return (
                        <button
                          key={file.index}
                          type="button"
                          onClick={() => toggleIndex(file.index)}
                          className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] transition ${
                            checked
                              ? "bg-white/60 ring-1 ring-amber-400/35 dark:bg-white/10"
                              : "bg-black/[0.04] opacity-70 hover:opacity-100 dark:bg-white/[0.03]"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {checked ? (
                              <CheckSquare className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                            ) : (
                              <Square className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                            )}
                            <span
                              className="truncate text-[var(--text-primary)]"
                              title={file.path}
                            >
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
                ) : (
                  <div className="mt-2 text-[11.5px] text-[var(--text-muted)]">
                    Single-file or metadata-pending torrent ({formatBytes(metadata.total_size)}).
                  </div>
                )}

                {metadata.trackers.length > 0 && (
                  <div className="mt-2 text-[10.5px] text-[var(--text-muted)]">
                    {metadata.trackers.length} tracker
                    {metadata.trackers.length === 1 ? "" : "s"} discovered · Hash:{" "}
                    <span className="font-mono">{metadata.info_hash.slice(0, 16)}…</span>
                  </div>
                )}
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
                    className="glass-input flex-1 rounded-xl px-3 py-2 font-mono text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={handlePickFolder}
                    className="glass-pill inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-[12px] font-medium"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-sky-500 dark:text-sky-300" />
                    Browse
                  </button>
                </div>
              </div>

              {/* Disable Seeding Checkbox */}
              <label className="flex cursor-pointer items-center justify-between rounded-2xl bg-black/[0.035] px-3.5 py-2.5 ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.035]">
                <div>
                  <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                    Disable seeding after download completes
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Stops uploading immediately the moment selected files reach 100%
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={disableSeeding}
                  onChange={(e) => setDisableSeeding(e.target.checked)}
                  className="h-4 w-4 rounded accent-amber-500"
                />
              </label>
            </>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--glass-border)] px-5 py-3">
          <button
            type="button"
            disabled={starting}
            onClick={() => {
              requestIdRef.current++;
              if (step === "select") setStep("source");
              else onClose();
            }}
            className="glass-pill rounded-xl px-3.5 py-2 text-[12.5px] font-medium text-[var(--text-secondary)]"
          >
            {step === "select" ? "Back" : "Cancel"}
          </button>

          {step === "source" && (
            <button
              type="button"
              disabled={!source.trim()}
              onClick={() => runInspect(source)}
              className="glass-btn-primary rounded-xl px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50"
            >
              Fetch Files
            </button>
          )}

          {step === "select" && (
            <button
              type="button"
              disabled={starting || (metadata?.files.length ? selectedIndices.length === 0 : false)}
              onClick={handleStart}
              className="glass-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50"
            >
              {starting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{starting ? "Starting…" : "Start Download"}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
