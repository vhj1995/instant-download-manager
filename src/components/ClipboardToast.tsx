import { ClipboardCheck, Download, SlidersHorizontal, X } from "lucide-react";
import type { ClipboardUrlEvent } from "../types";

interface ClipboardToastProps {
  event: ClipboardUrlEvent | null;
  onQuickAdd: (event: ClipboardUrlEvent) => void;
  onCustomize: (event: ClipboardUrlEvent) => void;
  onDismiss: () => void;
}

export function ClipboardToast({
  event,
  onQuickAdd,
  onCustomize,
  onDismiss,
}: ClipboardToastProps) {
  if (!event) return null;

  return (
    <div className="glass-panel-strong fixed bottom-5 right-5 z-40 w-[360px] max-w-[calc(100vw-2rem)] rounded-2xl p-3.5 animate-modal-in">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400/30 to-indigo-500/25 text-sky-600 ring-1 ring-inset ring-sky-400/40 dark:text-sky-300">
          <ClipboardCheck className="h-4.5 w-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                Download link detected
              </div>
              <div
                className="mt-0.5 truncate text-[12px] font-medium text-sky-600 dark:text-sky-300"
                title={event.filename}
              >
                {event.filename}
              </div>
            </div>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss"
              className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p
            className="mt-1 truncate font-mono text-[10.5px] text-[var(--text-muted)]"
            title={event.url}
          >
            {event.url}
          </p>

          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => onQuickAdd(event)}
              className="glass-btn-primary inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-semibold"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download</span>
            </button>
            <button
              type="button"
              onClick={() => onCustomize(event)}
              className="glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-sky-500 dark:text-sky-300" />
              <span>Options</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
