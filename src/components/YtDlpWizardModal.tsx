import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Film,
  FolderOpen,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { api } from "../services/api";
import type { VideoToolsStatus, YtDlpDownloadProgress } from "../types";
import { formatBytes } from "../utils/format";

interface YtDlpWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onVerified?: (status: VideoToolsStatus) => void;
}

export function YtDlpWizardModal({
  isOpen,
  onClose,
  onVerified,
}: YtDlpWizardModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [detecting, setDetecting] = useState(false);
  const [status, setStatus] = useState<VideoToolsStatus | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<YtDlpDownloadProgress | null>(null);
  const [manualPath, setManualPath] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verifiedVersion, setVerifiedVersion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runDetection = async () => {
    setDetecting(true);
    setError(null);
    try {
      const detected = await api.detectVideoTools();
      setStatus(detected);
      if (detected.ytdlp_path) {
        setManualPath(detected.ytdlp_path);
        setVerifiedVersion(detected.ytdlp_version);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDetecting(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setStep(1);
    setProgress(null);
    setError(null);
    setVerifiedVersion(null);
    runDetection();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    let unlisten: (() => void) | null = null;
    api
      .onYtDlpDownloadProgress((evt) => {
        setProgress(evt);
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleAutoDownload = async () => {
    setDownloading(true);
    setError(null);
    setProgress({
      stage: "starting",
      downloaded_bytes: 0,
      total_bytes: 0,
      percent: 0,
      message: "Starting download from GitHub Releases…",
    });
    try {
      const updated = await api.downloadYtDlp();
      setStatus(updated);
      setManualPath(updated.ytdlp_path ?? "");
      setVerifiedVersion(updated.ytdlp_version);
      setStep(3);
      onVerified?.(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloading(false);
    }
  };

  const handleBrowseManual = async () => {
    const picked = await api.pickExecutableFile();
    if (picked) {
      setManualPath(picked);
      setError(null);
    }
  };

  const handleVerifyAndSave = async () => {
    const trimmed = manualPath.trim();
    if (!trimmed) {
      setError("Please select or enter a path to yt-dlp.exe.");
      return;
    }
    setVerifying(true);
    setError(null);
    try {
      const version = await api.verifyYtDlp(trimmed);
      const updated = await api.saveYtDlpPath(trimmed);
      setStatus(updated);
      setVerifiedVersion(version);
      setStep(3);
      onVerified?.(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-md animate-fade-in"
      onMouseDown={(e) => e.target === e.currentTarget && !downloading && onClose()}
    >
      <div className="glass-panel-strong flex w-full max-w-[540px] flex-col overflow-hidden rounded-3xl animate-modal-in">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--glass-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white shadow-md shadow-violet-500/30">
              <Film className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                Video Engine (`yt-dlp`) Setup Wizard
              </h2>
              <p className="text-[11.5px] text-[var(--text-muted)]">
                Step {step} of 3 · Download videos & audio streams seamlessly
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={downloading}
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="flex items-center gap-2 border-b border-[var(--glass-border)] px-5 py-2.5 text-[11px] font-semibold">
          {(
            [
              { n: 1, label: "1. Detect" },
              { n: 2, label: "2. Install / Select" },
              { n: 3, label: "3. Verify & Finish" },
            ] as const
          ).map((s) => (
            <button
              key={s.n}
              type="button"
              disabled={downloading}
              onClick={() => setStep(s.n)}
              className={`rounded-full px-3 py-1 transition ${
                step === s.n
                  ? "bg-violet-500/20 text-violet-700 ring-1 ring-violet-400/40 dark:text-violet-200"
                  : step > s.n
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "text-[var(--text-muted)]"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex flex-col gap-4 p-5">
          {step === 1 && (
            <>
              <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                We scan your saved settings, app folder, local binary directory, and system{" "}
                <code className="rounded bg-black/10 px-1 font-mono text-[11px] dark:bg-white/10">
                  PATH
                </code>{" "}
                for <strong>yt-dlp.exe</strong> and optional <strong>ffmpeg.exe</strong>.
              </p>

              <div className="flex flex-col gap-2.5">
                <div className="glass-card flex items-center justify-between rounded-2xl p-3.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                      {detecting ? (
                        <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                      ) : status?.ytdlp_path ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-amber-400" />
                      )}
                      <span>yt-dlp</span>
                      {status?.ytdlp_version && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                          v{status.ytdlp_version}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-[var(--text-muted)]">
                      {detecting
                        ? "Scanning…"
                        : status?.ytdlp_path ?? "Not found on this system"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={runDetection}
                    disabled={detecting}
                    className="glass-pill flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)]"
                    title="Re-scan"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${detecting ? "animate-spin" : ""}`} />
                  </button>
                </div>

                <div className="glass-card flex items-center justify-between rounded-2xl p-3.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                      {status?.ffmpeg_path ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <span className="h-2.5 w-2.5 rounded-full bg-slate-400/70" />
                      )}
                      <span>ffmpeg</span>
                      <span className="rounded-full bg-black/5 px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)] dark:bg-white/10">
                        Optional
                      </span>
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-[var(--text-muted)]">
                      {status?.ffmpeg_path
                        ? status.ffmpeg_path
                        : "Not detected (only needed to merge separate 1080p+/4K streams)"}
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {step === 2 && (
            <div className="flex flex-col gap-4">
              {/* Option A: One-Click Auto-Download */}
              <div className="rounded-2xl bg-violet-500/10 p-4 ring-1 ring-inset ring-violet-400/30">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                      One-Click Auto-Download (Recommended)
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      Fetches the official latest <code className="font-mono">yt-dlp.exe</code> from GitHub Releases directly into:
                    </p>
                    <p className="mt-1 truncate font-mono text-[10.5px] text-[var(--text-secondary)]">
                      {status?.managed_bin_dir ?? "AppData\\bin"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAutoDownload}
                    disabled={downloading}
                    className="glass-btn-primary inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12px] font-semibold disabled:opacity-60"
                  >
                    {downloading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>{downloading ? "Downloading…" : "Download"}</span>
                  </button>
                </div>

                {progress && (
                  <div className="mt-3">
                    <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                      <span>{progress.message}</span>
                      <span className="tabular-nums font-semibold">
                        {progress.total_bytes > 0
                          ? `${formatBytes(progress.downloaded_bytes)} / ${formatBytes(progress.total_bytes)} (${progress.percent.toFixed(0)}%)`
                          : progress.downloaded_bytes > 0
                            ? formatBytes(progress.downloaded_bytes)
                            : ""}
                      </span>
                    </div>
                    <div className="progress-track h-[18px] w-full overflow-hidden rounded-none bg-[var(--track-bg)] p-[2px] ring-1 ring-inset ring-black/5 dark:ring-white/10">
                      <div
                        className="progress-fill-active h-full rounded-none bg-gradient-to-r from-violet-400 to-fuchsia-500 transition-all duration-150"
                        style={{
                          width: `${Math.max(4, Math.min(100, progress.percent || (progress.stage === "verifying" ? 100 : 10)))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Option B: Browse Manually */}
              <div className="rounded-2xl bg-black/[0.035] p-4 ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.035]">
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                  Or Select an Existing Binary
                </div>
                <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                  Browse to an existing <code className="font-mono">yt-dlp.exe</code> on your computer.
                </p>
                <div className="mt-2.5 flex gap-2">
                  <input
                    type="text"
                    value={manualPath}
                    onChange={(e) => setManualPath(e.target.value)}
                    placeholder="C:\Tools\yt-dlp.exe"
                    className="glass-input flex-1 rounded-xl px-3 py-2 font-mono text-[11.5px]"
                  />
                  <button
                    type="button"
                    onClick={handleBrowseManual}
                    className="glass-pill inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-[12px] font-medium"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-sky-500 dark:text-sky-300" />
                    Browse
                  </button>
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="flex flex-col items-center gap-3 py-3 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-500 dark:text-emerald-300">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  yt-dlp is Ready!
                </h3>
                <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                  Verified with <code className="font-mono">yt-dlp --version</code> and saved to Settings.
                </p>
              </div>
              <div className="glass-card w-full rounded-2xl p-3 text-left text-[11.5px]">
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--text-muted)]">Version</span>
                  <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-300">
                    {verifiedVersion || status?.ytdlp_version || "Verified"}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-col gap-0.5">
                  <span className="text-[var(--text-muted)]">Path</span>
                  <span className="break-all font-mono text-[11px] text-[var(--text-primary)]">
                    {status?.ytdlp_path || manualPath}
                  </span>
                </div>
              </div>
            </div>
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
            disabled={downloading}
            onClick={() => (step === 1 ? onClose() : setStep((s) => (s === 3 ? 2 : 1)))}
            className="glass-pill rounded-xl px-3.5 py-2 text-[12.5px] font-medium text-[var(--text-secondary)] disabled:opacity-50"
          >
            {step === 1 ? "Close" : "Back"}
          </button>

          <div className="flex items-center gap-2">
            {step === 1 && status?.ytdlp_path && (
              <button
                type="button"
                onClick={() => setStep(3)}
                className="glass-pill rounded-xl px-3.5 py-2 text-[12.5px] font-semibold text-emerald-600 dark:text-emerald-300"
              >
                Use Detected
              </button>
            )}
            {step === 1 && (
              <button
                type="button"
                onClick={() => setStep(2)}
                className="glass-btn-primary rounded-xl px-4 py-2 text-[12.5px] font-semibold"
              >
                Next
              </button>
            )}
            {step === 2 && (
              <button
                type="button"
                onClick={handleVerifyAndSave}
                disabled={verifying || downloading || !manualPath.trim()}
                className="glass-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50"
              >
                {verifying && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Verify & Save
              </button>
            )}
            {step === 3 && (
              <button
                type="button"
                onClick={onClose}
                className="glass-btn-primary rounded-xl px-4 py-2 text-[12.5px] font-semibold"
              >
                Done
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
