use crate::db::Database;
use crate::engine::DownloadManager;
use crate::models::{BridgeConfig, CreateDownloadInput};
use crate::torrent::TorrentManager;
use serde::Deserialize;
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use uuid::Uuid;

/// Fixed deterministic localhost port list shared with the Chrome/Edge extension.
pub const BRIDGE_PORTS: &[u16] = &[17835, 17836, 17837, 17838];
pub const DEFAULT_BRIDGE_PORT: u16 = BRIDGE_PORTS[0];
const MAX_BODY_BYTES: usize = 1024 * 1024; // 1 MiB safety cap
const FALLBACK_TTL: Duration = Duration::from_secs(60);

pub struct BridgeState {
    active_port: AtomicU16,
    fallback_urls: Mutex<VecDeque<(String, Instant)>>,
}

impl BridgeState {
    pub fn new() -> Self {
        Self {
            active_port: AtomicU16::new(0),
            fallback_urls: Mutex::new(VecDeque::new()),
        }
    }

    pub fn set_active_port(&self, port: u16) {
        self.active_port.store(port, Ordering::Relaxed);
    }

    pub fn active_port(&self) -> u16 {
        let p = self.active_port.load(Ordering::Relaxed);
        if p == 0 {
            DEFAULT_BRIDGE_PORT
        } else {
            p
        }
    }

    pub fn queue_fallback_url(&self, url: String) {
        let trimmed = url.trim().to_string();
        if trimmed.is_empty() {
            return;
        }
        let now = Instant::now();
        let mut queue = self.fallback_urls.lock().unwrap();
        // Prune expired entries first
        while let Some((_, ts)) = queue.front() {
            if now.duration_since(*ts) > FALLBACK_TTL {
                queue.pop_front();
            } else {
                break;
            }
        }
        if !queue.iter().any(|(u, _)| u == &trimmed) {
            queue.push_back((trimmed, now));
        }
    }

    pub fn drain_fallback_urls(&self) -> Vec<String> {
        let now = Instant::now();
        let mut queue = self.fallback_urls.lock().unwrap();
        let mut out = Vec::new();
        while let Some((url, ts)) = queue.pop_front() {
            if now.duration_since(ts) <= FALLBACK_TTL {
                out.push(url);
            }
        }
        out
    }
}

