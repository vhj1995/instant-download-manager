import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type {
  AppInfo,
  AppSettingsMap,
  BridgeConfig,
  ClipboardUrlEvent,
  CreateDownloadInput,
  CreateTorrentInput,
  DownloadItem,
  DownloadProgressEvent,
  DownloadQueue,
  GithubUpdateInfo,
  InstagramInterceptedEvent,
  InterceptedDownloadEvent,
  ProbeDownloadInfo,
  StartVideoDownloadInput,
  StartupStatus,
  ThemeChangedEvent,
  TorrentInspectResult,
  TorrentPeerStats,
  TorrentWizardEvent,
  VibrancyMode,
  VideoInterceptedEvent,
  VideoMetadata,
  VideoToolsStatus,
  YtDlpDownloadProgress,
} from "../types";

export const isTauri = (): boolean =>
  typeof window !== "undefined" &&
  ("__TAURI_INTERNALS__" in window || "__TAURI__" in window);

const STORAGE_KEY_DL = "idmf_v3_preview_downloads";
const STORAGE_KEY_Q = "idmf_v3_preview_queues";
const STORAGE_KEY_S = "idmf_v3_preview_settings";

function loadLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveLocal<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

const DEFAULT_SETTINGS: AppSettingsMap = {
  theme: "dark",
  ui_theme: "ios",
  vibrancy_mode: "mica",
  default_save_path: "C:\\Downloads",
  default_connections: "8",
  global_speed_limit_enabled: "false",
  global_speed_limit_bps: "5242880",
  clipboard_monitor_enabled: "true",
  minimize_to_tray: "true",
  auto_start_downloads: "true",
  show_segment_details: "true",
  bridge_enabled: "true",
  bridge_port: "17835",
  bridge_token: "idmf_preview_token",
  disable_seeding_after_complete: "true",
  ytdlp_path: "",
  instagram_cookies_path: "",
  launch_on_startup: "false",
  start_minimized_to_tray: "false",
};

const DEFAULT_QUEUES: DownloadQueue[] = [
  {
    id: "queue-main",
    name: "Main Queue",
    max_concurrent: 3,
    speed_limit_bps: 0,
    start_time: null,
    end_time: null,
    enabled: true,
    created_at: new Date().toISOString(),
  },
  {
    id: "queue-night",
    name: "Night Batch",
    max_concurrent: 2,
    speed_limit_bps: 2_621_440,
    start_time: "01:00",
    end_time: "06:30",
    enabled: true,
    created_at: new Date().toISOString(),
  },
];

