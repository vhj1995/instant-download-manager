use crate::bridge::{self, BridgeState};
use crate::db::Database;
use crate::engine::DownloadManager;
use crate::models::{
    AppInfo, BridgeConfig, CreateDownloadInput, CreateTorrentInput, DownloadItem, DownloadQueue,
    GithubUpdateInfo, ProbeDownloadInfo, StartVideoDownloadInput, StartupStatus,
    TorrentInspectResult, TorrentPeerStats, VideoMetadata, VideoToolsStatus,
};
use crate::startup;
use crate::torrent::TorrentManager;
use crate::video::VideoManager;
use reqwest::header::{ACCEPT_RANGES, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, RANGE};
use reqwest::StatusCode;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const GITHUB_REPO: &str = "vhj1995/instant-download-manager";

static VIBRANCY_SAFE: OnceLock<bool> = OnceLock::new();
static LAST_VIBRANCY: OnceLock<Mutex<HashMap<String, (String, bool)>>> = OnceLock::new();

/// Normalizes legacy or trademark-safe theme IDs to the canonical CSS `data-theme` value.
pub fn normalize_ui_theme(raw: &str) -> &str {
    match raw.trim().to_lowercase().as_str() {
        "ios" | "liquid-glass" => "ios",
        "win11" | "modern-fluent" => "win11",
        "crystal-glass" => "crystal-glass",
        "winxp" | "luna-blue" => "winxp",
        "win98" | "retro-98" => "win98",
        "winamp" | "amped-retro" => "winamp",
        _ => "ios",
    }
}

/// Maps the selected UI theme + backdrop preference to the effective Windows DWM vibrancy mode.
/// Crystal Glass enables native Acrylic/Blur vibrancy; retro opaque themes (`winxp`, `win98`, `winamp`)
/// always disable Mica/Acrylic so solid skins look authentic.
pub fn effective_vibrancy_mode<'a>(ui_theme: &str, vibrancy_mode: &'a str) -> &'a str {
    match normalize_ui_theme(ui_theme) {
        "crystal-glass" => "acrylic",
        "ios" | "win11" => vibrancy_mode,
        _ => "none",
    }
}

