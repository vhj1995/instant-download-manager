use crate::db::Database;
use crate::models::{
    DownloadItem, DownloadProgressEvent, DownloadSegment, StartVideoDownloadInput,
    VideoFormatOption, VideoMetadata, VideoToolsStatus, YtDlpDownloadProgress,
};
use futures_util::StreamExt;
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;
use tokio::time::{Duration, Instant};

#[cfg(target_os = "windows")]
const YTDLP_RELEASE_URL: &str =
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";
#[cfg(not(target_os = "windows"))]
const YTDLP_RELEASE_URL: &str =
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp";

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct VideoTask {
    kill_tx: tokio::sync::oneshot::Sender<()>,
}

pub struct VideoManager {
    app: AppHandle,
    db: Arc<Database>,
    active: Mutex<HashMap<String, VideoTask>>,
}

impl VideoManager {
    pub fn new(app: AppHandle, db: Arc<Database>) -> Arc<Self> {
        Arc::new(Self {
            app,
            db,
            active: Mutex::new(HashMap::new()),
        })
    }

    /// Returns the managed binary directory where downloaded `yt-dlp.exe` is stored.
    pub fn get_managed_bin_dir(&self) -> PathBuf {
        if self.db.portable {
            if let Ok(exe) = std::env::current_exe() {
                if let Some(dir) = exe.parent() {
                    return dir.join("data").join("bin");
                }
            }
        }
        self.app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join("bin")
    }