export const api = {
  async getAppInfo(): Promise<AppInfo> {
    if (isTauri()) return invoke<AppInfo>("get_app_info");
    return {
      name: "Instant Download Manager Free",
      version: "0.8.1",
      db_path: "%APPDATA%\\com.instantdownloadmanager.free\\instant_dm.db",
      portable_mode: false,
      default_downloads_dir: "C:\\Downloads",
      phase: 9,
      vibrancy_supported: false,
      ytdlp_path: null,
      bridge_port: 17835,
    };
  },

  async listDownloads(): Promise<DownloadItem[]> {
    if (isTauri()) return invoke<DownloadItem[]>("list_downloads");
    return loadLocal<DownloadItem[]>(STORAGE_KEY_DL, []);
  },

  async getDownload(id: string): Promise<DownloadItem | null> {
    if (isTauri()) return invoke<DownloadItem | null>("get_download", { id });
    const items = await api.listDownloads();
    return items.find((d) => d.id === id) ?? null;
  },

  async openDownloadFile(id: string): Promise<void> {
    if (isTauri()) return invoke<void>("open_download_file", { id });
  },

  async openDownloadFolder(id: string): Promise<void> {
    if (isTauri()) return invoke<void>("open_download_folder", { id });
  },

  async openDownloadPopup(id: string): Promise<void> {
    if (isTauri()) return invoke<void>("open_download_popup", { id });
  },

  async setPopupAlwaysOnTop(alwaysOnTop: boolean): Promise<void> {
    if (isTauri()) {
      return invoke<void>("set_popup_always_on_top", { alwaysOnTop });
    }
  },

  async createDownload(input: CreateDownloadInput): Promise<DownloadItem> {
    if (isTauri()) return invoke<DownloadItem>("create_download", { input });
    const items = await api.listDownloads();
    const now = new Date().toISOString();
    const created: DownloadItem = {
      id: `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      url: input.url.trim(),
      filename: input.filename.trim(),
      save_path: input.save_path.trim(),
      total_size: input.total_size ?? 0,
      downloaded_size: 0,
      status: input.start_immediately ? "downloading" : "queued",
      category: input.category,
      segments_json: "[]",
      speed_bps: 0,
      speed_limit_bps: input.speed_limit_bps ?? 0,
      queue_id: input.queue_id,
      max_connections: Math.max(1, Math.min(16, input.max_connections)),
      supports_ranges: true,
      error_message: null,
      created_at: now,
      updated_at: now,
    };
    saveLocal(STORAGE_KEY_DL, [created, ...items]);
    return created;
  },

  async startDownload(id: string): Promise<DownloadItem | null> {
    if (isTauri()) return invoke<DownloadItem | null>("start_download", { id });
    const items = await api.listDownloads();
    let updated: DownloadItem | null = null;
    const next = items.map((d) => {
      if (d.id !== id) return d;
      updated = { ...d, status: "downloading", error_message: null };
      return updated;
    });
    saveLocal(STORAGE_KEY_DL, next);
    return updated;
  },

  async pauseDownload(id: string): Promise<DownloadItem | null> {
    if (isTauri()) return invoke<DownloadItem | null>("pause_download", { id });
    const items = await api.listDownloads();
    let updated: DownloadItem | null = null;
    const next = items.map((d) => {
      if (d.id !== id) return d;
      updated = { ...d, status: "paused", speed_bps: 0 };
      return updated;
    });
    saveLocal(STORAGE_KEY_DL, next);
    return updated;
  },

  async updateDownloadSpeedLimit(
    id: string,
    speedLimitBps: number
  ): Promise<void> {
    if (isTauri()) {
      return invoke<void>("update_download_speed_limit", {
        id,
        speedLimitBps,
      });
    }
    const items = await api.listDownloads();
    saveLocal(
      STORAGE_KEY_DL,
      items.map((d) =>
        d.id === id ? { ...d, speed_limit_bps: speedLimitBps } : d
      )
    );
  },

  async setAllStatus(action: "pause" | "resume"): Promise<DownloadItem[]> {
    if (isTauri()) {
      return invoke<DownloadItem[]>("set_all_downloads_status", { action });
    }
    const items = await api.listDownloads();
    const next = items.map((d) =>
      d.status === "completed"
        ? d
        : {
            ...d,
            status: action === "pause" ? ("paused" as const) : ("downloading" as const),
            speed_bps: 0,
          }
    );
    saveLocal(STORAGE_KEY_DL, next);
    return next;
  },

  async deleteDownload(id: string, deletePartFile = true): Promise<void> {
    if (isTauri()) {
      return invoke<void>("delete_download", { id, deletePartFile });
    }
    const items = await api.listDownloads();
    saveLocal(
      STORAGE_KEY_DL,
      items.filter((i) => i.id !== id)
    );
  },

  // Phase 3: Video (yt-dlp)
  async fetchVideoFormats(
    url: string,
    cookiesPath?: string
  ): Promise<VideoMetadata> {
    if (isTauri()) {
      return invoke<VideoMetadata>("fetch_video_formats", {
        url,
        cookiesPath: cookiesPath || null,
      });
    }
    throw new Error("Video format fetching runs inside the desktop app.");
  },

  async startVideoDownload(
    input: StartVideoDownloadInput
  ): Promise<DownloadItem> {
    if (isTauri()) {
      return invoke<DownloadItem>("start_video_download", { input });
    }
    return api.createDownload({
      url: input.url,
      filename: `${input.title}.${input.ext}`,
      save_path: input.save_path,
      category: "videos",
      queue_id: input.queue_id,
      max_connections: 1,
      start_immediately: true,
    });
  },

  // Phase 3: Torrents
  async inspectTorrent(source: string): Promise<TorrentInspectResult> {
    if (isTauri()) {
      return invoke<TorrentInspectResult>("inspect_torrent", { source });
    }
    throw new Error("Torrent inspection runs inside the desktop app.");
  },

  async startTorrentDownload(
    input: CreateTorrentInput
  ): Promise<DownloadItem> {
    if (isTauri()) {
      return invoke<DownloadItem>("start_torrent_download", { input });
    }
    return api.createDownload({
      url: input.source,
      filename: input.name,
      save_path: input.save_path,
      category: "torrents",
      queue_id: input.queue_id,
      max_connections: 1,
      total_size: input.total_size,
      start_immediately: true,
    });
  },

  async getTorrentPeerStats(id: string): Promise<TorrentPeerStats> {
    if (isTauri()) {
      return invoke<TorrentPeerStats>("get_torrent_peer_stats", { id });
    }
    return {
      id,
      info_hash: "",
      peers_live: 0,
      peers_queued: 0,
      peers_seen: 0,
      upload_speed_bps: 0,
      uploaded_bytes: 0,
      download_speed_bps: 0,
      seed_on_complete: false,
      trackers: [],
      state: "paused",
    };
  },

  async setTorrentSeeding(id: string, seed: boolean): Promise<void> {
    if (isTauri()) {
      return invoke<void>("set_torrent_seeding", { id, seed });
    }
  },

  // Phase 3: Browser Bridge
  async getBridgeConfig(): Promise<BridgeConfig> {
    if (isTauri()) return invoke<BridgeConfig>("get_bridge_config");
    const s = await api.getSettings();
    return {
      enabled: s.bridge_enabled !== "false",
      port: Number(s.bridge_port || 17835),
      token: s.bridge_token || "idmf_preview_token",
      bind_address: `127.0.0.1:${s.bridge_port || 17835}`,
    };
  },

  async queueFallbackUrl(url: string): Promise<void> {
    if (isTauri()) return invoke<void>("queue_fallback_url", { url });
  },

  async probeDownloadInfo(
    url: string,
    customHeaders?: Record<string, string> | null
  ): Promise<ProbeDownloadInfo> {
    if (isTauri()) {
      return invoke<ProbeDownloadInfo>("probe_download_info", {
        url,
        customHeaders: customHeaders ?? null,
      });
    }
    throw new Error("URL probing runs inside the desktop app.");
  },

  async checkGithubUpdate(): Promise<GithubUpdateInfo> {
    if (isTauri()) return invoke<GithubUpdateInfo>("check_github_update");
    return {
      current_version: "0.8.1",
      latest_version: "0.8.1",
      latest_tag: "v0.8.1",
      update_available: false,
      release_url: "https://github.com/vhj1995/instant-download-manager/releases/latest",
      release_name: null,
      release_notes: null,
      published_at: null,
    };
  },

  async openExternalUrl(url: string): Promise<void> {
    if (isTauri()) return invoke<void>("open_external_url", { url });
    window.open(url, "_blank", "noopener,noreferrer");
  },

  async regenerateBridgeToken(): Promise<BridgeConfig> {
    if (isTauri()) return invoke<BridgeConfig>("regenerate_bridge_token");
    const next = `idmf_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    await api.updateSettings({ bridge_token: next });
    return api.getBridgeConfig();
  },

  async listQueues(): Promise<DownloadQueue[]> {
    if (isTauri()) return invoke<DownloadQueue[]>("list_queues");
    const q = loadLocal<DownloadQueue[]>(STORAGE_KEY_Q, []);
    if (q.length === 0) {
      saveLocal(STORAGE_KEY_Q, DEFAULT_QUEUES);
      return DEFAULT_QUEUES;
    }
    return q;
  },

  async upsertQueue(queue: DownloadQueue): Promise<DownloadQueue> {
    if (isTauri()) return invoke<DownloadQueue>("upsert_queue", { queue });
    const list = await api.listQueues();
    const saved: DownloadQueue = {
      ...queue,
      id: queue.id || `queue-${Date.now()}`,
      created_at: queue.created_at || new Date().toISOString(),
    };
    const exists = list.some((q) => q.id === saved.id);
    saveLocal(
      STORAGE_KEY_Q,
      exists ? list.map((q) => (q.id === saved.id ? saved : q)) : [...list, saved]
    );
    return saved;
  },

  async deleteQueue(id: string): Promise<void> {
    if (isTauri()) return invoke<void>("delete_queue", { id });
    if (id === "queue-main") return;
    const list = await api.listQueues();
    saveLocal(
      STORAGE_KEY_Q,
      list.filter((q) => q.id !== id)
    );
  },

  async getSettings(): Promise<AppSettingsMap> {
    if (isTauri()) return invoke<AppSettingsMap>("get_settings");
    return { ...DEFAULT_SETTINGS, ...loadLocal<AppSettingsMap>(STORAGE_KEY_S, {}) };
  },

  async updateSettings(updates: AppSettingsMap): Promise<AppSettingsMap> {
    if (isTauri()) return invoke<AppSettingsMap>("update_settings", { updates });
    const merged = { ...(await api.getSettings()), ...updates };
    saveLocal(STORAGE_KEY_S, merged);
    return merged;
  },

  async setVibrancy(mode: VibrancyMode, isDark: boolean): Promise<boolean> {
    if (isTauri()) {
      return invoke<boolean>("set_window_vibrancy", { mode, isDark });
    }
    return false;
  },

  async pickFolder(defaultPath?: string): Promise<string | null> {
    if (isTauri()) {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        defaultPath,
        title: "Choose Download Folder",
      });
      return typeof selected === "string" ? selected : null;
    }
    return null;
  },

  async pickTorrentFile(): Promise<string | null> {
    if (isTauri()) {
      const selected = await openDialog({
        directory: false,
        multiple: false,
        title: "Select .torrent File",
        filters: [{ name: "BitTorrent Files", extensions: ["torrent"] }],
      });
      return typeof selected === "string" ? selected : null;
    }
    return null;
  },

  async pickExecutableFile(): Promise<string | null> {
    if (isTauri()) {
      const selected = await openDialog({
        directory: false,
        multiple: false,
        title: "Select yt-dlp.exe",
        filters: [{ name: "Executables", extensions: ["exe"] }],
      });
      return typeof selected === "string" ? selected : null;
    }
    return null;
  },

  async pickCookiesFile(): Promise<string | null> {
    if (isTauri()) {
      const selected = await openDialog({
        directory: false,
        multiple: false,
        title: "Select cookies.txt File",
        filters: [{ name: "Cookies File", extensions: ["txt"] }],
      });
      return typeof selected === "string" ? selected : null;
    }
    return null;
  },

  // Phase 4: yt-dlp Setup Wizard
  async detectVideoTools(): Promise<VideoToolsStatus> {
    if (isTauri()) return invoke<VideoToolsStatus>("detect_video_tools");
    return {
      ytdlp_path: null,
      ytdlp_version: null,
      ytdlp_source: null,
      ffmpeg_path: null,
      ffmpeg_version: null,
      managed_bin_dir: "%APPDATA%\\com.instantdownloadmanager.free\\bin",
    };
  },

  async downloadYtDlp(): Promise<VideoToolsStatus> {
    if (isTauri()) return invoke<VideoToolsStatus>("download_ytdlp");
    throw new Error("Auto-download runs inside the desktop app.");
  },

  async verifyYtDlp(path: string): Promise<string> {
    if (isTauri()) return invoke<string>("verify_ytdlp", { path });
    throw new Error("Verification runs inside the desktop app.");
  },

  async saveYtDlpPath(path: string): Promise<VideoToolsStatus> {
    if (isTauri()) return invoke<VideoToolsStatus>("save_ytdlp_path", { path });
    await api.updateSettings({ ytdlp_path: path });
    return api.detectVideoTools();
  },

  async onYtDlpDownloadProgress(
    handler: (event: YtDlpDownloadProgress) => void
  ): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen<YtDlpDownloadProgress>("ytdlp-download-progress", (e) => {
      handler(e.payload);
    });
  },

  // Phase 4: Windows Startup
  async getStartupStatus(): Promise<StartupStatus> {
    if (isTauri()) return invoke<StartupStatus>("get_startup_status");
    const s = await api.getSettings();
    return {
      enabled: s.launch_on_startup === "true",
      start_minimized: s.start_minimized_to_tray === "true",
    };
  },

  async setStartupEnabled(
    enabled: boolean,
    startMinimized: boolean
  ): Promise<StartupStatus> {
    if (isTauri()) {
      return invoke<StartupStatus>("set_startup_enabled", {
        enabled,
        startMinimized,
      });
    }
    await api.updateSettings({
      launch_on_startup: String(enabled),
      start_minimized_to_tray: String(startMinimized),
    });
    return { enabled, start_minimized: startMinimized };
  },

  async onDownloadCreated(
    handler: (item: DownloadItem) => void
  ): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen<DownloadItem>("download-created", (e) => {
      handler(e.payload);
    });
  },

  async onThemeChanged(
    handler: (event: ThemeChangedEvent) => void
  ): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen<ThemeChangedEvent>("theme-changed", (e) => {
      handler(e.payload);
    });
  },

  async onTorrentWizardRequested(
    handler: (event: TorrentWizardEvent) => void
  ): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen<TorrentWizardEvent>("torrent-wizard-requested", (e) => {
      handler(e.payload);
    });
  },

  async onDownloadProgress(
    handler: (event: DownloadProgressEvent) => void
  ): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen<DownloadProgressEvent>("download-progress", (e) => {
      handler(e.payload);
    });
  },

  async onClipboardUrlDetected(
    handler: (event: ClipboardUrlEvent) => void
  ): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen<ClipboardUrlEvent>("clipboard-url-detected", (e) => {
      handler(e.payload);
    });
  },

  async onDownloadIntercepted(
    handler: (event: InterceptedDownloadEvent) => void
  ): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen<InterceptedDownloadEvent>("download-intercepted", (e) => {
      handler(e.payload);
    });
  },

  async onVideoIntercepted(
    handler: (event: VideoInterceptedEvent) => void
  ): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen<VideoInterceptedEvent>("video-intercepted", (e) => {
      handler(e.payload);
    });
  },

  async onInstagramIntercepted(
    handler: (event: InstagramInterceptedEvent) => void
  ): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen<InstagramInterceptedEvent>("instagram-intercepted", (e) => {
      handler(e.payload);
    });
  },

  windowControls: {
    async minimize() {
      if (isTauri()) await getCurrentWindow().minimize();
    },
    async toggleMaximize() {
      if (isTauri()) await getCurrentWindow().toggleMaximize();
    },
    async isMaximized(): Promise<boolean> {
      if (isTauri()) return getCurrentWindow().isMaximized();
      return false;
    },
    async close() {
      if (isTauri()) await getCurrentWindow().close();
    },
  },
};
