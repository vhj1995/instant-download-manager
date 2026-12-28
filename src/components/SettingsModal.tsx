import { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  Database,
  DownloadCloud,
  ExternalLink,
  FolderOpen,
  Gauge,
  Globe,
  Loader2,
  Moon,
  Palette,
  RefreshCw,
  SlidersHorizontal,
  Sun,
  X,
} from "lucide-react";
import {
  normalizeUiTheme,
  type AppInfo,
  type AppSettingsMap,
  type AppTheme,
  type BridgeConfig,
  type GithubUpdateInfo,
  type VibrancyMode,
} from "../types";
import { api } from "../services/api";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettingsMap;
  appInfo: AppInfo | null;
  onSaveSettings: (updates: AppSettingsMap) => Promise<void>;
  onOpenYtDlpWizard: () => void;
}

type TabId = "general" | "speed" | "appearance" | "browser" | "updates" | "storage";

const GITHUB_RELEASES_URL =
  "https://github.com/vhj1995/instant-download-manager/releases/latest";

const UI_THEMES: {
  id: AppTheme;
  name: string;
  desc: string;
  swatch: string;
  accent: string;
  opaque: boolean;
}[] = [
  {
    id: "ios",
    name: "Liquid Glass",
    desc: "Frosted glass (Default)",
    swatch: "linear-gradient(135deg, #38bdf8, #a855f7)",
    accent: "Frost + blur",
    opaque: false,
  },
  {
    id: "win11",
    name: "Modern Fluent",
    desc: "Calm minimal translucent",
    swatch: "linear-gradient(135deg, #0067c0, #60cdff)",
    accent: "Mica backdrop",
    opaque: false,
  },
  {
    id: "crystal-glass",
    name: "Crystal Glass",
    desc: "Glossy classic glass",
    swatch: "linear-gradient(180deg, #b8e4ff 0%, #3ca0e8 48%, #34d399 48%, #059669 100%)",
    accent: "Acrylic sheen",
    opaque: false,
  },
  {
    id: "winxp",
    name: "Luna Blue",
    desc: "Classic blue & beige",
    swatch: "linear-gradient(180deg, #0058ee 0%, #3593ff 48%, #ece9d8 48%, #ece9d8 100%)",
    accent: "Opaque skin",
    opaque: true,
  },
  {
    id: "win98",
    name: "Retro 98",
    desc: "Beveled classic grey",
    swatch: "linear-gradient(180deg, #000080 0%, #1084d0 42%, #c0c0c0 42%, #c0c0c0 100%)",
    accent: "Opaque skin",
    opaque: true,
  },
  {
    id: "winamp",
    name: "Amped Retro",
    desc: "Dark metallic & LCD",
    swatch: "linear-gradient(180deg, #2b2b33 0%, #19191f 58%, #00ff00 58%, #009900 100%)",
    accent: "Neon LCD",
    opaque: true,
  },
];

const TABS: { id: TabId; label: string; icon: typeof SlidersHorizontal }[] = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "speed", label: "Connections & Speed", icon: Gauge },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "browser", label: "Browser & Extras", icon: Globe },
  { id: "updates", label: "Updates", icon: DownloadCloud },
  { id: "storage", label: "Storage & DB", icon: Database },
];

