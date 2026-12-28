use crate::db::Database;
use crate::models::ClipboardUrlEvent;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tokio::time::Duration;
use url::Url;

const DOWNLOAD_EXTENSIONS: &[&str] = &[
    "zip", "rar", "7z", "tar", "gz", "xz", "bz2", "iso", "img", "exe", "msi", "dmg", "pkg", "deb",
    "rpm", "appimage", "apk", "pdf", "mp4", "mkv", "webm", "mov", "avi", "mp3", "flac", "wav",
    "m4a", "ogg", "aac", "bin", "torrent",
];

/// Background clipboard watcher polling every 600ms (even while minimized to tray).
/// Gracefully retries when the Windows clipboard is temporarily locked (`OpenClipboard` failures)
/// and deduplicates consecutive identical copies so prompts never spam.
pub fn spawn_clipboard_monitor(app: AppHandle, db: Arc<Database>) {
    tauri::async_runtime::spawn(async move {
        let mut last_seen = String::new();
        let mut interval = tokio::time::interval(Duration::from_millis(600));

        // Seed initial clipboard text so we don't pop a prompt right at launch
        if let Ok(initial) = app.clipboard().read_text() {
            last_seen = initial.trim().to_string();
        }

        loop {
            interval.tick().await;

            let enabled = db
                .get_settings()
                .ok()
                .and_then(|s| s.get("clipboard_monitor_enabled").cloned())
                .map(|v| v != "false")
                .unwrap_or(true);

            if !enabled {
                continue;
            }

            // On Windows, `read_text()` can transiently fail if another app holds OpenClipboard;
            // silently retry on the next tick without resetting `last_seen`.
            let Ok(text) = app.clipboard().read_text() else {
                continue;
            };
            let trimmed = text.trim();
            if trimmed.is_empty() || trimmed == last_seen || trimmed.len() > 2048 {
                continue;
            }
            last_seen = trimmed.to_string();

            if let Some(event) = detect_download_url(trimmed) {
                let already_saved =
                    event.category != "instagram" && db.has_url(&event.url).unwrap_or(false);
                if !already_saved {
                    // Restore/focus main window so minimized-to-tray captures are never missed
                    crate::tray::show_main_window(&app);
                    let _ = app.emit("clipboard-url-detected", &event);
                }
            }
        }
    });
}

fn detect_download_url(text: &str) -> Option<ClipboardUrlEvent> {
    let lower = text.to_lowercase();
    if lower.starts_with("magnet:?xt=") {
        return Some(ClipboardUrlEvent {
            url: text.to_string(),
            filename: extract_magnet_name(text).unwrap_or_else(|| "torrent-download".into()),
            category: "torrents".to_string(),
        });
    }

    let parsed = Url::parse(text).ok()?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return None;
    }

    let host = parsed.host_str()?.to_lowercase();
    let path_lower = parsed.path().to_lowercase();

    // Instagram Reels / Posts -> route straight to the Instagram Reels tab
    let is_instagram_reel = host.contains("instagram.com")
        && (path_lower.contains("/reel/")
            || path_lower.contains("/reels/")
            || path_lower.contains("/p/"));
    if is_instagram_reel {
        let slug = parsed
            .path_segments()
            .and_then(|segs| segs.filter(|s| !s.is_empty()).nth(1))
            .unwrap_or("reel");
        return Some(ClipboardUrlEvent {
            url: text.to_string(),
            filename: format!("instagram-{slug}.mp4"),
            category: "instagram".to_string(),
        });
    }

    let is_video_site = host.contains("youtube.com")
        || host.contains("youtu.be")
        || host.contains("vimeo.com")
        || host.contains("dailymotion.com")
        || host.contains("tiktok.com")
        || host.contains("twitch.tv")
        || host.contains("soundcloud.com")
        || ((host.contains("x.com") || host.contains("twitter.com"))
            && path_lower.contains("/status/"));

    let last_segment = parsed
        .path_segments()
        .and_then(|mut segs| segs.rfind(|s| !s.is_empty()))
        .unwrap_or("");
    let ext = last_segment
        .rsplit('.')
        .next()
        .map(|e| e.to_lowercase())
        .unwrap_or_default();

    let has_download_ext =
        last_segment.contains('.') && DOWNLOAD_EXTENSIONS.contains(&ext.as_str());

    if !has_download_ext && !is_video_site {
        return None;
    }

    let category = if ext == "torrent" {
        "torrents"
    } else if is_video_site || matches!(ext.as_str(), "mp4" | "mkv" | "webm" | "mov" | "avi") {
        "videos"
    } else {
        "general"
    };

    let filename = if !last_segment.is_empty() && last_segment.contains('.') {
        last_segment.replace("%20", " ")
    } else if is_video_site {
        "video-download.mp4".to_string()
    } else {
        "download.bin".to_string()
    };

    Some(ClipboardUrlEvent {
        url: text.to_string(),
        filename,
        category: category.to_string(),
    })
}

fn extract_magnet_name(magnet: &str) -> Option<String> {
    let query = magnet.split('?').nth(1)?;
    for pair in query.split('&') {
        if let Some(val) = pair.strip_prefix("dn=") {
            let decoded = url::form_urlencoded::parse(format!("x={val}").as_bytes())
                .next()
                .map(|(_, v)| v.into_owned())
                .unwrap_or_else(|| val.replace('+', " ").replace("%20", " "));
            if !decoded.trim().is_empty() {
                return Some(decoded);
            }
        }
    }
    None
}
