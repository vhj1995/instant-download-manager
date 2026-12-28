import { useState } from "react";
import { HardDrive, ListX, Trash2, X } from "lucide-react";
import type { DownloadItem } from "../types";
import { formatBytes } from "../utils/format";

interface DeleteConfirmModalProps {
  item: DownloadItem | null;
  onCancel: () => void;
  onConfirm: (id: string, deleteFilesFromDisk: boolean) => Promise<void>;
}

export function DeleteConfirmModal({
  item,
  onCancel,
  onConfirm,
}: DeleteConfirmModalProps) {
  const [busy, setBusy] = useState<"list" | "disk" | null>(null);

  if (!item) return null;

  const isActive = item.status === "downloading" || item.status === "seeding";

  const handleAction = async (deleteFiles: boolean) => {
    setBusy(deleteFiles ? "disk" : "list");
    try {
      await onConfirm(item.id, deleteFiles);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-md animate-fade-in"
      onMouseDown={(e) => e.target === e.currentTarget && !busy && onCancel()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-dialog-title"
        className="glass-panel-strong flex w-full max-w-[460px] flex-col overflow-hidden rounded-3xl animate-modal-in"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--glass-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/20 text-rose-600 ring-1 ring-inset ring-rose-400/35 dark:text-rose-300">
              <Trash2 className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2
                id="delete-dialog-title"
                className="text-[15px] font-semibold text-[var(--text-primary)]"
              >
                Delete Download
              </h2>
              <p className="text-[11.5px] text-[var(--text-muted)]">
                Choose how you want to remove this entry
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={onCancel}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex flex-col gap-3.5 p-5">
          <div className="rounded-2xl bg-black/[0.04] px-3.5 py-3 ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.04]">
            <div
              className="truncate text-[13px] font-semibold text-[var(--text-primary)]"
              title={item.filename}
            >
              {item.filename}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
              <span className="capitalize">{item.status}</span>
              {item.total_size > 0 && (
                <>
                  <span>·</span>
                  <span className="tabular-nums">{formatBytes(item.total_size)}</span>
                </>
              )}
              <span>·</span>
              <span className="max-w-[260px] truncate font-mono" title={item.save_path}>
                {item.save_path}
              </span>
            </div>
          </div>

          {isActive && (
            <p className="text-[11.5px] text-amber-700 dark:text-amber-300">
              This download is currently active. It will be safely stopped before removal.
            </p>
          )}

          {/* Two clear choices */}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => handleAction(false)}
              className="glass-pill flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left transition hover:border-sky-400/50 disabled:opacity-60"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-300">
                <ListX className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                  {busy === "list" ? "Removing…" : "Remove entry only"}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Removes from download list and history. Files remain untouched on disk.
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => handleAction(true)}
              className="flex w-full items-center gap-3 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-left transition hover:border-rose-500/60 hover:bg-rose-500/20 disabled:opacity-60"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/20 text-rose-600 dark:text-rose-300">
                <HardDrive className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-semibold text-rose-700 dark:text-rose-200">
                  {busy === "disk" ? "Deleting…" : "Delete entry & file from disk"}
                </div>
                <div className="text-[11px] text-rose-700/80 dark:text-rose-200/75">
                  Removes from list and permanently deletes the file and temporary part chunks.
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-[var(--glass-border)] px-5 py-3">
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={onCancel}
            className="glass-pill rounded-xl px-4 py-2 text-[12.5px] font-medium text-[var(--text-secondary)] disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
