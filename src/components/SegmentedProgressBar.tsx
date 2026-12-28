import { useState } from "react";
import type { DownloadSegment, DownloadStatus } from "../types";
import { formatBytes, formatSpeed } from "../utils/format";

interface SegmentedProgressBarProps {
  segments: DownloadSegment[];
  status: DownloadStatus;
  compact?: boolean;
}

export function SegmentedProgressBar({
  segments,
  status,
  compact = false,
}: SegmentedProgressBarProps) {
  const [hovered, setHovered] = useState<DownloadSegment | null>(null);

  const safeSegments =
    segments.length > 0
      ? segments
      : [
          {
            index: 0,
            start: 0,
            end: 100,
            downloaded: status === "completed" ? 100 : 0,
            speed_bps: 0,
            status: status === "downloading" ? "active" : status === "completed" ? "completed" : "paused",
          } as DownloadSegment,
        ];

  return (
    <div className="relative w-full">
      <div
        className={`progress-track flex w-full items-center gap-[3px] rounded-none bg-[var(--track-bg)] p-[2px] ring-1 ring-inset ring-black/5 dark:ring-white/10 ${
          compact ? "h-4" : "h-[18px]"
        }`}
      >
        {safeSegments.map((seg) => {
          const segLen = Math.max(1, seg.end - seg.start);
          const pct = Math.min(100, Math.max(0, (seg.downloaded / segLen) * 100));
          const isComplete = pct >= 99.9 || seg.status === "completed";
          const isActive = seg.status === "active" && !isComplete && status === "downloading";
          const isPaused = status === "paused" || seg.status === "paused";

          const fillClass = isComplete
            ? "progress-fill-complete bg-gradient-to-r from-emerald-400 to-teal-400 shadow-[0_0_8px_rgba(52,211,153,0.35)]"
            : isActive
              ? "progress-fill-active bg-gradient-to-r from-sky-400 via-blue-500 to-indigo-400 shadow-[0_0_8px_rgba(56,189,248,0.45)]"
              : isPaused
                ? "progress-fill-paused bg-gradient-to-r from-amber-400/90 to-orange-400/80"
                : "progress-fill-idle bg-slate-400/60 dark:bg-slate-500/60";

          return (
            <div
              key={seg.index}
              onMouseEnter={() => setHovered(seg)}
              onMouseLeave={() => setHovered(null)}
              className="progress-seg-bg relative h-full flex-1 overflow-hidden rounded-none bg-black/5 dark:bg-white/[0.06] cursor-pointer"
            >
              <div
                className={`progress-fill-bar relative h-full rounded-none transition-[width] duration-200 ease-linear ${fillClass}`}
                style={{ width: `${pct}%` }}
              >
                {isActive && pct > 8 && (
                  <span className="pointer-events-none absolute inset-0 animate-shimmer bg-gradient-to-r from-transparent via-white/45 to-transparent" />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Subtle glass tooltip on chunk hover */}
      {hovered && (
        <div className="glass-panel-strong pointer-events-none absolute -top-9 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-1 text-[10.5px] font-medium text-[var(--text-primary)] animate-fade-in">
          <span className="font-semibold text-sky-500 dark:text-sky-300">
            Chunk #{hovered.index + 1}
          </span>
          <span className="tabular-nums text-[var(--text-secondary)]">
            {formatBytes(hovered.downloaded)} /{" "}
            {formatBytes(Math.max(0, hovered.end - hovered.start))}
          </span>
          {hovered.speed_bps > 0 && status === "downloading" && (
            <span className="tabular-nums text-emerald-600 dark:text-emerald-300">
              {formatSpeed(hovered.speed_bps)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
