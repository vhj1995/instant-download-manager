import { useState } from "react";
import { Clock, Gauge, Layers, Plus, ToggleLeft, ToggleRight } from "lucide-react";
import type { DownloadItem, DownloadQueue } from "../types";
import { formatSpeed } from "../utils/format";

interface QueuesViewProps {
  queues: DownloadQueue[];
  downloads: DownloadItem[];
  onSaveQueue: (queue: DownloadQueue) => Promise<void>;
}

export function QueuesView({ queues, downloads, onSaveQueue }: QueuesViewProps) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [maxConcurrent, setMaxConcurrent] = useState(2);
  const [speedLimitMb, setSpeedLimitMb] = useState(0);
  const [startTime, setStartTime] = useState("02:00");
  const [endTime, setEndTime] = useState("06:00");
  const [useSchedule, setUseSchedule] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onSaveQueue({
      id: "",
      name: name.trim(),
      max_concurrent: Math.max(1, Math.min(10, maxConcurrent)),
      speed_limit_bps:
        speedLimitMb > 0 ? Math.round(speedLimitMb * 1024 * 1024) : 0,
      start_time: useSchedule ? startTime : null,
      end_time: useSchedule ? endTime : null,
      enabled: true,
      created_at: new Date().toISOString(),
    });
    setName("");
    setCreating(false);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between px-1">
        <div>
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
            Download Queues
          </h2>
          <p className="text-[12px] text-[var(--text-muted)]">
            Active scheduler enforcing concurrency caps and optional start/stop time windows
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="glass-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-semibold"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New Queue</span>
        </button>
      </div>

      {creating && (
        <form
          onSubmit={handleCreate}
          className="glass-panel rounded-2xl p-4 animate-modal-in"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                Queue Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Weekend ISO Batch"
                className="glass-input w-full rounded-xl px-3 py-2 text-[12.5px]"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                Max Concurrent ({maxConcurrent})
              </label>
              <input
                type="range"
                min={1}
                max={8}
                value={maxConcurrent}
                onChange={(e) => setMaxConcurrent(Number(e.target.value))}
                className="glass-range mt-2.5 w-full"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                Speed Cap (MB/s, 0 = none)
              </label>
              <input
                type="number"
                min={0}
                step={0.5}
                value={speedLimitMb}
                onChange={(e) => setSpeedLimitMb(Number(e.target.value))}
                className="glass-input w-full rounded-xl px-3 py-2 text-[12.5px] tabular-nums"
              />
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={useSchedule}
                  onChange={(e) => setUseSchedule(e.target.checked)}
                  className="rounded border-white/30 bg-transparent accent-sky-500"
                />
                Schedule window
              </label>
              {useSchedule && (
                <div className="flex items-center gap-1.5 text-[12px]">
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="glass-input rounded-lg px-2 py-1 text-[12px]"
                  />
                  <span className="text-[var(--text-muted)]">to</span>
                  <input
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="glass-input rounded-lg px-2 py-1 text-[12px]"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="glass-pill rounded-xl px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="glass-btn-primary rounded-xl px-3.5 py-1.5 text-[12px] font-semibold"
              >
                Create Queue
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {queues.map((q) => {
          const assigned = downloads.filter((d) => d.queue_id === q.id);
          const active = assigned.filter((d) => d.status === "downloading").length;
          return (
            <div key={q.id} className="glass-card rounded-2xl p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                      {q.name}
                    </h3>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                        q.enabled
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-slate-500/15 text-[var(--text-muted)]"
                      }`}
                    >
                      {q.enabled ? "Enabled" : "Paused"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11.5px] tabular-nums text-[var(--text-muted)]">
                    {assigned.length} item{assigned.length === 1 ? "" : "s"} · {active} active
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onSaveQueue({ ...q, enabled: !q.enabled })}
                  className="text-sky-500 transition hover:scale-105 dark:text-sky-300"
                  title={q.enabled ? "Disable queue" : "Enable queue"}
                >
                  {q.enabled ? (
                    <ToggleRight className="h-7 w-7" />
                  ) : (
                    <ToggleLeft className="h-7 w-7 text-[var(--text-muted)]" />
                  )}
                </button>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-black/[0.035] p-2.5 dark:bg-white/[0.04]">
                  <div className="flex items-center gap-1 text-[10.5px] text-[var(--text-muted)]">
                    <Layers className="h-3 w-3" />
                    <span>Parallel</span>
                  </div>
                  <div className="mt-0.5 tabular-nums text-[13px] font-semibold text-[var(--text-primary)]">
                    {q.max_concurrent} files
                  </div>
                </div>

                <div className="rounded-xl bg-black/[0.035] p-2.5 dark:bg-white/[0.04]">
                  <div className="flex items-center gap-1 text-[10.5px] text-[var(--text-muted)]">
                    <Gauge className="h-3 w-3" />
                    <span>Speed Cap</span>
                  </div>
                  <div className="mt-0.5 truncate tabular-nums text-[13px] font-semibold text-[var(--text-primary)]">
                    {q.speed_limit_bps > 0 ? formatSpeed(q.speed_limit_bps) : "None"}
                  </div>
                </div>

                <div className="rounded-xl bg-black/[0.035] p-2.5 dark:bg-white/[0.04]">
                  <div className="flex items-center gap-1 text-[10.5px] text-[var(--text-muted)]">
                    <Clock className="h-3 w-3" />
                    <span>Window</span>
                  </div>
                  <div className="mt-0.5 truncate tabular-nums text-[12px] font-semibold text-[var(--text-primary)]">
                    {q.start_time && q.end_time
                      ? `${q.start_time}–${q.end_time}`
                      : "Anytime"}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
