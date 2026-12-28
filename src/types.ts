export type DownloadStatus =
  | "downloading"
  | "paused"
  | "completed"
  | "queued"
  | "error"
  | "seeding";

export type DownloadCategory = "general" | "videos" | "torrents" | "instagram";

export type SidebarSection =
  | "all"
  | "active"
  | "completed"
  | "videos"
  | "instagram"
  | "torrents"
  | "queues";

export type VibrancyMode = "mica" | "acrylic" | "none";

export type AppTheme =
  | "ios"
  | "win11"
  | "crystal-glass"
  | "winxp"
  | "win98"
  | "winamp";

export function normalizeUiTheme(raw?: string | null): AppTheme {
  switch ((raw || "").trim().toLowerCase()) {
    case "ios":
    case "liquid-glass":
      return "ios";
    case "win11":
    case "modern-fluent":
      return "win11";
    case "crystal-glass":
      return "crystal-glass";
    case "winxp":
    case "luna-blue":
      return "winxp";
    case "win98":
    case "retro-98":
      return "win98";
    case "winamp":
    case "amped-retro":
      return "winamp";
    default:
      return "ios";
  }
}

export interface TorrentWizardEvent {
  source: string;
  name?: string;
}

export interface InterceptedDownloadEvent {
  url: string;
  filename?: string;
  referrer?: string;
  mimeType?: string;
  fileSize?: number;
  source?: string;
  headers?: Record<string, string> | null;
}

export interface VideoInterceptedEvent {
  url: string;
  filename?: string;
  referrer?: string;
  source?: string;
}

export interface InstagramInterceptedEvent {
  url: string;
  referrer?: string;
}

export interface ProbeDownloadInfo {
  filename: string;
  total_size: number;
  supports_ranges: boolean;
  mime_type: string | null;
  final_url: string;
}

export interface GithubUpdateInfo {
  current_version: string;
  latest_version: string;
  latest_tag: string;
  update_available: boolean;
  release_url: string;
  release_name: string | null;
  release_notes: string | null;
  published_at: string | null;
}

export interface ThemeChangedEvent {
  ui_theme: AppTheme;
  theme: "light" | "dark";
  vibrancy_mode: VibrancyMode;
}

export interface DownloadSegment {
  index: number;
  start: number;
  end: number;
  downloaded: number;
  speed_bps: number;
  status: "active" | "paused" | "completed" | "queued" | "error";
}

export interface DownloadItem {
  id: string;
  url: string;
  filename: string;
  save_path: string;
  total_size: number;
  downloaded_size: number;
  status: DownloadStatus;
  category: DownloadCategory | string;
  segments_json: string;
  speed_bps: number;
  speed_limit_bps: number;
  queue_id: string | null;
  max_connections: number;
  supports_ranges: boolean;
  etag?: string | null;
  last_modified?: string | null;
  error_message?: string | null;
  custom_headers_json?: string | null;
  extra_meta_json?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface CreateDownloadInput {
  url: string;
  filename: string;
  save_path: string;
  category: DownloadCategory;
  queue_id: string | null;
  max_connections: number;
  speed_limit_bps?: number;
  total_size?: number;
  start_immediately: boolean;
  custom_headers?: Record<string, string>;
}

export interface DownloadProgressEvent {
  id: string;
  downloaded_size: number;
  total_size: number;
  speed_bps: number;
  eta_secs: number | null;
  status: DownloadStatus;
  segments: DownloadSegment[];
  supports_ranges: boolean;
  filename: string;
  error_message: string | null;
  extra_meta_json?: string | null;
}

export interface ClipboardUrlEvent {
  url: string;
  filename: string;
  category: DownloadCategory | string;
}

export interface DownloadQueue {
  id: string;
  name: string;
  max_concurrent: number;
  speed_limit_bps: number;
  start_time: string | null;
  end_time: string | null;
  enabled: boolean;
  created_at: string;
}

export interface AppInfo {
  name: string;
  version: string;
  db_path: string;
  portable_mode: boolean;
  default_downloads_dir: string;
  phase: number;
  vibrancy_supported: boolean;
  ytdlp_path?: string | null;
  bridge_port?: number;
}

// Phase 3: Video (yt-dlp)
export interface VideoFormatOption {
  format_id: string;
  label: string;
  ext: string;
  resolution: string;
  filesize: number | null;
  is_audio_only: boolean;
  note: string | null;
}

export interface VideoMetadata {
  url: string;
  title: string;
  uploader: string | null;
  duration_secs: number | null;
  thumbnail: string | null;
  formats: VideoFormatOption[];
}

export interface StartVideoDownloadInput {
  url: string;
  title: string;
  format_id: string;
  ext: string;
  save_path: string;
  queue_id: string | null;
  is_audio_only: boolean;
  category?: string;
  cookies_path?: string | null;
}

// Phase 3: Torrents (librqbit)
export interface TorrentFileInfo {
  index: number;
  path: string;
  size: number;
}

export interface TorrentInspectResult {
  source: string;
  name: string;
  info_hash: string;
  total_size: number;
  files: TorrentFileInfo[];
  trackers: string[];
}

export interface CreateTorrentInput {
  source: string;
  name: string;
  save_path: string;
  queue_id: string | null;
  selected_files: number[];
  seed_on_complete: boolean;
  total_size: number;
  info_hash?: string;
  trackers?: string[];
  files?: TorrentFileInfo[];
}

export interface TorrentPeerStats {
  id: string;
  info_hash: string;
  peers_live: number;
  peers_queued: number;
  peers_seen: number;
  upload_speed_bps: number;
  uploaded_bytes: number;
  download_speed_bps: number;
  seed_on_complete: boolean;
  trackers: string[];
  state: string;
}

// Phase 3: Browser Extension Bridge
export interface BridgeConfig {
  enabled: boolean;
  port: number;
  token: string;
  bind_address: string;
}

// Phase 4: yt-dlp Setup Wizard & Startup
export interface VideoToolsStatus {
  ytdlp_path: string | null;
  ytdlp_version: string | null;
  ytdlp_source: string | null;
  ffmpeg_path: string | null;
  ffmpeg_version: string | null;
  managed_bin_dir: string;
}

export interface YtDlpDownloadProgress {
  stage: "starting" | "downloading" | "verifying" | "done" | "error";
  downloaded_bytes: number;
  total_bytes: number;
  percent: number;
  message: string;
}

export interface StartupStatus {
  enabled: boolean;
  start_minimized: boolean;
}

export type AppSettingsMap = Record<string, string>;