#[derive(Debug, Deserialize)]
struct IncomingBrowserDownload {
    url: String,
    filename: Option<String>,
    referrer: Option<String>,
    cookies: Option<String>,
    headers: Option<HashMap<String, String>>,
    category: Option<String>,
    start_immediately: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InterceptPayload {
    url: String,
    filename: Option<String>,
    referrer: Option<String>,
    mime_type: Option<String>,
    file_size: Option<u64>,
    source: Option<String>,
    cookies: Option<String>,
    headers: Option<HashMap<String, String>>,
}

/// Ensures a persistent bridge setting exists in SQLite settings.
pub fn ensure_bridge_config(db: &Arc<Database>) -> BridgeConfig {
    let settings = db.get_settings().unwrap_or_default();
    let mut updates = HashMap::new();

    let token = settings
        .get("bridge_token")
        .filter(|t| !t.trim().is_empty())
        .cloned()
        .unwrap_or_else(|| {
            let generated = format!("idmf_{}", Uuid::new_v4().simple());
            updates.insert("bridge_token".to_string(), generated.clone());
            generated
        });

    let enabled = settings
        .get("bridge_enabled")
        .map(|v| v != "false")
        .unwrap_or(true);

    if !settings.contains_key("bridge_enabled") {
        updates.insert("bridge_enabled".to_string(), "true".to_string());
    }

    if !updates.is_empty() {
        let _ = db.update_settings(updates);
    }

    BridgeConfig {
        enabled,
        port: DEFAULT_BRIDGE_PORT,
        token,
        bind_address: format!("127.0.0.1:{DEFAULT_BRIDGE_PORT}"),
    }
}

/// Starts a lightweight local-only HTTP bridge bound strictly to `127.0.0.1`
/// on the first free port in `BRIDGE_PORTS` (`17835–17838`).
pub fn spawn_bridge_server(
    app: AppHandle,
    db: Arc<Database>,
    manager: Arc<DownloadManager>,
    torrent: Arc<TorrentManager>,
    state: Arc<BridgeState>,
) {
    tauri::async_runtime::spawn(async move {
        let mut bound_listener = None;
        for port in BRIDGE_PORTS {
            let addr = format!("127.0.0.1:{port}");
            match TcpListener::bind(&addr).await {
                Ok(l) => {
                    state.set_active_port(*port);
                    bound_listener = Some((l, *port));
                    break;
                }
                Err(e) => {
                    eprintln!("Browser bridge port {port} unavailable: {e}");
                }
            }
        }

        let Some((listener, _port)) = bound_listener else {
            eprintln!("Browser bridge could not bind to any port in {:?}", BRIDGE_PORTS);
            return;
        };

        loop {
            let Ok((stream, peer)) = listener.accept().await else {
                continue;
            };
            // Extra defense-in-depth: strictly reject non-loopback peers
            if !peer.ip().is_loopback() {
                continue;
            }
            let app_ref = app.clone();
            let db_ref = Arc::clone(&db);
            let mgr_ref = Arc::clone(&manager);
            let tor_ref = Arc::clone(&torrent);
            let state_ref = Arc::clone(&state);
            tokio::spawn(async move {
                let _ = handle_connection(stream, app_ref, db_ref, mgr_ref, tor_ref, state_ref).await;
            });
        }
    });
}

fn is_allowed_origin(origin: Option<&str>) -> bool {
    let Some(raw) = origin.map(str::trim).filter(|s| !s.is_empty()) else {
        // Background service workers / local health probes may omit Origin header
        return true;
    };
    let lower = raw.to_lowercase();
    lower.starts_with("chrome-extension://")
        || lower.starts_with("edge-extension://")
        || lower.starts_with("extension://")
        || lower.starts_with("moz-extension://")
}

async fn read_http_request(stream: &mut TcpStream) -> std::io::Result<Option<(String, String)>> {
    let mut buf: Vec<u8> = Vec::with_capacity(8192);
    let mut tmp = [0u8; 8192];
    let header_end = loop {
        let n = stream.read(&mut tmp).await?;
        if n == 0 {
            return Ok(None);
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = find_subslice(&buf, b"\r\n\r\n") {
            break pos;
        }
        if buf.len() > 64 * 1024 {
            return Ok(Some((String::new(), String::new())));
        }
    };

    let head = String::from_utf8_lossy(&buf[..header_end]).into_owned();
    let body_start = header_end + 4;

    let content_length = head
        .lines()
        .skip(1)
        .find_map(|line| {
            let (k, v) = line.split_once(':')?;
            if k.trim().eq_ignore_ascii_case("content-length") {
                v.trim().parse::<usize>().ok()
            } else {
                None
            }
        })
        .unwrap_or(0)
        .min(MAX_BODY_BYTES);

    while buf.len() < body_start + content_length {
        let n = stream.read(&mut tmp).await?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&tmp[..n]);
        if buf.len() > body_start + MAX_BODY_BYTES {
            break;
        }
    }

    let body_end = (body_start + content_length).min(buf.len());
    let body = String::from_utf8_lossy(&buf[body_start..body_end]).into_owned();
    Ok(Some((head, body)))
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

async fn handle_connection(
    mut stream: TcpStream,
    app: AppHandle,
    db: Arc<Database>,
    manager: Arc<DownloadManager>,
    torrent: Arc<TorrentManager>,
    state: Arc<BridgeState>,
) -> std::io::Result<()> {
    let Some((head, body)) = read_http_request(&mut stream).await? else {
        return Ok(());
    };
    if head.is_empty() {
        return write_json(
            &mut stream,
            400,
            "Bad Request",
            r#"{"ok":false,"error":"Malformed HTTP request"}"#,
        )
        .await;
    }

    let mut lines = head.lines();
    let Some(req_line) = lines.next() else {
        return write_json(
            &mut stream,
            400,
            "Bad Request",
            r#"{"ok":false,"error":"Empty request"}"#,
        )
        .await;
    };

    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_path = parts.next().unwrap_or("");
    let path = raw_path.split('?').next().unwrap_or(raw_path);

    let mut headers = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_lowercase(), v.trim().to_string());
        }
    }

    // Handle CORS & Chrome/Edge Private Network Access preflight
    if method.eq_ignore_ascii_case("OPTIONS") {
        let resp = "HTTP/1.1 204 No Content\r\n\
                    Access-Control-Allow-Origin: *\r\n\
                    Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
                    Access-Control-Allow-Headers: Content-Type, X-IDM-Token\r\n\
                    Access-Control-Allow-Private-Network: true\r\n\
                    Connection: close\r\n\r\n";
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let origin = headers.get("origin").map(String::as_str);
    if !is_allowed_origin(origin) {
        return write_json(
            &mut stream,
            403,
            "Forbidden",
            r#"{"ok":false,"error":"Origin not allowed"}"#,
        )
        .await;
    }

    let config = ensure_bridge_config(&db);
    let active_port = state.active_port();

    // Always allow lightweight health checks so extension sees accurate status
    if method.eq_ignore_ascii_case("GET") && path == "/health" {
        let payload = serde_json::json!({
            "app": "idm-free",
            "version": env!("CARGO_PKG_VERSION"),
            "status": if config.enabled { "ok" } else { "disabled" },
            "ok": config.enabled,
            "port": active_port,
        })
        .to_string();
        return write_json(&mut stream, 200, "OK", &payload).await;
    }

    if !config.enabled {
        return write_json(
            &mut stream,
            503,
            "Service Unavailable",
            r#"{"ok":false,"error":"Browser bridge is disabled in settings"}"#,
        )
        .await;
    }

    // Pollable cancel-to-browser fallback queue
    if method.eq_ignore_ascii_case("GET") && path == "/fallback-urls" {
        let urls = state.drain_fallback_urls();
        let payload = serde_json::json!({
            "ok": true,
            "urls": urls,
        })
        .to_string();
        return write_json(&mut stream, 200, "OK", &payload).await;
    }

    // Phase 9: Seamless browser interception -> opens Add New Download (or Reels/Video/Torrent flow)
    if method.eq_ignore_ascii_case("POST") && path == "/intercept" {
        let payload: InterceptPayload = match serde_json::from_str(body.trim()) {
            Ok(p) => p,
            Err(e) => {
                let err = serde_json::json!({ "ok": false, "error": format!("Invalid JSON: {e}") }).to_string();
                return write_json(&mut stream, 400, "Bad Request", &err).await;
            }
        };

        let url = payload.url.trim().to_string();
        if url.is_empty()
            || !(url.starts_with("http://")
                || url.starts_with("https://")
                || url.starts_with("magnet:"))
        {
            return write_json(
                &mut stream,
                400,
                "Bad Request",
                r#"{"ok":false,"error":"Unsupported download URL"}"#,
            )
            .await;
        }

        let source = payload
            .source
            .as_deref()
            .unwrap_or("browser")
            .trim()
            .to_lowercase();
        let filename = payload
            .filename
            .filter(|f| !f.trim().is_empty())
            .unwrap_or_else(|| infer_filename(&url));

        let lower_url = url.to_lowercase();
        let is_instagram_reel = source == "instagram"
            || (lower_url.contains("instagram.com/")
                && (lower_url.contains("/reel/")
                    || lower_url.contains("/reels/")
                    || lower_url.contains("/p/")));
        let is_youtube = source == "youtube";
        let is_torrent = lower_url.starts_with("magnet:") || filename.to_lowercase().ends_with(".torrent");

        crate::tray::show_main_window(&app);

        let routed = if is_instagram_reel {
            let _ = app.emit(
                "instagram-intercepted",
                serde_json::json!({
                    "url": url,
                    "referrer": payload.referrer,
                }),
            );
            "instagram"
        } else if is_torrent {
            let _ = app.emit(
                "torrent-wizard-requested",
                serde_json::json!({
                    "source": url,
                    "name": filename,
                }),
            );
            "torrent"
        } else if is_youtube {
            let _ = app.emit(
                "video-intercepted",
                serde_json::json!({
                    "url": url,
                    "filename": filename,
                    "referrer": payload.referrer,
                    "source": "youtube",
                }),
            );
            "youtube"
        } else {
            let mut custom_headers: HashMap<String, String> = payload.headers.unwrap_or_default();
            if let Some(ref referer) = payload.referrer.as_deref().filter(|r| !r.trim().is_empty()) {
                custom_headers
                    .entry("Referer".to_string())
                    .or_insert_with(|| (*referer).to_string());
            }
            if let Some(ref cookies) = payload.cookies.as_deref().filter(|c| !c.trim().is_empty()) {
                custom_headers
                    .entry("Cookie".to_string())
                    .or_insert_with(|| (*cookies).to_string());
            }
            let _ = app.emit(
                "download-intercepted",
                serde_json::json!({
                    "url": url,
                    "filename": filename,
                    "referrer": payload.referrer,
                    "mimeType": payload.mime_type,
                    "fileSize": payload.file_size,
                    "source": source,
                    "headers": if custom_headers.is_empty() { None } else { Some(custom_headers) },
                }),
            );
            "modal"
        };

        let ok_body = serde_json::json!({
            "ok": true,
            "status": "intercepted",
            "routed": routed,
            "filename": filename,
        })
        .to_string();
        return write_json(&mut stream, 200, "OK", &ok_body).await;
    }

    // Legacy direct-enqueue endpoint (kept for backwards compatibility)
    if method.eq_ignore_ascii_case("POST") && path == "/api/downloads" {
        let provided = headers
            .get("x-idm-token")
            .map(String::as_str)
            .unwrap_or("");
        let has_extension_origin = origin
            .map(|o| {
                let l = o.to_lowercase();
                l.starts_with("chrome-extension://")
                    || l.starts_with("edge-extension://")
                    || l.starts_with("extension://")
                    || l.starts_with("moz-extension://")
            })
            .unwrap_or(false);
        if !has_extension_origin && !constant_time_eq(provided.as_bytes(), config.token.as_bytes()) {
            return write_json(
                &mut stream,
                401,
                "Unauthorized",
                r#"{"ok":false,"error":"Invalid or missing X-IDM-Token"}"#,
            )
            .await;
        }

        let payload: IncomingBrowserDownload = match serde_json::from_str(body.trim()) {
            Ok(p) => p,
            Err(e) => {
                let err = serde_json::json!({ "ok": false, "error": format!("Invalid JSON: {e}") }).to_string();
                return write_json(&mut stream, 400, "Bad Request", &err).await;
            }
        };

        let url = payload.url.trim().to_string();
        if url.is_empty()
            || !(url.starts_with("http://")
                || url.starts_with("https://")
                || url.starts_with("magnet:"))
        {
            return write_json(
                &mut stream,
                400,
                "Bad Request",
                r#"{"ok":false,"error":"Unsupported download URL"}"#,
            )
            .await;
        }

        let settings = db.get_settings().unwrap_or_default();
        let default_save = settings
            .get("default_save_path")
            .cloned()
            .unwrap_or_else(|| "C:\\Downloads".to_string());
        let default_conns = settings
            .get("default_connections")
            .and_then(|v| v.parse::<u32>().ok())
            .unwrap_or(8)
            .clamp(1, 16);

        let filename = payload
            .filename
            .filter(|f| !f.trim().is_empty())
            .unwrap_or_else(|| infer_filename(&url));

        let category = payload
            .category
            .filter(|c| !c.trim().is_empty())
            .unwrap_or_else(|| infer_category(&url, &filename));

        if category == "torrents" {
            crate::tray::show_main_window(&app);
            let _ = app.emit(
                "torrent-wizard-requested",
                serde_json::json!({
                    "source": url,
                    "name": filename,
                }),
            );
            let ok_body = serde_json::json!({
                "ok": true,
                "wizard": true,
                "filename": filename,
            })
            .to_string();
            return write_json(&mut stream, 200, "OK", &ok_body).await;
        }

        let mut custom_headers: HashMap<String, String> = payload.headers.unwrap_or_default();
        if let Some(referer) = payload.referrer.filter(|r| !r.trim().is_empty()) {
            custom_headers.entry("Referer".to_string()).or_insert(referer);
        }
        if let Some(cookies) = payload.cookies.filter(|c| !c.trim().is_empty()) {
            custom_headers.entry("Cookie".to_string()).or_insert(cookies);
        }

        let extra_meta_json = Some(r#"{"source":"browser-extension"}"#.to_string());

        let start_now = payload.start_immediately.unwrap_or(true);
        let created = match db.create_download(CreateDownloadInput {
            url,
            filename,
            save_path: default_save,
            category: category.clone(),
            queue_id: Some("queue-main".to_string()),
            max_connections: default_conns,
            speed_limit_bps: Some(0),
            total_size: Some(0),
            start_immediately: start_now,
            custom_headers: if custom_headers.is_empty() {
                None
            } else {
                Some(custom_headers)
            },
            extra_meta_json,
        }) {
            Ok(item) => item,
            Err(e) => {
                let err = serde_json::json!({ "ok": false, "error": e.to_string() }).to_string();
                return write_json(&mut stream, 500, "Internal Server Error", &err).await;
            }
        };

        crate::tray::show_main_window(&app);
        let _ = app.emit("download-created", &created);

        if start_now {
            let mgr = Arc::clone(&manager);
            let dl_id = created.id.clone();
            tokio::spawn(async move {
                let _ = mgr.start_download(dl_id).await;
            });
        }
        let _ = torrent;

        let ok_body = serde_json::json!({
            "ok": true,
            "id": created.id,
            "filename": created.filename,
        })
        .to_string();
        return write_json(&mut stream, 200, "OK", &ok_body).await;
    }

    write_json(
        &mut stream,
        404,
        "Not Found",
        r#"{"ok":false,"error":"Endpoint not found"}"#,
    )
    .await
}

async fn write_json(
    stream: &mut TcpStream,
    code: u16,
    reason: &str,
    body: &str,
) -> std::io::Result<()> {
    let resp = format!(
        "HTTP/1.1 {code} {reason}\r\n\
         Content-Type: application/json; charset=utf-8\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
         Access-Control-Allow-Headers: Content-Type, X-IDM-Token\r\n\
         Access-Control-Allow-Private-Network: true\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(resp.as_bytes()).await
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn infer_filename(url: &str) -> String {
    if let Ok(parsed) = url::Url::parse(url) {
        if let Some(last) = parsed
            .path_segments()
            .and_then(|mut s| s.rfind(|seg| !seg.is_empty()))
        {
            return last.replace("%20", " ");
        }
    }
    "download.bin".to_string()
}

fn infer_category(url: &str, filename: &str) -> String {
    let lower_url = url.to_lowercase();
    let lower_file = filename.to_lowercase();
    if lower_url.starts_with("magnet:") || lower_file.ends_with(".torrent") {
        return "torrents".to_string();
    }
    if lower_url.contains("youtube.com")
        || lower_url.contains("youtu.be")
        || lower_url.contains("vimeo.com")
        || [".mp4", ".mkv", ".webm", ".mov"]
            .iter()
            .any(|ext| lower_file.ends_with(ext))
    {
        return "videos".to_string();
    }
    "general".to_string()
}