/// Detects virtualized / software display adapters (e.g. VirtualBox WDDM, VMware, Basic Display)
/// where calling Win11 Mica/Acrylic DWM attributes on a transparent WebView2 window can freeze
/// `dwm.exe` or hang/BSOD the display driver during window hide/close.
pub fn is_vibrancy_supported() -> bool {
    *VIBRANCY_SAFE.get_or_init(|| {
        #[cfg(not(target_os = "windows"))]
        {
            return false;
        }
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            use std::process::Command;

            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let output = Command::new("reg")
                .args([
                    "query",
                    r"HKLM\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}",
                    "/s",
                    "/v",
                    "DriverDesc",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output();

            if let Ok(out) = output {
                let text = String::from_utf8_lossy(&out.stdout).to_lowercase();
                let unsafe_keywords = [
                    "virtualbox",
                    "vbox",
                    "vmware",
                    "qemu",
                    "red hat",
                    "virtio",
                    "basic display",
                    "microsoft remote display",
                    "hyper-v video",
                    "parallels",
                    "swiftshader",
                    "llvmpipe",
                ];
                if unsafe_keywords.iter().any(|kw| text.contains(kw)) {
                    return false;
                }
            }
            true
        }
    })
}

#[cfg(target_os = "windows")]
pub fn apply_window_vibrancy(window: &WebviewWindow, mode: &str, is_dark: bool) -> bool {
    use window_vibrancy::{apply_acrylic, apply_mica, clear_acrylic, clear_mica};

    // Never touch DWM backdrop attributes on virtual/software GPUs
    if !is_vibrancy_supported() {
        return false;
    }

    // Deduplicate redundant calls per window label so we never spam DwmSetWindowAttribute
    let state = LAST_VIBRANCY.get_or_init(|| Mutex::new(HashMap::new()));
    {
        let mut map = state.lock().unwrap();
        let next = (mode.to_string(), is_dark);
        if map.get(window.label()) == Some(&next) {
            return true;
        }
        map.insert(window.label().to_string(), next);
    }

    match mode {
        "mica" => {
            let _ = clear_acrylic(window);
            if apply_mica(window, Some(is_dark)).is_ok() {
                true
            } else {
                let tint = if is_dark {
                    Some((16, 18, 28, 130))
                } else {
                    Some((244, 247, 255, 145))
                };
                apply_acrylic(window, tint).is_ok()
            }
        }
        "acrylic" => {
            let _ = clear_mica(window);
            let tint = if is_dark {
                Some((14, 17, 27, 135))
            } else {
                Some((242, 246, 255, 150))
            };
            apply_acrylic(window, tint).is_ok()
        }
        _ => {
            let _ = clear_mica(window);
            let _ = clear_acrylic(window);
            true
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn apply_window_vibrancy(_window: &WebviewWindow, _mode: &str, _is_dark: bool) -> bool {
    false
}

#[tauri::command]
pub fn get_app_info(
    app: AppHandle,
    db: State<'_, Arc<Database>>,
    video: State<'_, Arc<VideoManager>>,
    bridge_state: State<'_, Arc<BridgeState>>,
) -> Result<AppInfo, String> {
    let default_downloads_dir = app
        .path()
        .download_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| "C:\\Downloads".to_string());

    let _ = bridge::ensure_bridge_config(db.inner());
    let active_port = bridge_state.active_port();

    Ok(AppInfo {
        name: "Instant Download Manager Free".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        db_path: db.path.to_string_lossy().to_string(),
        portable_mode: db.portable,
        default_downloads_dir,
        phase: 9,
        vibrancy_supported: is_vibrancy_supported(),
        ytdlp_path: video.resolve_ytdlp_path(),
        bridge_port: active_port,
    })
}

#[tauri::command]
pub fn list_downloads(db: State<'_, Arc<Database>>) -> Result<Vec<DownloadItem>, String> {
    db.list_downloads().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn create_download(
    db: State<'_, Arc<Database>>,
    manager: State<'_, Arc<DownloadManager>>,
    input: CreateDownloadInput,
) -> Result<DownloadItem, String> {
    if input.url.trim().is_empty() {
        return Err("Download URL cannot be empty.".to_string());
    }
    if input.filename.trim().is_empty() {
        return Err("Filename cannot be empty.".to_string());
    }

    let start_now = input.start_immediately;
    let item = db.create_download(input).map_err(|e| e.to_string())?;

    if start_now {
        let _ = manager.start_download(item.id.clone()).await;
    }

    db.get_download(&item.id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Download record missing after creation.".to_string())
}

#[tauri::command]
pub async fn start_download(
    db: State<'_, Arc<Database>>,
    manager: State<'_, Arc<DownloadManager>>,
    video: State<'_, Arc<VideoManager>>,
    torrent: State<'_, Arc<TorrentManager>>,
    id: String,
) -> Result<Option<DownloadItem>, String> {
    let existing = db.get_download(&id).map_err(|e| e.to_string())?;
    if let Some(item) = existing {
        if item.category == "torrents" || item.url.to_lowercase().starts_with("magnet:") {
            torrent.start_or_resume_torrent(&id).await?;
        } else if is_video_item(&item) {
            video.resume_video_download(&id).await?;
        } else {
            manager.start_download(id.clone()).await?;
        }
    }
    db.get_download(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pause_download(
    db: State<'_, Arc<Database>>,
    manager: State<'_, Arc<DownloadManager>>,
    video: State<'_, Arc<VideoManager>>,
    torrent: State<'_, Arc<TorrentManager>>,
    id: String,
) -> Result<Option<DownloadItem>, String> {
    if video.is_active(&id).await {
        video.pause(&id).await;
    } else if torrent.is_active(&id).await {
        torrent.pause(&id).await;
    } else {
        manager.pause_download(&id).await?;
    }
    db.get_download(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn update_download_speed_limit(
    db: State<'_, Arc<Database>>,
    manager: State<'_, Arc<DownloadManager>>,
    id: String,
    speed_limit_bps: u64,
) -> Result<(), String> {
    db.update_download_speed_limit(&id, speed_limit_bps)
        .map_err(|e| e.to_string())?;
    manager.sync_per_download_limit(&id, speed_limit_bps).await;
    Ok(())
}

#[tauri::command]
pub async fn set_all_downloads_status(
    db: State<'_, Arc<Database>>,
    manager: State<'_, Arc<DownloadManager>>,
    video: State<'_, Arc<VideoManager>>,
    torrent: State<'_, Arc<TorrentManager>>,
    action: String,
) -> Result<Vec<DownloadItem>, String> {
    if action == "pause" {
        manager.pause_all().await;
        video.shutdown_all().await;
        if let Ok(items) = db.list_downloads() {
            for item in items {
                if item.category == "torrents" && torrent.is_active(&item.id).await {
                    torrent.pause(&item.id).await;
                }
            }
        }
    } else {
        let items = db.list_downloads().map_err(|e| e.to_string())?;
        for item in items {
            if item.status == "paused" || item.status == "queued" || item.status == "error" {
                if item.category == "torrents" {
                    let _ = torrent.start_or_resume_torrent(&item.id).await;
                } else if is_video_item(&item) {
                    let _ = video.resume_video_download(&item.id).await;
                } else {
                    let _ = manager.start_download(item.id).await;
                }
            }
        }
    }
    db.list_downloads().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_download(
    db: State<'_, Arc<Database>>,
    manager: State<'_, Arc<DownloadManager>>,
    video: State<'_, Arc<VideoManager>>,
    torrent: State<'_, Arc<TorrentManager>>,
    id: String,
    delete_part_file: Option<bool>,
) -> Result<(), String> {
    let existing = db.get_download(&id).map_err(|e| e.to_string())?;
    let remove_files = delete_part_file.unwrap_or(false);

    let was_video = video.is_active(&id).await;
    let was_torrent = torrent.is_active(&id).await;
    let was_http = manager.is_active(&id).await;

    // Safely pause/cancel active downloads before touching disk so file locks are released
    if was_video {
        video.pause(&id).await;
    } else if was_torrent {
        torrent.remove(&id, remove_files).await;
    } else {
        manager.pause_download(&id).await?;
    }

    if was_video || was_torrent || was_http {
        tokio::time::sleep(Duration::from_millis(120)).await;
    }

    if remove_files {
        if let Some(item) = existing {
            let dir = PathBuf::from(&item.save_path);
            let candidates = [
                dir.join(&item.filename),
                dir.join(format!("{}.idm.part", item.filename)),
                dir.join(format!("{}.part", item.filename)),
                dir.join(format!("{}.ytdl", item.filename)),
            ];
            for path in candidates {
                if let Err(e) = tokio::fs::remove_file(&path).await {
                    if e.kind() != std::io::ErrorKind::NotFound {
                        // Retry briefly once in case Windows handle release is slightly delayed
                        tokio::time::sleep(Duration::from_millis(150)).await;
                        let _ = tokio::fs::remove_file(&path).await;
                    }
                }
            }
        }
    }
    db.delete_download(&id).map_err(|e| e.to_string())
}

// --- Phase 3: Video (yt-dlp) commands ---

#[tauri::command]
pub async fn fetch_video_formats(
    video: State<'_, Arc<VideoManager>>,
    url: String,
    cookies_path: Option<String>,
) -> Result<VideoMetadata, String> {
    video.fetch_formats(&url, cookies_path.as_deref()).await
}

#[tauri::command]
pub async fn start_video_download(
    video: State<'_, Arc<VideoManager>>,
    input: StartVideoDownloadInput,
) -> Result<DownloadItem, String> {
    video.start_video_download(input).await
}

// --- Phase 3: Torrent commands ---

#[tauri::command]
pub async fn inspect_torrent(
    torrent: State<'_, Arc<TorrentManager>>,
    source: String,
) -> Result<TorrentInspectResult, String> {
    torrent.inspect(&source).await
}

#[tauri::command]
pub async fn start_torrent_download(
    torrent: State<'_, Arc<TorrentManager>>,
    input: CreateTorrentInput,
) -> Result<DownloadItem, String> {
    torrent.start_new_torrent(input).await
}

#[tauri::command]
pub async fn get_torrent_peer_stats(
    torrent: State<'_, Arc<TorrentManager>>,
    id: String,
) -> Result<TorrentPeerStats, String> {
    torrent.get_peer_stats(&id).await
}

#[tauri::command]
pub async fn set_torrent_seeding(
    torrent: State<'_, Arc<TorrentManager>>,
    id: String,
    seed: bool,
) -> Result<(), String> {
    torrent.set_seeding(&id, seed).await
}

// --- Phase 3: Browser Bridge commands ---

#[tauri::command]
pub fn get_bridge_config(
    db: State<'_, Arc<Database>>,
    bridge_state: State<'_, Arc<BridgeState>>,
) -> Result<BridgeConfig, String> {
    let mut cfg = bridge::ensure_bridge_config(db.inner());
    let active_port = bridge_state.active_port();
    cfg.port = active_port;
    cfg.bind_address = format!("127.0.0.1:{active_port}");
    Ok(cfg)
}

#[tauri::command]
pub fn queue_fallback_url(
    bridge_state: State<'_, Arc<BridgeState>>,
    url: String,
) -> Result<(), String> {
    let trimmed = url.trim().to_string();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("Only HTTP/HTTPS URLs can be returned to the browser.".to_string());
    }
    bridge_state.queue_fallback_url(trimmed);
    Ok(())
}

#[tauri::command]
pub async fn probe_download_info(
    url: String,
    custom_headers: Option<HashMap<String, String>>,
) -> Result<ProbeDownloadInfo, String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("Only HTTP/HTTPS URLs can be probed.".to_string());
    }

    let client = reqwest::Client::builder()
        .user_agent(format!(
            "InstantDownloadManagerFree/{} (Windows NT 10.0; Win64; x64)",
            env!("CARGO_PKG_VERSION")
        ))
        .redirect(reqwest::redirect::Policy::limited(10))
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("Failed to initialize probe client: {e}"))?;

    let extra = custom_headers.unwrap_or_default();

    // 1. Try HEAD first
    let mut head_req = client.head(trimmed);
    for (k, v) in &extra {
        if !k.eq_ignore_ascii_case("host") {
            head_req = head_req.header(k.as_str(), v.as_str());
        }
    }

    let mut best_filename: Option<String> = None;
    let mut best_size: u64 = 0;
    let mut supports_ranges = false;
    let mut mime_type: Option<String> = None;
    let mut final_url = trimmed.to_string();

    if let Ok(resp) = head_req.send().await {
        if resp.status().is_success() {
            final_url = resp.url().to_string();
            let headers = resp.headers();
            best_filename = extract_content_disposition_filename(headers);
            best_size = headers
                .get(CONTENT_LENGTH)
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0);
            supports_ranges = headers
                .get(ACCEPT_RANGES)
                .and_then(|v| v.to_str().ok())
                .map(|s| s.eq_ignore_ascii_case("bytes"))
                .unwrap_or(false);
            mime_type = headers
                .get(CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .map(|s| s.split(';').next().unwrap_or(s).trim().to_string());
        }
    }

    // 2. Fallback to ranged GET if HEAD failed, was blocked, or omitted Content-Length
    if best_size == 0 || best_filename.is_none() {
        let mut get_req = client.get(trimmed).header(RANGE, "bytes=0-0");
        for (k, v) in &extra {
            if !k.eq_ignore_ascii_case("host") {
                get_req = get_req.header(k.as_str(), v.as_str());
            }
        }
        if let Ok(resp) = get_req.send().await {
            let status = resp.status();
            if status.is_success() || status == StatusCode::PARTIAL_CONTENT {
                final_url = resp.url().to_string();
                let headers = resp.headers();
                if best_filename.is_none() {
                    best_filename = extract_content_disposition_filename(headers);
                }
                if mime_type.is_none() {
                    mime_type = headers
                        .get(CONTENT_TYPE)
                        .and_then(|v| v.to_str().ok())
                        .map(|s| s.split(';').next().unwrap_or(s).trim().to_string());
                }
                if status == StatusCode::PARTIAL_CONTENT {
                    supports_ranges = true;
                    if let Some(total) = headers
                        .get(CONTENT_RANGE)
                        .and_then(|v| v.to_str().ok())
                        .and_then(parse_content_range_total_cmd)
                    {
                        best_size = total;
                    }
                } else if best_size == 0 {
                    best_size = headers
                        .get(CONTENT_LENGTH)
                        .and_then(|v| v.to_str().ok())
                        .and_then(|s| s.parse::<u64>().ok())
                        .unwrap_or(0);
                }
            }
        }
    }

    let filename = best_filename
        .filter(|n| !n.trim().is_empty())
        .or_else(|| infer_filename_from_url_cmd(&final_url))
        .unwrap_or_else(|| "download.bin".to_string());

    Ok(ProbeDownloadInfo {
        filename,
        total_size: best_size,
        supports_ranges,
        mime_type,
        final_url,
    })
}

#[tauri::command]
pub async fn check_github_update() -> Result<GithubUpdateInfo, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let api_url = format!("https://api.github.com/repos/{GITHUB_REPO}/releases/latest");
    let fallback_release_url = format!("https://github.com/{GITHUB_REPO}/releases/latest");

    let client = reqwest::Client::builder()
        .user_agent(format!(
            "InstantDownloadManagerFree/{current_version} (+https://github.com/{GITHUB_REPO})"
        ))
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| format!("Could not initialize update client: {e}"))?;

    let resp = client
        .get(&api_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "Connection timed out while checking GitHub Releases. Please try again."
                    .to_string()
            } else {
                "Could not reach GitHub. Check your internet connection and try again.".to_string()
            }
        })?;

    let status = resp.status();
    if status == StatusCode::FORBIDDEN || status == StatusCode::TOO_MANY_REQUESTS {
        return Err(
            "GitHub API rate limit reached. You can still open the release page directly in your browser."
                .to_string(),
        );
    }
    if status == StatusCode::NOT_FOUND {
        return Ok(GithubUpdateInfo {
            current_version: current_version.clone(),
            latest_version: current_version.clone(),
            latest_tag: format!("v{current_version}"),
            update_available: false,
            release_url: fallback_release_url,
            release_name: None,
            release_notes: None,
            published_at: None,
        });
    }
    if !status.is_success() {
        return Err(format!(
            "GitHub returned HTTP {} while checking for updates.",
            status.as_u16()
        ));
    }

    let text = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read GitHub release response: {e}"))?;
    let body: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| format!("Failed to parse GitHub release response: {e}"))?;

    let latest_tag = body
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or(&current_version)
        .trim()
        .to_string();
    let latest_version = latest_tag.trim_start_matches(['v', 'V']).to_string();
    let release_url = body
        .get("html_url")
        .and_then(|v| v.as_str())
        .filter(|s| s.starts_with("https://"))
        .map(String::from)
        .unwrap_or(fallback_release_url);
    let release_name = body
        .get("name")
        .and_then(|v| v.as_str())
        .map(String::from);
    let release_notes = body
        .get("body")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let published_at = body
        .get("published_at")
        .and_then(|v| v.as_str())
        .map(String::from);

    let update_available = compare_semver(&latest_version, &current_version) == std::cmp::Ordering::Greater;

    Ok(GithubUpdateInfo {
        current_version,
        latest_version,
        latest_tag,
        update_available,
        release_url,
        release_name,
        release_notes,
        published_at,
    })
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    startup::open_url_native(&url)
}

fn extract_content_disposition_filename(headers: &reqwest::header::HeaderMap) -> Option<String> {
    let val = headers.get(CONTENT_DISPOSITION)?.to_str().ok()?;
    for part in val.split(';') {
        let trimmed = part.trim();
        let lower = trimmed.to_lowercase();
        if lower.starts_with("filename*=") {
            let rest = &trimmed[10..];
            if let Some(encoded) = rest.split("''").nth(1) {
                let decoded = url::form_urlencoded::parse(format!("x={}", encoded.trim_matches('"')).as_bytes())
                    .next()
                    .map(|(_, v)| v.into_owned())
                    .unwrap_or_else(|| encoded.trim_matches('"').replace("%20", " "));
                if !decoded.trim().is_empty() {
                    return Some(sanitize_filename_cmd(&decoded));
                }
            }
        }
    }
    for part in val.split(';') {
        let trimmed = part.trim();
        let lower = trimmed.to_lowercase();
        if lower.starts_with("filename=") {
            let name = trimmed[9..].trim_matches('"').trim();
            if !name.is_empty() {
                return Some(sanitize_filename_cmd(name));
            }
        }
    }
    None
}

fn infer_filename_from_url_cmd(raw_url: &str) -> Option<String> {
    let parsed = url::Url::parse(raw_url).ok()?;
    let last = parsed
        .path_segments()
        .and_then(|mut s| s.rfind(|seg| !seg.is_empty()))?;
    let decoded = url::form_urlencoded::parse(format!("x={last}").as_bytes())
        .next()
        .map(|(_, v)| v.into_owned())
        .unwrap_or_else(|| last.replace("%20", " "));
    let cleaned = sanitize_filename_cmd(&decoded);
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

fn sanitize_filename_cmd(name: &str) -> String {
    name.trim()
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect()
}

fn parse_content_range_total_cmd(header_val: &str) -> Option<u64> {
    let slash = header_val.rfind('/')?;
    let total = header_val[slash + 1..].trim();
    if total == "*" {
        return None;
    }
    total.parse::<u64>().ok()
}

fn parse_semver(ver: &str) -> (u64, u64, u64) {
    let core = ver
        .trim()
        .trim_start_matches(['v', 'V'])
        .split(['-', '+'])
        .next()
        .unwrap_or("0.0.0");
    let mut parts = core.split('.').map(|p| p.parse::<u64>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

fn compare_semver(a: &str, b: &str) -> std::cmp::Ordering {
    parse_semver(a).cmp(&parse_semver(b))
}

#[tauri::command]
pub fn regenerate_bridge_token(db: State<'_, Arc<Database>>) -> Result<BridgeConfig, String> {
    let new_token = format!("idmf_{}", uuid::Uuid::new_v4().simple());
    let mut updates = HashMap::new();
    updates.insert("bridge_token".to_string(), new_token);
    db.update_settings(updates).map_err(|e| e.to_string())?;
    Ok(bridge::ensure_bridge_config(db.inner()))
}

#[tauri::command]
pub fn list_queues(db: State<'_, Arc<Database>>) -> Result<Vec<DownloadQueue>, String> {
    db.list_queues().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn upsert_queue(
    db: State<'_, Arc<Database>>,
    manager: State<'_, Arc<DownloadManager>>,
    queue: DownloadQueue,
) -> Result<DownloadQueue, String> {
    let saved = db.upsert_queue(queue).map_err(|e| e.to_string())?;
    manager
        .sync_queue_limits(&saved.id, saved.speed_limit_bps)
        .await;
    Ok(saved)
}

#[tauri::command]
pub fn delete_queue(db: State<'_, Arc<Database>>, id: String) -> Result<(), String> {
    db.delete_queue(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_settings(db: State<'_, Arc<Database>>) -> Result<HashMap<String, String>, String> {
    db.get_settings().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    db: State<'_, Arc<Database>>,
    manager: State<'_, Arc<DownloadManager>>,
    updates: HashMap<String, String>,
) -> Result<HashMap<String, String>, String> {
    let saved = db.update_settings(updates).map_err(|e| e.to_string())?;

    manager.sync_global_limit(&saved);

    let ui_theme = normalize_ui_theme(
        saved
            .get("ui_theme")
            .map(String::as_str)
            .unwrap_or("ios"),
    );
    let raw_mode = saved
        .get("vibrancy_mode")
        .map(String::as_str)
        .unwrap_or("mica");
    let effective_mode = effective_vibrancy_mode(ui_theme, raw_mode);
    let is_dark = match ui_theme {
        "winamp" => true,
        "winxp" | "win98" => false,
        _ => saved.get("theme").map(|t| t == "dark").unwrap_or(true),
    };

    for (label, window) in app.webview_windows() {
        if label == "main" || label.starts_with("popup-") {
            apply_window_vibrancy(&window, effective_mode, is_dark);
        }
    }

    let _ = app.emit(
        "theme-changed",
        serde_json::json!({
            "ui_theme": ui_theme,
            "theme": saved.get("theme").map(String::as_str).unwrap_or("dark"),
            "vibrancy_mode": raw_mode,
        }),
    );

    Ok(saved)
}

#[tauri::command]
pub fn get_download(
    db: State<'_, Arc<Database>>,
    id: String,
) -> Result<Option<DownloadItem>, String> {
    db.get_download(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_download_file(db: State<'_, Arc<Database>>, id: String) -> Result<(), String> {
    let item = db
        .get_download(&id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Download not found.".to_string())?;
    let full_path = resolve_download_target(&item);
    startup::open_file_native(&full_path)
}

#[tauri::command]
pub fn open_download_folder(db: State<'_, Arc<Database>>, id: String) -> Result<(), String> {
    let item = db
        .get_download(&id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Download not found.".to_string())?;
    let full_path = resolve_download_target(&item);
    let fallback_dir = PathBuf::from(&item.save_path);
    startup::open_folder_native(&full_path, &fallback_dir)
}

#[tauri::command]
pub async fn open_download_popup(
    app: AppHandle,
    db: State<'_, Arc<Database>>,
    id: String,
) -> Result<(), String> {
    let item = db
        .get_download(&id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Download not found.".to_string())?;

    let safe_id: String = id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let label = format!("popup-{safe_id}");

    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    let url_str = format!("index.html?popup={}", url::form_urlencoded::byte_serialize(id.as_bytes()).collect::<String>());
    let title = format!("{} — Instant Download Manager", item.filename);

    let win = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(url_str.into()))
        .title(&title)
        .inner_size(520.0, 390.0)
        .min_inner_size(440.0, 340.0)
        .resizable(true)
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .center()
        .build()
        .map_err(|e| format!("Failed to open progress window: {e}"))?;

    let settings = db.get_settings().unwrap_or_default();
    let ui_theme = normalize_ui_theme(
        settings
            .get("ui_theme")
            .map(String::as_str)
            .unwrap_or("ios"),
    );
    let raw_mode = settings
        .get("vibrancy_mode")
        .map(String::as_str)
        .unwrap_or("mica");
    let effective_mode = effective_vibrancy_mode(ui_theme, raw_mode);
    let is_dark = match ui_theme {
        "winamp" => true,
        "winxp" | "win98" => false,
        _ => settings.get("theme").map(|t| t == "dark").unwrap_or(true),
    };
    let _ = apply_window_vibrancy(&win, effective_mode, is_dark);

    Ok(())
}

#[tauri::command]
pub fn set_popup_always_on_top(window: WebviewWindow, always_on_top: bool) -> Result<(), String> {
    window
        .set_always_on_top(always_on_top)
        .map_err(|e| e.to_string())
}

// --- Phase 4: yt-dlp Setup Wizard commands ---

#[tauri::command]
pub fn detect_video_tools(video: State<'_, Arc<VideoManager>>) -> Result<VideoToolsStatus, String> {
    Ok(video.detect_tools())
}

#[tauri::command]
pub async fn download_ytdlp(video: State<'_, Arc<VideoManager>>) -> Result<VideoToolsStatus, String> {
    video.download_ytdlp().await
}

#[tauri::command]
pub async fn verify_ytdlp(path: String) -> Result<String, String> {
    let p = path.trim().to_string();
    if p.is_empty() {
        return Err("Path cannot be empty.".to_string());
    }
    tokio::task::spawn_blocking(move || VideoManager::probe_tool_version(&p))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn save_ytdlp_path(
    db: State<'_, Arc<Database>>,
    video: State<'_, Arc<VideoManager>>,
    path: String,
) -> Result<VideoToolsStatus, String> {
    let trimmed = path.trim().to_string();
    if !trimmed.is_empty() {
        let p_check = trimmed.clone();
        tokio::task::spawn_blocking(move || VideoManager::probe_tool_version(&p_check))
            .await
            .map_err(|e| e.to_string())??;
    }
    let mut updates = HashMap::new();
    updates.insert("ytdlp_path".to_string(), trimmed);
    db.update_settings(updates).map_err(|e| e.to_string())?;
    Ok(video.detect_tools())
}

// --- Phase 4: Windows Startup commands ---

#[tauri::command]
pub fn get_startup_status(db: State<'_, Arc<Database>>) -> Result<StartupStatus, String> {
    let settings = db.get_settings().unwrap_or_default();
    let start_minimized = settings
        .get("start_minimized_to_tray")
        .map(|v| v == "true")
        .unwrap_or(false);
    let enabled = startup::is_startup_enabled();
    Ok(StartupStatus {
        enabled,
        start_minimized,
    })
}

#[tauri::command]
pub fn set_startup_enabled(
    db: State<'_, Arc<Database>>,
    enabled: bool,
    start_minimized: bool,
) -> Result<StartupStatus, String> {
    startup::set_startup_enabled(enabled, start_minimized)?;
    let mut updates = HashMap::new();
    updates.insert("launch_on_startup".to_string(), enabled.to_string());
    updates.insert(
        "start_minimized_to_tray".to_string(),
        start_minimized.to_string(),
    );
    db.update_settings(updates).map_err(|e| e.to_string())?;
    Ok(StartupStatus {
        enabled,
        start_minimized,
    })
}

#[tauri::command]
pub fn set_window_vibrancy(
    window: WebviewWindow,
    mode: String,
    is_dark: bool,
) -> Result<bool, String> {
    Ok(apply_window_vibrancy(&window, &mode, is_dark))
}

fn resolve_download_target(item: &DownloadItem) -> PathBuf {
    let base = PathBuf::from(&item.save_path).join(&item.filename);
    if base.exists() {
        return base;
    }
    // For single-file torrents whose name matches a nested file inside save_path
    if item.category == "torrents" {
        let dir = PathBuf::from(&item.save_path);
        if dir.exists() {
            return dir;
        }
    }
    base
}

fn is_video_item(item: &DownloadItem) -> bool {
    item.extra_meta_json
        .as_deref()
        .map(|s| s.contains("\"kind\":\"video\""))
        .unwrap_or(false)
}
