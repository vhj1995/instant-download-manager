use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadSegment {
    pub index: usize,
    pub start: u64,
    pub end: u64,
    pub downloaded: u64,
    pub speed_bps: u64,
    pub status: String, // "active" | "paused" | "completed" | "queued" | "error"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadItem {
    pub id: String,
    pub url: String,
    pub filename: String,
    pub save_path: String,
    pub total_size: u64,
    pub downloaded_size: u64,
    pub status: String,   // "downloading" | "paused" | "completed" | "queued" | "error" | "seeding"
    pub category: String, // "general" | "videos" | "torrents"
    pub segments_json: String,
    pub speed_bps: u64,
    pub speed_limit_bps: u64,
    pub queue_id: Option<String>,
    pub max_connections: u32,
    pub supports_ranges: bool,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub error_message: Option<String>,
    pub custom_headers_json: Option<String>,
    pub extra_meta_json: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateDownloadInput {
    pub url: String,
    pub filename: String,
    pub save_path: String,
    pub category: String,
    pub queue_id: Option<String>,
    pub max_connections: u32,
    pub speed_limit_bps: Option<u64>,
    pub total_size: Option<u64>,
    pub start_immediately: bool,
    pub custom_headers: Option<HashMap<String, String>>,
    pub extra_meta_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadProgressEvent {
    pub id: String,
    pub downloaded_size: u64,
    pub total_size: u64,
    pub speed_bps: u64,
    pub eta_secs: Option<u64>,
    pub status: String,
    pub segments: Vec<DownloadSegment>,
    pub supports_ranges: bool,
    pub filename: String,
    pub error_message: Option<String>,
    pub extra_meta_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClipboardUrlEvent {
    pub url: String,
    pub filename: String,
    pub category: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadQueue {
    pub id: String,
    pub name: String,
    pub max_concurrent: u32,
    pub speed_limit_bps: u64,
    pub start_time: Option<String>,
    pub end_time: Option<String>,
    pub enabled: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub db_path: String,
    pub portable_mode: bool,
    pub default_downloads_dir: String,
    pub phase: u32,
    pub vibrancy_supported: bool,
    pub ytdlp_path: Option<String>,
    pub bridge_port: u16,
}

// --- Phase 3: Video (yt-dlp) ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoFormatOption {
    pub format_id: String,
    pub label: String,
    pub ext: String,
    pub resolution: String,
    pub filesize: Option<u64>,
    pub is_audio_only: bool,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoMetadata {
    pub url: String,
    pub title: String,
    pub uploader: Option<String>,
    pub duration_secs: Option<u64>,
    pub thumbnail: Option<String>,
    pub formats: Vec<VideoFormatOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StartVideoDownloadInput {
    pub url: String,
    pub title: String,
    pub format_id: String,
    pub ext: String,
    pub save_path: String,
    pub queue_id: Option<String>,
    pub is_audio_only: bool,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub cookies_path: Option<String>,
}

// --- Phase 3: Torrents (librqbit) ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TorrentFileInfo {
    pub index: usize,
    pub path: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TorrentInspectResult {
    pub source: String,
    pub name: String,
    pub info_hash: String,
    pub total_size: u64,
    pub files: Vec<TorrentFileInfo>,
    pub trackers: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateTorrentInput {
    pub source: String,
    pub name: String,
    pub save_path: String,
    pub queue_id: Option<String>,
    pub selected_files: Vec<usize>,
    pub seed_on_complete: bool,
    pub total_size: u64,
    pub info_hash: Option<String>,
    pub trackers: Option<Vec<String>>,
    #[serde(default)]
    pub files: Option<Vec<TorrentFileInfo>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TorrentPeerStats {
    pub id: String,
    pub info_hash: String,
    pub peers_live: u32,
    pub peers_queued: u32,
    pub peers_seen: u32,
    pub upload_speed_bps: u64,
    pub uploaded_bytes: u64,
    pub download_speed_bps: u64,
    pub seed_on_complete: bool,
    pub trackers: Vec<String>,
    pub state: String,
}

// --- Phase 3: Browser Extension Bridge ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BridgeConfig {
    pub enabled: bool,
    pub port: u16,
    pub token: String,
    pub bind_address: String,
}

// --- Phase 4: yt-dlp Setup Wizard & Startup ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoToolsStatus {
    pub ytdlp_path: Option<String>,
    pub ytdlp_version: Option<String>,
    pub ytdlp_source: Option<String>,
    pub ffmpeg_path: Option<String>,
    pub ffmpeg_version: Option<String>,
    pub managed_bin_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtDlpDownloadProgress {
    pub stage: String, // "starting" | "downloading" | "verifying" | "done" | "error"
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StartupStatus {
    pub enabled: bool,
    pub start_minimized: bool,
}

// --- Phase 9: Probe Info & GitHub Update Check ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProbeDownloadInfo {
    pub filename: String,
    pub total_size: u64,
    pub supports_ranges: bool,
    pub mime_type: Option<String>,
    pub final_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GithubUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub latest_tag: String,
    pub update_available: bool,
    pub release_url: String,
    pub release_name: Option<String>,
    pub release_notes: Option<String>,
    pub published_at: Option<String>,
}
