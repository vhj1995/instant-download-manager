use crate::db::Database;
use crate::models::{
    DownloadItem, DownloadProgressEvent, DownloadSegment, StartVideoDownloadInput,
    VideoFormatOption, VideoMetadata,
};
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;
use tokio::time::{Duration, Instant};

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

    /// Resolves `yt-dlp` binary path in portable/sidecar locations first, then PATH.
    pub fn resolve_ytdlp_path(&self) -> Option<String> {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join("yt-dlp.exe"));
                candidates.push(dir.join("binaries").join("yt-dlp.exe"));
                candidates.push(dir.join("yt-dlp"));
            }
        }
        if let Ok(app_data) = self.app.path().app_data_dir() {
            candidates.push(app_data.join("yt-dlp.exe"));
            candidates.push(app_data.join("bin").join("yt-dlp.exe"));
        }

        for path in candidates {
            if path.exists() {
                return Some(path.to_string_lossy().to_string());
            }
        }

        // Check PATH by probing `yt-dlp --version`
        let mut cmd = std::process::Command::new("yt-dlp");
        cmd.arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        if cmd.status().map(|s| s.success()).unwrap_or(false) {
            return Some("yt-dlp".to_string());
        }

        None
    }

    pub async fn fetch_formats(&self, url: &str) -> Result<VideoMetadata, String> {
        let bin = self.resolve_ytdlp_path().ok_or_else(|| {
            "yt-dlp was not found. Place yt-dlp.exe next to this app (or add it to PATH) to download videos.".to_string()
        })?;

        let mut cmd = Command::new(&bin);
        cmd.args([
            "--dump-single-json",
            "--no-playlist",
            "--no-warnings",
            "--skip-download",
            url.trim(),
        ])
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

        let title = json
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Video Download")
            .to_string();
        let uploader = json
            .get("uploader")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let duration_secs = json
            .get("duration")
            .and_then(|v| v.as_f64())
            .map(|d| d.max(0.0).round() as u64);
        let thumbnail = json
            .get("thumbnail")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        let mut formats: Vec<VideoFormatOption> = vec![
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
        ];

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

        let meta_json = serde_json::json!({
            "kind": "video",
            "format_id": input.format_id,
            "ext": ext,
            "is_audio_only": input.is_audio_only,
        })
        .to_string();

        let item = self
            .db
            .create_download(crate::models::CreateDownloadInput {
                url: input.url.clone(),
                filename: filename.clone(),
                save_path: input.save_path.clone(),
                category: "videos".to_string(),
                queue_id: input.queue_id.clone(),
                max_connections: 1,
                speed_limit_bps: Some(0),
                total_size: Some(0),
                start_immediately: true,
                custom_headers: None,
                extra_meta_json: Some(meta_json),
            })
            .map_err(|e| e.to_string())?;

        self.spawn_video_process(bin, item.clone(), input.format_id, input.is_audio_only)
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

        let (format_id, is_audio_only) = item
            .extra_meta_json
            .as_deref()
            .and_then(|s| serde_json::from_str::<Value>(s).ok())
            .map(|v| {
                (
                    v.get("format_id")
                        .and_then(|x| x.as_str())
                        .unwrap_or("bestvideo[ext=mp4]+bestaudio[ext=m4a]/best")
                        .to_string(),
                    v.get("is_audio_only")
                        .and_then(|x| x.as_bool())
                        .unwrap_or(false),
                )
            })
            .unwrap_or_else(|| {
                (
                    "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best".to_string(),
                    false,
                )
            });

        self.spawn_video_process(bin, item, format_id, is_audio_only)
            .await
    }

    async fn spawn_video_process(
        self: &Arc<Self>,
        bin: String,
        item: DownloadItem,
        format_id: String,
        is_audio_only: bool,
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
            cmd.arg("--extract-audio").arg("--audio-format").arg("m4a");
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