    /// Resolves `yt-dlp` binary path along with its source (`settings`, `bundled`, `appdata`, `path`).
    pub fn resolve_ytdlp_with_source(&self) -> Option<(String, String)> {
        // 1. User-configured path from SQLite settings
        if let Ok(settings) = self.db.get_settings() {
            if let Some(saved) = settings.get("ytdlp_path").map(|s| s.trim()).filter(|s| !s.is_empty()) {
                if saved.eq_ignore_ascii_case("yt-dlp") || saved.eq_ignore_ascii_case("yt-dlp.exe") {
                    if Self::probe_tool_version(saved).is_ok() {
                        return Some((saved.to_string(), "path".to_string()));
                    }
                } else if PathBuf::from(saved).exists() {
                    return Some((saved.to_string(), "settings".to_string()));
                }
            }
        }

        // 2. Sidecar / bundled next to executable
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                for p in [
                    dir.join("yt-dlp.exe"),
                    dir.join("binaries").join("yt-dlp.exe"),
                    dir.join("bin").join("yt-dlp.exe"),
                    dir.join("data").join("bin").join("yt-dlp.exe"),
                    dir.join("yt-dlp"),
                ] {
                    if p.exists() {
                        return Some((p.to_string_lossy().to_string(), "bundled".to_string()));
                    }
                }
            }
        }

        // 3. Managed app data directory
        if let Ok(app_data) = self.app.path().app_data_dir() {
            for p in [app_data.join("bin").join("yt-dlp.exe"), app_data.join("yt-dlp.exe"), app_data.join("bin").join("yt-dlp")] {
                if p.exists() {
                    return Some((p.to_string_lossy().to_string(), "appdata".to_string()));
                }
            }
        }

        // 4. PATH fallback
        if Self::probe_tool_version("yt-dlp").is_ok() {
            return Some(("yt-dlp".to_string(), "path".to_string()));
        }

        None
    }

    /// Resolves `yt-dlp` binary path in saved settings, sidecar, app data, or PATH.
    pub fn resolve_ytdlp_path(&self) -> Option<String> {
        self.resolve_ytdlp_with_source().map(|(p, _)| p)
    }

    /// Resolves optional `ffmpeg` binary path in sidecar, app data, or PATH.
    pub fn resolve_ffmpeg_path(&self) -> Option<String> {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                for p in [
                    dir.join("ffmpeg.exe"),
                    dir.join("binaries").join("ffmpeg.exe"),
                    dir.join("bin").join("ffmpeg.exe"),
                    dir.join("data").join("bin").join("ffmpeg.exe"),
                    dir.join("ffmpeg"),
                ] {
                    if p.exists() {
                        return Some(p.to_string_lossy().to_string());
                    }
                }
            }
        }
        if let Ok(app_data) = self.app.path().app_data_dir() {
            for p in [app_data.join("bin").join("ffmpeg.exe"), app_data.join("ffmpeg.exe"), app_data.join("bin").join("ffmpeg")] {
                if p.exists() {
                    return Some(p.to_string_lossy().to_string());
                }
            }
        }
        if Self::probe_tool_version_arg("ffmpeg", "-version").is_ok() {
            return Some("ffmpeg".to_string());
        }
        None
    }

    pub fn probe_tool_version(path: &str) -> Result<String, String> {
        Self::probe_tool_version_arg(path, "--version")
    }

    fn probe_tool_version_arg(path: &str, arg: &str) -> Result<String, String> {
        let mut cmd = std::process::Command::new(path);
        cmd.arg(arg).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let out = cmd.output().map_err(|e| format!("Failed to run {path}: {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(format!(
                "Verification failed (exit {:?}): {}",
                out.status.code(),
                err.trim()
            ));
        }
        let stdout = String::from_utf8_lossy(&out.stdout);
        let first = stdout.lines().next().unwrap_or("").trim().to_string();
        if first.is_empty() {
            Ok("Detected".to_string())
        } else {
            Ok(first)
        }
    }

    pub fn detect_tools(&self) -> VideoToolsStatus {
        let managed_bin_dir = self.get_managed_bin_dir().to_string_lossy().to_string();
        let (ytdlp_path, ytdlp_source, ytdlp_version) = match self.resolve_ytdlp_with_source() {
            Some((p, src)) => {
                let ver = Self::probe_tool_version(&p).ok();
                (Some(p), Some(src), ver)
            }
            None => (None, None, None),
        };
        let (ffmpeg_path, ffmpeg_version) = match self.resolve_ffmpeg_path() {
            Some(p) => {
                let ver = Self::probe_tool_version_arg(&p, "-version").ok();
                (Some(p), ver)
            }
            None => (None, None),
        };

        VideoToolsStatus {
            ytdlp_path,
            ytdlp_version,
            ytdlp_source,
            ffmpeg_path,
            ffmpeg_version,
            managed_bin_dir,
        }
    }

    /// Downloads the latest official `yt-dlp` release from GitHub into the managed bin directory,
    /// verifies it with `--version`, and persists the path in SQLite settings.
    pub async fn download_ytdlp(&self) -> Result<VideoToolsStatus, String> {
        let bin_dir = self.get_managed_bin_dir();
        tokio::fs::create_dir_all(&bin_dir)
            .await
            .map_err(|e| format!("Failed to create bin folder: {e}"))?;

        #[cfg(target_os = "windows")]
        let target_name = "yt-dlp.exe";
        #[cfg(not(target_os = "windows"))]
        let target_name = "yt-dlp";

        let final_path = bin_dir.join(target_name);
        let part_path = bin_dir.join(format!("{target_name}.part"));

        let emit = |stage: &str, dl: u64, total: u64, msg: String| {
            let pct = if total > 0 {
                ((dl as f64 / total as f64) * 100.0).min(100.0)
            } else {
                0.0
            };
            let _ = self.app.emit(
                "ytdlp-download-progress",
                &YtDlpDownloadProgress {
                    stage: stage.to_string(),
                    downloaded_bytes: dl,
                    total_bytes: total,
                    percent: pct,
                    message: msg,
                },
            );
        };

        emit("starting", 0, 0, "Connecting to GitHub Releases…".to_string());

        let client = reqwest::Client::builder()
            .user_agent("InstantDownloadManagerFree/0.3")
            .redirect(reqwest::redirect::Policy::limited(10))
            .build()
            .map_err(|e| format!("HTTP client error: {e}"))?;

        let resp = client
            .get(YTDLP_RELEASE_URL)
            .send()
            .await
            .map_err(|e| {
                emit("error", 0, 0, format!("Download failed: {e}"));
                format!("Failed to download yt-dlp: {e}")
            })?;

        if !resp.status().is_success() {
            let msg = format!("GitHub returned HTTP {}", resp.status().as_u16());
            emit("error", 0, 0, msg.clone());
            return Err(msg);
        }

        let total = resp.content_length().unwrap_or(0);
        let mut file = tokio::fs::File::create(&part_path)
            .await
            .map_err(|e| format!("Failed to create temporary file: {e}"))?;

        let mut stream = resp.bytes_stream();
        let mut downloaded = 0u64;
        let mut last_emit = Instant::now() - Duration::from_millis(200);

        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.map_err(|e| {
                let msg = format!("Stream error while downloading yt-dlp: {e}");
                emit("error", downloaded, total, msg.clone());
                msg
            })?;
            file.write_all(&chunk)
                .await
                .map_err(|e| format!("Failed to write yt-dlp binary: {e}"))?;
            downloaded = downloaded.saturating_add(chunk.len() as u64);

            if last_emit.elapsed() >= Duration::from_millis(120) || (total > 0 && downloaded >= total) {
                last_emit = Instant::now();
                emit(
                    "downloading",
                    downloaded,
                    total,
                    "Downloading yt-dlp from GitHub…".to_string(),
                );
            }
        }

        file.flush().await.map_err(|e| e.to_string())?;
        drop(file);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Ok(meta) = std::fs::metadata(&part_path) {
                let mut perms = meta.permissions();
                perms.set_mode(0o755);
                let _ = std::fs::set_permissions(&part_path, perms);
            }
        }

        if final_path.exists() {
            let _ = tokio::fs::remove_file(&final_path).await;
        }
        tokio::fs::rename(&part_path, &final_path)
            .await
            .map_err(|e| format!("Failed to finalize yt-dlp binary: {e}"))?;

        emit("verifying", downloaded, total, "Verifying yt-dlp --version…".to_string());

        let path_str = final_path.to_string_lossy().to_string();
        let ver = tokio::task::spawn_blocking({
            let p = path_str.clone();
            move || Self::probe_tool_version(&p)
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| {
            emit("error", downloaded, total, e.clone());
            e
        })?;

        let mut updates = HashMap::new();
        updates.insert("ytdlp_path".to_string(), path_str);
        let _ = self.db.update_settings(updates);

        emit("done", downloaded, total, format!("Verified yt-dlp {ver}"));

        Ok(self.detect_tools())
    }

    fn resolve_cookies_path(&self, url: &str, explicit: Option<&str>) -> Option<String> {
        if let Some(p) = explicit.map(str::trim).filter(|s| !s.is_empty()) {
            if PathBuf::from(p).exists() {
                return Some(p.to_string());
            }
        }
        if url.to_lowercase().contains("instagram.com") {
            if let Ok(settings) = self.db.get_settings() {
                if let Some(saved) = settings
                    .get("instagram_cookies_path")
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                {
                    if PathBuf::from(saved).exists() {
                        return Some(saved.to_string());
                    }
                }
            }
        }
        None
    }

    pub async fn fetch_formats(
        &self,
        url: &str,
        cookies_path: Option<&str>,
    ) -> Result<VideoMetadata, String> {
        let bin = self.resolve_ytdlp_path().ok_or_else(|| {
            "yt-dlp was not found. Use the Setup Wizard to download or locate yt-dlp.exe.".to_string()
        })?;

        let mut cmd = Command::new(&bin);
        cmd.args([
            "--dump-single-json",
            "--no-playlist",
            "--no-warnings",
            "--skip-download",
        ]);

        if let Some(cookies) = self.resolve_cookies_path(url, cookies_path) {
            cmd.arg("--cookies").arg(cookies);
        }

        cmd.arg(url.trim())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(target_os = "windows")]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let output = cmd
            .output()
            .await
            .map_err(|e| format!("Failed to launch yt-dlp: {e}"))?;

        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            let msg = err.lines().last().unwrap_or("Unknown yt-dlp error");
            return Err(format!("yt-dlp error: {msg}"));
        }

        let json: Value = serde_json::from_slice(&output.stdout)
            .map_err(|e| format!("Failed to parse yt-dlp metadata: {e}"))?;

        let is_instagram = url.to_lowercase().contains("instagram.com");
        let title = json
            .get("title")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .or_else(|| json.get("description").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()))
            .map(|s| {
                let first_line = s.lines().next().unwrap_or(s).trim();
                if first_line.chars().count() > 90 {
                    format!("{}…", first_line.chars().take(89).collect::<String>())
                } else {
                    first_line.to_string()
                }
            })
            .unwrap_or_else(|| {
                if is_instagram {
                    "Instagram Reel".to_string()
                } else {
                    "Video Download".to_string()
                }
            });
        let uploader = json
            .get("uploader_id")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .or_else(|| json.get("uploader").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()))
            .or_else(|| json.get("channel").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()))
            .map(|s| s.to_string());
        let duration_secs = json
            .get("duration")
            .and_then(|v| v.as_f64())
            .map(|d| d.max(0.0).round() as u64);
        let thumbnail = json
            .get("thumbnail")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        let mut formats: Vec<VideoFormatOption> = if is_instagram {
            vec![
                VideoFormatOption {
                    format_id: "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best".to_string(),
                    label: "Best MP4 (Video + Audio)".to_string(),
                    ext: "mp4".to_string(),
                    resolution: "Best".to_string(),
                    filesize: None,
                    is_audio_only: false,
                    note: Some("Highest quality Reel with sound".to_string()),
                },
                VideoFormatOption {
                    format_id: "bestaudio/best".to_string(),
                    label: "Audio Only (MP3)".to_string(),
                    ext: "mp3".to_string(),
                    resolution: "Audio".to_string(),
                    filesize: None,
                    is_audio_only: true,
                    note: Some("Extracts audio track as MP3".to_string()),
                },
            ]
        } else {
            vec![
                VideoFormatOption {
                    format_id: "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best".to_string(),
                    label: "Best Quality (MP4)".to_string(),
                    ext: "mp4".to_string(),
                    resolution: "Best".to_string(),
                    filesize: None,
                    is_audio_only: false,
                    note: Some("Auto-merges highest video + audio".to_string()),
                },
                VideoFormatOption {
                    format_id: "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/best[height<=1080]".to_string(),
                    label: "1080p Full HD (MP4)".to_string(),
                    ext: "mp4".to_string(),
                    resolution: "1080p".to_string(),
                    filesize: None,
                    is_audio_only: false,
                    note: Some("Recommended balanced quality".to_string()),
                },
                VideoFormatOption {
                    format_id: "bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]/best[height<=720]".to_string(),
                    label: "720p HD (MP4)".to_string(),
                    ext: "mp4".to_string(),
                    resolution: "720p".to_string(),
                    filesize: None,
                    is_audio_only: false,
                    note: None,
                },
                VideoFormatOption {
                    format_id: "bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/best[height<=480][ext=mp4]/best[height<=480]".to_string(),
                    label: "480p SD (MP4)".to_string(),
                    ext: "mp4".to_string(),
                    resolution: "480p".to_string(),
                    filesize: None,
                    is_audio_only: false,
                    note: None,
                },
                VideoFormatOption {
                    format_id: "bestaudio[ext=m4a]/bestaudio".to_string(),
                    label: "Audio Only (M4A)".to_string(),
                    ext: "m4a".to_string(),
                    resolution: "Audio".to_string(),
                    filesize: None,
                    is_audio_only: true,
                    note: Some("No video track".to_string()),
                },
                VideoFormatOption {
                    format_id: "bestaudio/best".to_string(),
                    label: "Audio Only (MP3)".to_string(),
                    ext: "mp3".to_string(),
                    resolution: "Audio".to_string(),
                    filesize: None,
                    is_audio_only: true,
                    note: Some("Extracts audio track as MP3".to_string()),
                },
            ]
        };

        // Append top distinct real formats exposed by yt-dlp
        if let Some(arr) = json.get("formats").and_then(|v| v.as_array()) {
            let mut seen_res = std::collections::HashSet::new();
            for f in arr.iter().rev() {
                let Some(fid) = f.get("format_id").and_then(|v| v.as_str()) else {
                    continue;
                };
                let ext = f.get("ext").and_then(|v| v.as_str()).unwrap_or("mp4");
                let vcodec = f.get("vcodec").and_then(|v| v.as_str()).unwrap_or("none");
                let acodec = f.get("acodec").and_then(|v| v.as_str()).unwrap_or("none");
                let height = f.get("height").and_then(|v| v.as_u64());
                let filesize = f
                    .get("filesize")
                    .or_else(|| f.get("filesize_approx"))
                    .and_then(|v| v.as_u64());
                let note = f
                    .get("format_note")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());

                if vcodec != "none" && acodec != "none" {
                    if let Some(h) = height {
                        let key = format!("{h}p-{ext}");
                        if seen_res.insert(key) && seen_res.len() <= 5 {
                            formats.push(VideoFormatOption {
                                format_id: fid.to_string(),
                                label: format!("{h}p Direct ({})", ext.to_uppercase()),
                                ext: ext.to_string(),
                                resolution: format!("{h}p"),
                                filesize,
                                is_audio_only: false,
                                note,
                            });
                        }
                    }
                }
            }
        }

        Ok(VideoMetadata {
            url: url.trim().to_string(),
            title,
            uploader,
            duration_secs,
            thumbnail,
            formats,
        })
    }

    pub async fn start_video_download(
        self: &Arc<Self>,
        input: StartVideoDownloadInput,
    ) -> Result<DownloadItem, String> {
        let bin = self.resolve_ytdlp_path().ok_or_else(|| {
            "yt-dlp was not found. Place yt-dlp.exe beside this app or install it to PATH.".to_string()
        })?;

        let safe_title = sanitize_filename(&input.title);
        let ext = input.ext.trim().trim_start_matches('.');
        let filename = if safe_title.to_lowercase().ends_with(&format!(".{}", ext.to_lowercase())) {
            safe_title
        } else {
            format!("{safe_title}.{ext}")
        };

        let category = input
            .category
            .filter(|c| !c.trim().is_empty())
            .unwrap_or_else(|| {
                if input.url.to_lowercase().contains("instagram.com") {
                    "instagram".to_string()
                } else {
                    "videos".to_string()
                }
            });

        let cookies_path = self.resolve_cookies_path(&input.url, input.cookies_path.as_deref());

        let meta_json = serde_json::json!({
            "kind": "video",
            "format_id": input.format_id,
            "ext": ext,
            "is_audio_only": input.is_audio_only,
            "cookies_path": cookies_path,
        })
        .to_string();

        let item = self
            .db
            .create_download(crate::models::CreateDownloadInput {
                url: input.url.clone(),
                filename: filename.clone(),
                save_path: input.save_path.clone(),
                category,
                queue_id: input.queue_id.clone(),
                max_connections: 1,
                speed_limit_bps: Some(0),
                total_size: Some(0),
                start_immediately: true,
                custom_headers: None,
                extra_meta_json: Some(meta_json),
            })
            .map_err(|e| e.to_string())?;

        self.spawn_video_process(
            bin,
            item.clone(),
            input.format_id,
            ext.to_string(),
            input.is_audio_only,
            cookies_path,
        )
        .await?;

        self.db
            .get_download(&item.id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Video record missing.".to_string())
    }

    pub async fn resume_video_download(self: &Arc<Self>, id: &str) -> Result<(), String> {
        let item = self
            .db
            .get_download(id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Download not found.".to_string())?;

        let bin = self.resolve_ytdlp_path().ok_or_else(|| {
            "yt-dlp was not found. Place yt-dlp.exe beside this app or install it to PATH.".to_string()
        })?;

        let (format_id, ext, is_audio_only, stored_cookies) = item
            .extra_meta_json
            .as_deref()
            .and_then(|s| serde_json::from_str::<Value>(s).ok())
            .map(|v| {
                (
                    v.get("format_id")
                        .and_then(|x| x.as_str())
                        .unwrap_or("bestvideo[ext=mp4]+bestaudio[ext=m4a]/best")
                        .to_string(),
                    v.get("ext")
                        .and_then(|x| x.as_str())
                        .unwrap_or("mp4")
                        .to_string(),
                    v.get("is_audio_only")
                        .and_then(|x| x.as_bool())
                        .unwrap_or(false),
                    v.get("cookies_path")
                        .and_then(|x| x.as_str())
                        .map(|s| s.to_string()),
                )
            })
            .unwrap_or_else(|| {
                (
                    "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best".to_string(),
                    "mp4".to_string(),
                    false,
                    None,
                )
            });

        let cookies_path = self.resolve_cookies_path(&item.url, stored_cookies.as_deref());
        self.spawn_video_process(bin, item, format_id, ext, is_audio_only, cookies_path)
            .await
    }

    async fn spawn_video_process(
        self: &Arc<Self>,
        bin: String,
        item: DownloadItem,
        format_id: String,
        ext: String,
        is_audio_only: bool,
        cookies_path: Option<String>,
    ) -> Result<(), String> {
        let id = item.id.clone();
        let output_template = PathBuf::from(&item.save_path)
            .join(&item.filename)
            .to_string_lossy()
            .to_string();

        let _ = tokio::fs::create_dir_all(&item.save_path).await;

        let mut cmd = Command::new(&bin);
        cmd.arg("--no-playlist")
            .arg("--no-warnings")
            .arg("--newline")
            .arg("--continue")
            .arg("--progress")
            .arg("--progress-template")
            .arg("download:IDM_PROG|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s")
            .arg("-f")
            .arg(&format_id)
            .arg("-o")
            .arg(&output_template);

        if is_audio_only {
            let audio_fmt = if ext.eq_ignore_ascii_case("mp3") {
                "mp3"
            } else {
                "m4a"
            };
            cmd.arg("--extract-audio").arg("--audio-format").arg(audio_fmt);
        }

        if let Some(cookies) = cookies_path {
            cmd.arg("--cookies").arg(cookies);
        }

        if let Some(ffmpeg) = self.resolve_ffmpeg_path() {
            if ffmpeg != "ffmpeg" {
                if let Some(parent) = PathBuf::from(ffmpeg).parent() {
                    cmd.arg("--ffmpeg-location").arg(parent);
                }
            }
        }

        cmd.arg(&item.url)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        #[cfg(target_os = "windows")]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child: Child = cmd
            .spawn()
            .map_err(|e| format!("Failed to start yt-dlp: {e}"))?;

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let (kill_tx, mut kill_rx) = tokio::sync::oneshot::channel::<()>();

        {
            let mut active = self.active.lock().await;
            if let Some(old) = active.insert(id.clone(), VideoTask { kill_tx }) {
                let _ = old.kill_tx.send(());
            }
        }

        let _ = self.db.set_download_status(&id, "downloading", None);
        self.emit_progress(&item, item.downloaded_size, item.total_size, 0, None, "downloading", None);

        let manager = Arc::clone(self);
        tokio::spawn(async move {
            let mut last_emit = Instant::now() - Duration::from_millis(300);
            let mut last_dl = item.downloaded_size;
            let mut last_total = item.total_size;
            let mut was_cancelled = false;
            let mut last_err = String::new();

            let mut stdout_lines = stdout.map(|s| BufReader::new(s).lines());
            let mut stderr_lines = stderr.map(|s| BufReader::new(s).lines());

            let exit_status = loop {
                tokio::select! {
                    _ = &mut kill_rx => {
                        was_cancelled = true;
                        let _ = child.kill().await;
                        break child.wait().await.ok();
                    }
                    line = async {
                        match stdout_lines.as_mut() {
                            Some(reader) => reader.next_line().await.ok().flatten(),
                            None => std::future::pending().await,
                        }
                    } => {
                        if let Some(text) = line {
                            if let Some(parsed) = parse_ytdlp_progress(&text) {
                                last_dl = parsed.0;
                                if parsed.1 > 0 {
                                    last_total = parsed.1;
                                }
                                if last_emit.elapsed() >= Duration::from_millis(250) {
                                    last_emit = Instant::now();
                                    manager.emit_progress(
                                        &item,
                                        last_dl,
                                        last_total,
                                        parsed.2,
                                        parsed.3,
                                        "downloading",
                                        None,
                                    );
                                    let segs = single_segment_json(last_dl, last_total, parsed.2, "active");
                                    let _ = manager.db.save_download_state(
                                        &id,
                                        last_dl,
                                        last_total,
                                        "downloading",
                                        &segs,
                                        parsed.2,
                                        None,
                                    );
                                }
                            }
                        } else {
                            break child.wait().await.ok();
                        }
                    }
                    err_line = async {
                        match stderr_lines.as_mut() {
                            Some(reader) => reader.next_line().await.ok().flatten(),
                            None => std::future::pending().await,
                        }
                    } => {
                        if let Some(text) = err_line {
                            if !text.trim().is_empty() {
                                last_err = text.trim().to_string();
                            }
                        } else {
                            stderr_lines = None;
                        }
                    }
                }
            };

            {
                let mut active = manager.active.lock().await;
                active.remove(&id);
            }

            if was_cancelled {
                let segs = single_segment_json(last_dl, last_total, 0, "paused");
                let _ = manager
                    .db
                    .save_download_state(&id, last_dl, last_total, "paused", &segs, 0, None);
                manager.emit_progress(&item, last_dl, last_total, 0, None, "paused", None);
            } else if exit_status.map(|s| s.success()).unwrap_or(false) {
                let final_size = if last_total > 0 { last_total } else { last_dl };
                let segs = single_segment_json(final_size, final_size, 0, "completed");
                let _ = manager.db.save_download_state(
                    &id,
                    final_size,
                    final_size,
                    "completed",
                    &segs,
                    0,
                    None,
                );
                manager.emit_progress(
                    &item,
                    final_size,
                    final_size,
                    0,
                    Some(0),
                    "completed",
                    None,
                );
                let _ = manager
                    .app
                    .notification()
                    .builder()
                    .title("Video download complete")
                    .body(format!("{} finished downloading.", item.filename))
                    .show();
            } else {
                let msg = if last_err.is_empty() {
                    "yt-dlp exited with an error.".to_string()
                } else {
                    last_err
                };
                let segs = single_segment_json(last_dl, last_total, 0, "error");
                let _ = manager.db.save_download_state(
                    &id,
                    last_dl,
                    last_total,
                    "error",
                    &segs,
                    0,
                    Some(&msg),
                );
                manager.emit_progress(&item, last_dl, last_total, 0, None, "error", Some(msg.clone()));
                let _ = manager
                    .app
                    .notification()
                    .builder()
                    .title("Video download failed")
                    .body(format!("{}: {}", item.filename, msg))
                    .show();
            }
        });

        Ok(())
    }

    pub async fn pause(&self, id: &str) -> bool {
        let task = {
            let mut active = self.active.lock().await;
            active.remove(id)
        };
        if let Some(t) = task {
            let _ = t.kill_tx.send(());
            return true;
        }
        false
    }

    pub async fn is_active(&self, id: &str) -> bool {
        self.active.lock().await.contains_key(id)
    }

    /// Cleanly terminates all running `yt-dlp` subprocesses so none remain orphaned on exit.
    pub async fn shutdown_all(&self) {
        let tasks: Vec<VideoTask> = {
            let mut active = self.active.lock().await;
            active.drain().map(|(_, v)| v).collect()
        };
        for t in tasks {
            let _ = t.kill_tx.send(());
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn emit_progress(
        &self,
        item: &DownloadItem,
        downloaded: u64,
        total: u64,
        speed_bps: u64,
        eta_secs: Option<u64>,
        status: &str,
        error_message: Option<String>,
    ) {
        let seg_status = match status {
            "downloading" => "active",
            "completed" => "completed",
            "error" => "error",
            _ => "paused",
        };
        let event = DownloadProgressEvent {
            id: item.id.clone(),
            downloaded_size: downloaded,
            total_size: total,
            speed_bps,
            eta_secs,
            status: status.to_string(),
            segments: vec![DownloadSegment {
                index: 0,
                start: 0,
                end: total,
                downloaded,
                speed_bps,
                status: seg_status.to_string(),
            }],
            supports_ranges: false,
            filename: item.filename.clone(),
            error_message,
            extra_meta_json: item.extra_meta_json.clone(),
        };
        let _ = self.app.emit("download-progress", &event);
    }
}

fn parse_ytdlp_progress(line: &str) -> Option<(u64, u64, u64, Option<u64>)> {
    let payload = line.trim().strip_prefix("IDM_PROG|")?;
    let parts: Vec<&str> = payload.split('|').collect();
    if parts.len() < 5 {
        return None;
    }
    let dl = parts[0].parse::<f64>().ok().unwrap_or(0.0).max(0.0) as u64;
    let total_exact = parts[1].parse::<f64>().ok().unwrap_or(0.0).max(0.0) as u64;
    let total_est = parts[2].parse::<f64>().ok().unwrap_or(0.0).max(0.0) as u64;
    let total = if total_exact > 0 { total_exact } else { total_est };
    let speed = parts[3].parse::<f64>().ok().unwrap_or(0.0).max(0.0) as u64;
    let eta = parts[4].parse::<f64>().ok().map(|e| e.max(0.0).round() as u64);
    Some((dl, total, speed, eta))
}

fn single_segment_json(downloaded: u64, total: u64, speed: u64, status: &str) -> String {
    let seg = vec![DownloadSegment {
        index: 0,
        start: 0,
        end: total,
        downloaded,
        speed_bps: speed,
        status: status.to_string(),
    }];
    serde_json::to_string(&seg).unwrap_or_else(|_| "[]".into())
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .trim()
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    if cleaned.is_empty() {
        "video-download".to_string()
    } else {
        cleaned
    }
}