export function SettingsModal({
  isOpen,
  onClose,
  settings,
  appInfo,
  onSaveSettings,
  onOpenYtDlpWizard,
}: SettingsModalProps) {
  const [tab, setTab] = useState<TabId>("general");
  const [draft, setDraft] = useState<AppSettingsMap>(settings);
  const [bridge, setBridge] = useState<BridgeConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [startupError, setStartupError] = useState<string | null>(null);

  // Updates tab state
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<GithubUpdateInfo | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setDraft({ ...settings });
      setStartupError(null);
      api.getBridgeConfig().then(setBridge).catch(() => {});
      api
        .getStartupStatus()
        .then((st) => {
          setDraft((prev) => ({
            ...prev,
            launch_on_startup: String(st.enabled),
            start_minimized_to_tray: String(st.start_minimized),
          }));
        })
        .catch(() => {});
    }
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const setVal = (key: string, value: string) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  const speedLimitMb =
    Math.round((Number(draft.global_speed_limit_bps || 5242880) / (1024 * 1024)) * 10) /
    10;
  const defaultConnections = Math.max(
    1,
    Math.min(16, Number(draft.default_connections || 8))
  );
  const currentTheme = (draft.theme === "light" ? "light" : "dark") as
    | "light"
    | "dark";
  const currentUiTheme: AppTheme = normalizeUiTheme(draft.ui_theme);
  const currentVibrancy = (draft.vibrancy_mode || "mica") as VibrancyMode;
  const isGlassTheme =
    currentUiTheme === "ios" ||
    currentUiTheme === "win11" ||
    currentUiTheme === "crystal-glass";

  const handleBrowse = async () => {
    const picked = await api.pickFolder(draft.default_save_path);
    if (picked) setVal("default_save_path", picked);
  };

  const handleCheckForUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateError(null);
    setUpdateDismissed(false);
    try {
      const info = await api.checkGithubUpdate();
      setUpdateInfo(info);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleOpenReleasePage = async (url?: string) => {
    const target = url || updateInfo?.release_url || GITHUB_RELEASES_URL;
    try {
      await api.openExternalUrl(target);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setStartupError(null);
    try {
      const startupEnabled = draft.launch_on_startup === "true";
      const startMin = draft.start_minimized_to_tray === "true";
      await api
        .setStartupEnabled(startupEnabled, startMin)
        .catch((err) => {
          setStartupError(err instanceof Error ? err.message : String(err));
        });
      await onSaveSettings(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-md animate-fade-in"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="glass-panel-strong flex h-[520px] w-full max-w-[680px] flex-col overflow-hidden rounded-3xl animate-modal-in">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--glass-border)] px-5 py-3.5">
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              Settings
            </h2>
            <p className="text-[11.5px] text-[var(--text-muted)]">
              Instant Download Manager Free · v{appInfo?.version ?? "0.8.1"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--glass-bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1">
          {/* Left Tab Rail */}
          <nav className="flex w-[192px] shrink-0 flex-col gap-1 border-r border-[var(--glass-border)] p-3">
            {TABS.map(({ id, label, icon: Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`flex items-center gap-2 rounded-xl px-3 py-2 text-left text-[12.5px] font-medium transition ${
                    active
                      ? "sidebar-active text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--glass-bg-hover)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 text-sky-500 dark:text-sky-300" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Tab Content */}
          <div className="glass-scroll flex-1 overflow-y-auto p-5">
            {tab === "general" && (
              <div className="flex flex-col gap-4">
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]">
                    Default Download Folder
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={draft.default_save_path ?? ""}
                      onChange={(e) => setVal("default_save_path", e.target.value)}
                      className="glass-input flex-1 rounded-xl px-3 py-2 font-mono text-[12px]"
                    />
                    <button
                      type="button"
                      onClick={handleBrowse}
                      className="glass-pill inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-[12px] font-medium text-[var(--text-primary)]"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-sky-500 dark:text-sky-300" />
                      Browse
                    </button>
                  </div>
                </div>

                <ToggleRow
                  label="Auto-start newly added downloads"
                  description="Start downloading right away instead of waiting in queue."
                  checked={draft.auto_start_downloads !== "false"}
                  onChange={(v) => setVal("auto_start_downloads", String(v))}
                />
                <ToggleRow
                  label="Show expandable segment details"
                  description="Allow inspecting individual byte ranges and chunk speeds."
                  checked={draft.show_segment_details !== "false"}
                  onChange={(v) => setVal("show_segment_details", String(v))}
                />
                <ToggleRow
                  label="Clipboard URL monitor"
                  description="Detect copied direct download links and offer a glass toast prompt."
                  checked={draft.clipboard_monitor_enabled !== "false"}
                  onChange={(v) => setVal("clipboard_monitor_enabled", String(v))}
                />
                <div className="flex items-center justify-between gap-4 rounded-xl bg-black/[0.03] px-3 py-2.5 ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.03]">
                  <div>
                    <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                      Minimize to system tray on close
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Always active — closing any window minimizes it to the tray. Use system tray → Quit to exit the app.
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                    Always On
                  </span>
                </div>
                <ToggleRow
                  label="Disable seeding after download completes"
                  description="Default for new torrents — stops uploading as soon as they reach 100%."
                  checked={draft.disable_seeding_after_complete !== "false"}
                  onChange={(v) => setVal("disable_seeding_after_complete", String(v))}
                />

                <div className="border-t border-[var(--glass-border)] pt-3.5 flex flex-col gap-3">
                  <ToggleRow
                    label="Launch on Windows Startup"
                    description="Register Instant Download Manager Free in your Windows Run key."
                    checked={draft.launch_on_startup === "true"}
                    onChange={(v) => setVal("launch_on_startup", String(v))}
                  />
                  <ToggleRow
                    label="Start minimized to tray"
                    description="Launch silently to the tray/taskbar when Windows starts."
                    checked={draft.start_minimized_to_tray === "true"}
                    onChange={(v) => setVal("start_minimized_to_tray", String(v))}
                  />
                  {startupError && (
                    <div className="text-[11px] text-rose-500 dark:text-rose-300">
                      {startupError}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === "speed" && (
              <div className="flex flex-col gap-5">
                <div className="rounded-2xl bg-black/[0.035] p-4 ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.035]">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                        Default Connections per File
                      </div>
                      <p className="text-[11.5px] text-[var(--text-muted)]">
                        Splits supported HTTP downloads across 1–16 parallel Range streams.
                      </p>
                    </div>
                    <span className="tabular-nums rounded-xl bg-sky-500/20 px-2.5 py-1 text-[13px] font-semibold text-sky-700 dark:text-sky-200">
                      {defaultConnections}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={16}
                    value={defaultConnections}
                    onChange={(e) => setVal("default_connections", e.target.value)}
                    className="glass-range mt-3 w-full"
                  />
                  <div className="mt-1 flex justify-between text-[10.5px] tabular-nums text-[var(--text-muted)]">
                    <span>1 (single)</span>
                    <span>4</span>
                    <span>8 (recommended)</span>
                    <span>16 (max)</span>
                  </div>
                </div>

                <div className="rounded-2xl bg-black/[0.035] p-4 ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.035]">
                  <ToggleRow
                    label="Enable Global Speed Limit"
                    description="Cap combined bandwidth across all active HTTP downloads."
                    checked={draft.global_speed_limit_enabled === "true"}
                    onChange={(v) =>
                      setVal("global_speed_limit_enabled", String(v))
                    }
                  />
                  <div className="mt-3 flex items-center gap-3">
                    <input
                      type="number"
                      min={0.5}
                      max={1000}
                      step={0.5}
                      value={speedLimitMb}
                      onChange={(e) => {
                        const mb = Math.max(0.5, Number(e.target.value) || 0.5);
                        setVal(
                          "global_speed_limit_bps",
                          String(Math.round(mb * 1024 * 1024))
                        );
                      }}
                      className="glass-input w-28 rounded-xl px-3 py-2 text-[13px] font-semibold tabular-nums"
                    />
                    <span className="text-[12.5px] text-[var(--text-secondary)]">
                      MB/s maximum combined speed
                    </span>
                  </div>
                </div>
              </div>
            )}

            {tab === "appearance" && (
              <div className="flex flex-col gap-5">
                <div>
                  <label className="mb-2 block text-[12.5px] font-semibold text-[var(--text-primary)]">
                    App Theme (applies to main & pop-out windows)
                  </label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {UI_THEMES.map((t) => {
                      const active = currentUiTheme === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setVal("ui_theme", t.id)}
                          className={`flex items-center gap-3 rounded-2xl border p-2.5 text-left transition ${
                            active
                              ? "sidebar-active text-[var(--text-primary)]"
                              : "glass-pill text-[var(--text-secondary)]"
                          }`}
                        >
                          <div
                            className="h-9 w-11 shrink-0 rounded-lg border border-black/15 shadow-inner dark:border-white/20"
                            style={{ background: t.swatch }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[12.5px] font-semibold">
                                {t.name}
                              </span>
                              {active && (
                                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                              )}
                            </div>
                            <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                              {t.desc} · {t.accent}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {isGlassTheme ? (
                  <>
                    <div>
                      <label className="mb-2 block text-[12.5px] font-semibold text-[var(--text-primary)]">
                        Color Mode
                      </label>
                      <div className="grid grid-cols-2 gap-2.5">
                        {(["light", "dark"] as const).map((m) => {
                          const active = currentTheme === m;
                          return (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setVal("theme", m)}
                              className={`flex items-center gap-2.5 rounded-2xl border p-3 text-left transition ${
                                active
                                  ? "sidebar-active text-[var(--text-primary)]"
                                  : "glass-pill text-[var(--text-secondary)]"
                              }`}
                            >
                              {m === "dark" ? (
                                <Moon className="h-4 w-4 text-purple-400" />
                              ) : (
                                <Sun className="h-4 w-4 text-amber-500" />
                              )}
                              <div>
                                <div className="text-[12.5px] font-semibold capitalize">
                                  {m} Mode
                                </div>
                                <div className="text-[11px] text-[var(--text-muted)]">
                                  {m === "dark"
                                    ? "Deep translucent slate"
                                    : "Airy frosted alabaster"}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="mb-2 block text-[12.5px] font-semibold text-[var(--text-primary)]">
                        Desktop Vibrancy Backdrop
                      </label>
                      {currentUiTheme === "crystal-glass" ? (
                        <div className="rounded-2xl bg-sky-500/10 p-3 text-[11.5px] text-[var(--text-secondary)] ring-1 ring-inset ring-sky-400/35">
                          <strong>Crystal Glass</strong> automatically enables native Acrylic/Blur vibrancy for glossy translucency.
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-2">
                          {(
                            [
                              { id: "mica", title: "Mica", desc: "Subtle tint" },
                              { id: "acrylic", title: "Acrylic", desc: "Deep blur" },
                              { id: "none", title: "Solid Glass", desc: "No DWM blur" },
                            ] as const
                          ).map((opt) => {
                            const active = currentVibrancy === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setVal("vibrancy_mode", opt.id)}
                                className={`rounded-2xl border p-3 text-left transition ${
                                  active
                                    ? "sidebar-active text-[var(--text-primary)]"
                                    : "glass-pill text-[var(--text-secondary)]"
                                }`}
                              >
                                <div className="text-[12.5px] font-semibold">
                                  {opt.title}
                                </div>
                                <div className="text-[10.5px] text-[var(--text-muted)]">
                                  {opt.desc}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="rounded-2xl bg-black/[0.04] p-3.5 text-[11.5px] text-[var(--text-secondary)] ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.04]">
                    Native Windows Mica/Acrylic vibrancy is automatically disabled for{" "}
                    <strong>
                      {UI_THEMES.find((t) => t.id === currentUiTheme)?.name}
                    </strong>{" "}
                    so the classic opaque window frame and surfaces render authentically.
                  </div>
                )}
              </div>
            )}

            {tab === "browser" && (
              <div className="flex flex-col gap-4">
                <div className="rounded-2xl bg-black/[0.035] p-4 ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.035]">
                  <ToggleRow
                    label="Enable Chrome/Edge Extension Bridge"
                    description={`Zero-config local bridge listening on 127.0.0.1:${bridge?.port ?? 17835} (auto-fallback 17835–17838).`}
                    checked={draft.bridge_enabled !== "false"}
                    onChange={(v) => setVal("bridge_enabled", String(v))}
                  />

                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-[11.5px] text-emerald-700 ring-1 ring-inset ring-emerald-400/30 dark:text-emerald-200">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
                    <span>
                      Auto-detection active — no manual port or token setup required.
                    </span>
                  </div>
                </div>

                <div className="rounded-2xl bg-black/[0.035] p-4 ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.035]">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                        Video Downloader (yt-dlp) Status
                      </div>
                      <div className="mt-1.5 flex items-center gap-2 text-[12px]">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            appInfo?.ytdlp_path ? "bg-emerald-400" : "bg-amber-400"
                          }`}
                        />
                        <span className="truncate font-mono text-[11.5px] text-[var(--text-secondary)]">
                          {appInfo?.ytdlp_path
                            ? appInfo.ytdlp_path
                            : "Not detected — use Setup Wizard to download or locate"}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenYtDlpWizard}
                      className="glass-btn-primary shrink-0 rounded-xl px-3 py-1.5 text-[11.5px] font-semibold"
                    >
                      Setup Wizard
                    </button>
                  </div>
                </div>

                <p className="px-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                  Load the <code className="rounded bg-black/10 px-1 py-0.5 font-mono text-[11px] dark:bg-white/10">browser-extension</code> folder as an unpacked extension in Chrome or Edge. It connects automatically, intercepts downloads into the Add New dialog, and adds one-click download buttons on YouTube and Instagram.
                </p>
              </div>
            )}

            {tab === "updates" && (
              <div className="flex flex-col gap-4">
                <div className="rounded-2xl bg-black/[0.035] p-4 ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.035]">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                        Instant Download Manager Free
                      </div>
                      <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                        Installed version:{" "}
                        <span className="font-mono font-semibold text-[var(--text-primary)]">
                          v{appInfo?.version ?? "0.8.1"}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCheckForUpdates}
                        disabled={checkingUpdate}
                        className="glass-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12px] font-semibold disabled:opacity-60"
                      >
                        {checkingUpdate ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        <span>{checkingUpdate ? "Checking…" : "Check on GitHub"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenReleasePage()}
                        className="glass-pill inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12px] font-medium text-[var(--text-primary)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5 text-sky-500 dark:text-sky-300" />
                        <span>Open Download Page</span>
                      </button>
                    </div>
                  </div>
                </div>

                {updateError && (
                  <div className="rounded-2xl border border-amber-400/40 bg-amber-500/15 px-4 py-3 text-[12px] text-amber-800 dark:text-amber-200">
                    {updateError}
                  </div>
                )}

                {updateInfo && !updateInfo.update_available && !updateError && (
                  <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-3 text-[12.5px] font-medium text-emerald-700 dark:text-emerald-200 animate-fade-in">
                    <CheckCircle2 className="h-4.5 w-4.5 shrink-0" />
                    <span>You're up to date (v{updateInfo.current_version})</span>
                  </div>
                )}

                {updateInfo && updateInfo.update_available && !updateDismissed && (
                  <div className="rounded-2xl border border-purple-400/45 bg-purple-500/10 p-4 animate-fade-in">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-purple-500/25 px-2.5 py-0.5 text-[11px] font-semibold text-purple-700 dark:text-purple-200">
                          New Release
                        </span>
                        <span className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                          {updateInfo.release_name || updateInfo.latest_tag}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        v{updateInfo.current_version} → {updateInfo.latest_tag}
                      </span>
                    </div>

                    {updateInfo.release_notes && (
                      <pre className="glass-scroll mt-3 max-h-36 overflow-y-auto whitespace-pre-wrap rounded-xl bg-black/[0.05] p-3 font-sans text-[11.5px] leading-relaxed text-[var(--text-secondary)] dark:bg-white/[0.05]">
                        {updateInfo.release_notes}
                      </pre>
                    )}

                    <div className="mt-3 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setUpdateDismissed(true)}
                        className="glass-pill rounded-xl px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)]"
                      >
                        Dismiss
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenReleasePage(updateInfo.release_url)}
                        className="glass-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[12px] font-semibold"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Open Download Page</span>
                      </button>
                    </div>
                  </div>
                )}

                <p className="px-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                  Checks the latest published release on GitHub and opens the download page in your default browser so you can grab the newest installer or portable build anytime.
                </p>
              </div>
            )}

            {tab === "storage" && (
              <div className="flex flex-col gap-3">
                <div className="rounded-2xl bg-black/[0.035] p-4 ring-1 ring-inset ring-[var(--glass-border)] dark:bg-white/[0.035]">
                  <div className="text-[12px] font-medium text-[var(--text-muted)]">
                    SQLite Database Path
                  </div>
                  <div className="mt-1 break-all font-mono text-[12px] text-[var(--text-primary)]">
                    {appInfo?.db_path ?? "—"}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 font-semibold text-sky-700 dark:text-sky-300">
                      {appInfo?.portable_mode ? "Portable Mode Active" : "AppData Mode"}
                    </span>
                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                      Tables: downloads · queues · settings
                    </span>
                  </div>
                </div>

                <p className="px-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                  To run <strong>Instant Download Manager Free</strong> in portable mode, place an empty{" "}
                  <code className="rounded bg-black/10 px-1 py-0.5 font-mono text-[11px] dark:bg-white/10">
                    portable.flag
                  </code>{" "}
                  file next to the executable. SQLite data will automatically be stored in a local{" "}
                  <code className="rounded bg-black/10 px-1 py-0.5 font-mono text-[11px] dark:bg-white/10">
                    data/
                  </code>{" "}
                  folder beside the app.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-[var(--glass-border)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="glass-pill rounded-xl px-3.5 py-2 text-[12.5px] font-medium text-[var(--text-secondary)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="glass-btn-primary rounded-xl px-4 py-2 text-[12.5px] font-semibold disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save Changes"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
          {label}
        </div>
        <div className="text-[11px] text-[var(--text-muted)]">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
          checked
            ? "bg-gradient-to-r from-sky-400 to-indigo-500 shadow-[0_0_12px_rgba(56,189,248,0.4)]"
            : "bg-slate-400/35 dark:bg-white/15"
        }`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
            checked ? "left-[22px]" : "left-0.5"
          }`}
        />
      </button>
    </div>
  );
}
