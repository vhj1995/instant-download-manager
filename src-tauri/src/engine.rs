use crate::db::Database;
use crate::limiter::TokenBucket;
use crate::models::{DownloadItem, DownloadProgressEvent, DownloadSegment};
use futures_util::StreamExt;
use reqwest::header::{
    ACCEPT_RANGES, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE, ETAG, LAST_MODIFIED, RANGE,
};
use reqwest::{Client, StatusCode};
use std::collections::HashMap;
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;
use tokio::fs::{self, OpenOptions};
use tokio::io::{AsyncSeekExt, AsyncWriteExt};
use tokio::sync::{watch, Mutex as AsyncMutex};
use tokio::time::{Duration, Instant};

const MIN_SEGMENTED_SIZE: u64 = 256 * 1024; // 256 KB
const MAX_RETRIES: u32 = 5;
const PROGRESS_INTERVAL_MS: u64 = 250;
const DB_CHECKPOINT_EVERY_TICKS: u32 = 4; // ~1 second

struct ActiveTask {
    cancel_tx: watch::Sender<bool>,
    limiter: Arc<TokenBucket>,
    queue_limiter: Arc<TokenBucket>,
}

struct ProbeResult {
    total_size: u64,
    supports_ranges: bool,
    etag: Option<String>,
    last_modified: Option<String>,
    suggested_filename: Option<String>,
}

pub struct DownloadManager {
    client: Client,
    db: Arc<Database>,
    app: AppHandle,
    global_limiter: Arc<TokenBucket>,
    active_tasks: AsyncMutex<HashMap<String, ActiveTask>>,
    shutting_down: AtomicBool,
}

impl DownloadManager {
    pub fn new(app: AppHandle, db: Arc<Database>) -> Arc<Self> {
        let client = Client::builder()
            .user_agent("InstantDownloadManagerFree/0.2 (Windows NT 10.0; Win64; x64)")
            .redirect(reqwest::redirect::Policy::limited(10))
            .connect_timeout(Duration::from_secs(20))
            .build()
            .expect("failed to build HTTP client");

        let settings = db.get_settings().unwrap_or_default();
        let initial_global = compute_global_limit_from_map(&settings);

        Arc::new(Self {
            client,
            db,
            app,
            global_limiter: TokenBucket::new(initial_global),
            active_tasks: AsyncMutex::new(HashMap::new()),
            shutting_down: AtomicBool::new(false),
        })
    }

    pub fn sync_global_limit(&self, settings: &HashMap<String, String>) {
        let limit = compute_global_limit_from_map(settings);
        self.global_limiter.set_rate(limit);
    }

    pub async fn sync_per_download_limit(&self, id: &str, speed_limit_bps: u64) {
        let tasks = self.active_tasks.lock().await;
        if let Some(handle) = tasks.get(id) {
            handle.limiter.set_rate(speed_limit_bps);
        }
    }

    pub async fn is_active(&self, id: &str) -> bool {
        let tasks = self.active_tasks.lock().await;
        tasks.contains_key(id)
    }

    pub async fn active_ids(&self) -> Vec<String> {
        let tasks = self.active_tasks.lock().await;
        tasks.keys().cloned().collect()
    }

    pub async fn start_download(self: &Arc<Self>, id: String) -> Result<(), String> {
        if self.shutting_down.load(Ordering::Relaxed) {
            return Err("Application is shutting down.".to_string());
        }

        let item = self
            .db
            .get_download(&id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Download not found.".to_string())?;

        if item.status == "completed" {
            return Ok(());
        }

        if item.url.trim().to_lowercase().starts_with("magnet:")
            || item.category == "torrents"
        {
            let msg = "Magnet and .torrent downloads are scheduled for Phase 3.";
            let _ = self.db.set_download_status(&id, "error", Some(msg));
            self.emit_snapshot(&item, "error", 0, None, Some(msg.to_string()));
            return Err(msg.to_string());
        }

        if !(item.url.starts_with("http://") || item.url.starts_with("https://")) {
            let msg = "Only HTTP/HTTPS direct download URLs are supported in Phase 2.";
            let _ = self.db.set_download_status(&id, "error", Some(msg));
            self.emit_snapshot(&item, "error", 0, None, Some(msg.to_string()));
            return Err(msg.to_string());
        }

        let queue_limit_bps = self.lookup_queue_speed_limit(item.queue_id.as_deref());

        let (cancel_tx, cancel_rx) = watch::channel(false);
        let item_limiter = TokenBucket::new(item.speed_limit_bps);
        let queue_limiter = TokenBucket::new(queue_limit_bps);

        {
            let mut tasks = self.active_tasks.lock().await;
            if tasks.contains_key(&id) {
                return Ok(());
            }
            tasks.insert(
                id.clone(),
                ActiveTask {
                    cancel_tx,
                    limiter: item_limiter.clone(),
                    queue_limiter: queue_limiter.clone(),
                },
            );
        }

        let _ = self.db.set_download_status(&id, "downloading", None);
        self.emit_snapshot(&item, "downloading", 0, None, None);

        let manager = Arc::clone(self);
        tokio::spawn(async move {
            manager
                .run_download_task(item, cancel_rx, item_limiter, queue_limiter)
                .await;
            let mut tasks = manager.active_tasks.lock().await;
            tasks.remove(&id);
        });

        Ok(())
    }

    pub async fn pause_download(&self, id: &str) -> Result<(), String> {
        let cancel_tx = {
            let tasks = self.active_tasks.lock().await;
            tasks.get(id).map(|h| h.cancel_tx.clone())
        };

        if let Some(tx) = cancel_tx {
            let _ = tx.send(true);
            // Wait briefly for the task to flush chunk offsets to SQLite
            for _ in 0..40 {
                if !self.is_active(id).await {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
        } else if let Ok(Some(item)) = self.db.get_download(id) {
            if item.status != "completed" {
                let _ = self.db.set_download_status(id, "paused", None);
                self.emit_snapshot(&item, "paused", 0, None, None);
            }
        }
        Ok(())
    }

    pub async fn pause_all(&self) {
        let ids: Vec<String> = {
            let tasks = self.active_tasks.lock().await;
            for handle in tasks.values() {
                let _ = handle.cancel_tx.send(true);
            }
            tasks.keys().cloned().collect()
        };

        for _ in 0..60 {
            if self.active_tasks.lock().await.is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }

        // Also pause queued downloads so "Pause All" stops the scheduler from resuming them
        if let Ok(queued) = self.db.list_downloads_by_status("queued") {
            for q in queued {
                if !ids.contains(&q.id) {
                    let _ = self.db.set_download_status(&q.id, "paused", None);
                    self.emit_snapshot(&q, "paused", 0, None, None);
                }
            }
        }
    }

    pub async fn resume_all(self: &Arc<Self>) {
        if let Ok(items) = self.db.list_downloads() {
            for item in items {
                if item.status == "paused" || item.status == "error" || item.status == "queued" {
                    let _ = self.start_download(item.id).await;
                }
            }
        }
    }

    pub async fn shutdown(&self) {
        self.shutting_down.store(true, Ordering::Relaxed);
        let tasks = self.active_tasks.lock().await;
        for handle in tasks.values() {
            let _ = handle.cancel_tx.send(true);
        }
        drop(tasks);

        for _ in 0..80 {
            if self.active_tasks.lock().await.is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    }

    pub async fn sync_queue_limits(&self, queue_id: &str, speed_limit_bps: u64) {
        let Ok(items) = self.db.list_downloads() else {
            return;
        };
        let tasks = self.active_tasks.lock().await;
        for item in items {
            if item.queue_id.as_deref() == Some(queue_id) {
                if let Some(handle) = tasks.get(&item.id) {
                    handle.queue_limiter.set_rate(speed_limit_bps);
                }
            }
        }
    }

    fn lookup_queue_speed_limit(&self, queue_id: Option<&str>) -> u64 {
        let Some(qid) = queue_id else { return 0 };
        self.db
            .list_queues()
            .ok()
            .and_then(|qs| qs.into_iter().find(|q| q.id == qid))
            .map(|q| q.speed_limit_bps)
            .unwrap_or(0)
    }

    async fn run_download_task(
        self: &Arc<Self>,
        mut item: DownloadItem,
        mut cancel_rx: watch::Receiver<bool>,
        item_limiter: Arc<TokenBucket>,
        queue_limiter: Arc<TokenBucket>,
    ) {
        let id = item.id.clone();

        // 1. Parse existing segments (for resume) or probe the server
        let mut segments: Vec<DownloadSegment> =
            serde_json::from_str(&item.segments_json).unwrap_or_default();
        let mut supports_ranges = item.supports_ranges;
        let mut total_size = item.total_size;
        let mut part_path = build_part_path(&item.save_path, &item.filename);

        let extra_headers = parse_custom_headers(item.custom_headers_json.as_deref());
        let needs_probe = segments.is_empty() || total_size == 0;
        if needs_probe {
            match self.probe_url(&item.url, &extra_headers).await {
                Ok(probe) => {
                    if let Some(suggested) = probe.suggested_filename {
                        if item.filename.trim().is_empty() || item.filename == "download.bin" {
                            item.filename = sanitize_filename(&suggested);
                            part_path = build_part_path(&item.save_path, &item.filename);
                        }
                    }

                    let changed_remote = is_validator_changed(
                        item.etag.as_deref(),
                        probe.etag.as_deref(),
                        item.last_modified.as_deref(),
                        probe.last_modified.as_deref(),
                    );

                    total_size = probe.total_size;
                    supports_ranges = probe.supports_ranges;
                    item.etag = probe.etag;
                    item.last_modified = probe.last_modified;

                    if segments.is_empty() || changed_remote {
                        let count = if supports_ranges && total_size >= MIN_SEGMENTED_SIZE {
                            item.max_connections.clamp(1, 16) as usize
                        } else {
                            1
                        };
                        segments = build_segments(total_size, count);
                        if changed_remote {
                            let _ = fs::remove_file(&part_path).await;
                        }
                    }

                    let seg_json = serde_json::to_string(&segments).unwrap_or_else(|_| "[]".into());
                    let _ = self.db.update_download_metadata(
                        &id,
                        &item.filename,
                        total_size,
                        supports_ranges,
                        item.etag.as_deref(),
                        item.last_modified.as_deref(),
                        &seg_json,
                    );
                }
                Err(err) => {
                    // Fallback: try a single-stream GET even if HEAD/probe failed
                    if segments.is_empty() {
                        segments = build_segments(0, 1);
                        supports_ranges = false;
                        total_size = 0;
                    } else {
                        self.fail_download(&item, &segments, supports_ranges, &err);
                        return;
                    }
                }
            }
        }

        // If user cancelled during probe
        if *cancel_rx.borrow() {
            self.persist_and_emit(&item, &segments, total_size, supports_ranges, "paused", 0, None);
            return;
        }

        // 2. Ensure target save directory and pre-allocate .idm.part file
        if let Some(parent) = part_path.parent() {
            if let Err(e) = fs::create_dir_all(parent).await {
                let msg = format!("Cannot create save directory: {e}");
                self.fail_download(&item, &segments, supports_ranges, &msg);
                return;
            }
        }

        let part_file_ready = prepare_part_file(&part_path, total_size, supports_ranges).await;
        if let Err(e) = part_file_ready {
            let msg = format!("Cannot open temporary download file: {e}");
            self.fail_download(&item, &segments, supports_ranges, &msg);
            return;
        }

        // Shared progress state updated by segment worker tasks
        let seg_state = Arc::new(Mutex::new(segments.clone()));
        let total_size_shared = Arc::new(std::sync::atomic::AtomicU64::new(total_size));
        let fatal_error: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));

        // 3. Spawn worker tasks (1 per incomplete segment, or 1 single-stream)
        let mut handles = Vec::new();
        for idx in 0..segments.len() {
            let seg = &segments[idx];
            let seg_len = seg.end.saturating_sub(seg.start);
            if supports_ranges && seg_len > 0 && seg.downloaded >= seg_len {
                continue;
            }

            let client = self.client.clone();
            let url = item.url.clone();
            let headers_ref = extra_headers.clone();
            let path = part_path.clone();
            let state_ref = Arc::clone(&seg_state);
            let total_ref = Arc::clone(&total_size_shared);
            let err_ref = Arc::clone(&fatal_error);
            let g_limiter = Arc::clone(&self.global_limiter);
            let d_limiter = Arc::clone(&item_limiter);
            let q_limiter = Arc::clone(&queue_limiter);
            let mut worker_cancel = cancel_rx.clone();
            let worker_cancel_tx = {
                let tasks = self.active_tasks.lock().await;
                tasks.get(&id).map(|h| h.cancel_tx.clone())
            };
            let use_range = supports_ranges && total_size > 0;

            let handle = tokio::spawn(async move {
                let result = run_segment_worker(
                    client,
                    url,
                    headers_ref,
                    path,
                    idx,
                    use_range,
                    state_ref,
                    total_ref,
                    g_limiter,
                    d_limiter,
                    q_limiter,
                    &mut worker_cancel,
                )
                .await;

                if let Err(err_msg) = result {
                    let mut guard = err_ref.lock().unwrap();
                    if guard.is_none() {
                        *guard = Some(err_msg);
                    }
                    if let Some(tx) = worker_cancel_tx {
                        let _ = tx.send(true);
                    }
                }
            });
            handles.push(handle);
        }

        // 4. Throttled 250ms progress reporter + SQLite checkpointer loop
        let mut ticker = tokio::time::interval(Duration::from_millis(PROGRESS_INTERVAL_MS));
        let mut last_tick = Instant::now();
        let mut prev_total_dl = sum_downloaded(&seg_state);
        let mut prev_seg_dl: Vec<u64> = seg_state
            .lock()
            .unwrap()
            .iter()
            .map(|s| s.downloaded)
            .collect();
        let mut smoothed_speed: f64 = 0.0;
        let mut tick_count: u32 = 0;

        loop {
            let all_finished = handles.iter().all(|h| h.is_finished());
            if all_finished {
                break;
            }

            tokio::select! {
                _ = ticker.tick() => {
                    let now = Instant::now();
                    let dt = now.duration_since(last_tick).as_secs_f64().max(0.05);
                    last_tick = now;

                    let cur_total_size = total_size_shared.load(Ordering::Relaxed);
                    let (snapshot_segs, cur_total_dl) = {
                        let mut guard = seg_state.lock().unwrap();
                        if prev_seg_dl.len() != guard.len() {
                            prev_seg_dl = guard.iter().map(|s| s.downloaded).collect();
                        }
                        let mut sum = 0u64;
                        for (i, s) in guard.iter_mut().enumerate() {
                            let delta = s.downloaded.saturating_sub(prev_seg_dl[i]);
                            prev_seg_dl[i] = s.downloaded;
                            let inst = (delta as f64 / dt) as u64;
                            s.speed_bps = if s.status == "active" { inst } else { 0 };
                            sum += s.downloaded;
                        }
                        (guard.clone(), sum)
                    };

                    let delta_total = cur_total_dl.saturating_sub(prev_total_dl);
                    prev_total_dl = cur_total_dl;
                    let inst_total = delta_total as f64 / dt;
                    smoothed_speed = if smoothed_speed == 0.0 {
                        inst_total
                    } else {
                        smoothed_speed * 0.65 + inst_total * 0.35
                    };
                    let speed_bps = smoothed_speed.round().max(0.0) as u64;

                    self.emit_progress_event(
                        &item,
                        &snapshot_segs,
                        cur_total_dl,
                        cur_total_size,
                        supports_ranges,
                        "downloading",
                        speed_bps,
                        None,
                    );

                    tick_count += 1;
                    if tick_count % DB_CHECKPOINT_EVERY_TICKS == 0 {
                        let seg_json = serde_json::to_string(&snapshot_segs).unwrap_or_else(|_| "[]".into());
                        let _ = self.db.save_download_state(
                            &id,
                            cur_total_dl,
                            cur_total_size,
                            "downloading",
                            &seg_json,
                            speed_bps,
                            None,
                        );
                    }
                }
                _ = cancel_rx.changed() => {
                    if *cancel_rx.borrow() {
                        break;
                    }
                }
            }
        }

        // Wait for all worker handles to terminate cleanly
        for h in handles {
            let _ = h.await;
        }

        let final_total_size = total_size_shared.load(Ordering::Relaxed);
        let final_segs = seg_state.lock().unwrap().clone();
        let final_err = fatal_error.lock().unwrap().clone();

        if let Some(err_msg) = final_err {
            self.fail_download(&item, &final_segs, supports_ranges, &err_msg);
            return;
        }

        if *cancel_rx.borrow() {
            let paused_segs: Vec<DownloadSegment> = final_segs
                .into_iter()
                .map(|mut s| {
                    let len = s.end.saturating_sub(s.start);
                    if s.status != "completed" && !(len > 0 && s.downloaded >= len) {
                        s.status = "paused".to_string();
                    }
                    s.speed_bps = 0;
                    s
                })
                .collect();
            self.persist_and_emit(
                &item,
                &paused_segs,
                final_total_size,
                supports_ranges,
                "paused",
                0,
                None,
            );
            return;
        }

        // 5. Complete: mark segments finished & atomically rename .idm.part -> target filename
        let completed_segs: Vec<DownloadSegment> = final_segs
            .into_iter()
            .map(|mut s| {
                if final_total_size > 0 && s.end > s.start {
                    s.downloaded = s.end - s.start;
                }
                s.speed_bps = 0;
                s.status = "completed".to_string();
                s
            })
            .collect();

        let actual_total = if final_total_size > 0 {
            final_total_size
        } else {
            completed_segs.iter().map(|s| s.downloaded).sum()
        };

        let final_path = resolve_unique_path(&item.save_path, &item.filename);
        if let Err(e) = fs::rename(&part_path, &final_path).await {
            // Try copy + remove fallback if cross-volume move occurs
            if let Err(copy_err) = fs::copy(&part_path, &final_path).await {
                let msg = format!("Failed to finalize file: {e} / {copy_err}");
                self.fail_download(&item, &completed_segs, supports_ranges, &msg);
                return;
            }
            let _ = fs::remove_file(&part_path).await;
        }

        if let Some(final_name) = final_path.file_name().and_then(|n| n.to_str()) {
            item.filename = final_name.to_string();
        }

        self.persist_and_emit(
            &item,
            &completed_segs,
            actual_total,
            supports_ranges,
            "completed",
            0,
            None,
        );

        let _ = self
            .app
            .notification()
            .builder()
            .title("Download complete")
            .body(format!("{} finished downloading.", item.filename))
            .show();
    }

    async fn probe_url(
        &self,
        url: &str,
        extra_headers: &HashMap<String, String>,
    ) -> Result<ProbeResult, String> {
        // First try HEAD
        let mut head_req = self.client.head(url);
        for (k, v) in extra_headers {
            head_req = head_req.header(k.as_str(), v.as_str());
        }
        if let Ok(resp) = head_req.send().await {
            if resp.status().is_success() {
                let headers = resp.headers();
                let total_size = headers
                    .get(CONTENT_LENGTH)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(0);
                let accept_ranges = headers
                    .get(ACCEPT_RANGES)
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.eq_ignore_ascii_case("bytes"))
                    .unwrap_or(false);
                let etag = headers
                    .get(ETAG)
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.to_string());
                let last_modified = headers
                    .get(LAST_MODIFIED)
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.to_string());
                let suggested_filename = extract_filename_from_disposition(headers);

                if total_size > 0 {
                    return Ok(ProbeResult {
                        total_size,
                        supports_ranges: accept_ranges,
                        etag,
                        last_modified,
                        suggested_filename,
                    });
                }
            }
        }

        // Fallback: GET with Range: bytes=0-0 (many CDNs reject HEAD or omit Accept-Ranges)
        let mut get_req = self.client.get(url).header(RANGE, "bytes=0-0");
        for (k, v) in extra_headers {
            get_req = get_req.header(k.as_str(), v.as_str());
        }
        let resp = get_req
            .send()
            .await
            .map_err(|e| format!("Connection failed: {e}"))?;

        let status = resp.status();
        if !status.is_success() && status != StatusCode::PARTIAL_CONTENT {
            return Err(format!("Server returned HTTP {}", status.as_u16()));
        }

        let headers = resp.headers();
        let etag = headers
            .get(ETAG)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());
        let last_modified = headers
            .get(LAST_MODIFIED)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());
        let suggested_filename = extract_filename_from_disposition(headers);

        if status == StatusCode::PARTIAL_CONTENT {
            let total_size = headers
                .get(CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .and_then(parse_content_range_total)
                .unwrap_or(0);
            return Ok(ProbeResult {
                total_size,
                supports_ranges: total_size > 0,
                etag,
                last_modified,
                suggested_filename,
            });
        }

        let total_size = headers
            .get(CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);

        Ok(ProbeResult {
            total_size,
            supports_ranges: false,
            etag,
            last_modified,
            suggested_filename,
        })
    }

    fn fail_download(
        &self,
        item: &DownloadItem,
        segments: &[DownloadSegment],
        supports_ranges: bool,
        error_msg: &str,
    ) {
        let errored_segs: Vec<DownloadSegment> = segments
            .iter()
            .cloned()
            .map(|mut s| {
                if s.status != "completed" {
                    s.status = "error".to_string();
                }
                s.speed_bps = 0;
                s
            })
            .collect();
        self.persist_and_emit(
            item,
            &errored_segs,
            item.total_size,
            supports_ranges,
            "error",
            0,
            Some(error_msg.to_string()),
        );
        let _ = self
            .app
            .notification()
            .builder()
            .title("Download failed")
            .body(format!("{}: {}", item.filename, error_msg))
            .show();
    }

    #[allow(clippy::too_many_arguments)]
    fn persist_and_emit(
        &self,
        item: &DownloadItem,
        segments: &[DownloadSegment],
        total_size: u64,
        supports_ranges: bool,
        status: &str,
        speed_bps: u64,
        error_message: Option<String>,
    ) {
        let downloaded_size: u64 = segments.iter().map(|s| s.downloaded).sum();
        let seg_json = serde_json::to_string(segments).unwrap_or_else(|_| "[]".into());
        let _ = self.db.save_download_state(
            &item.id,
            downloaded_size,
            total_size,
            status,
            &seg_json,
            speed_bps,
            error_message.as_deref(),
        );
        self.emit_progress_event(
            item,
            segments,
            downloaded_size,
            total_size,
            supports_ranges,
            status,
            speed_bps,
            error_message,
        );
    }

    #[allow(clippy::too_many_arguments)]
    fn emit_progress_event(
        &self,
        item: &DownloadItem,
        segments: &[DownloadSegment],
        downloaded_size: u64,
        total_size: u64,
        supports_ranges: bool,
        status: &str,
        speed_bps: u64,
        error_message: Option<String>,
    ) {
        let eta_secs = if speed_bps > 0 && total_size > downloaded_size {
            Some((total_size - downloaded_size) / speed_bps)
        } else if status == "completed" {
            Some(0)
        } else {
            None
        };

        let event = DownloadProgressEvent {
            id: item.id.clone(),
            downloaded_size,
            total_size,
            speed_bps,
            eta_secs,
            status: status.to_string(),
            segments: segments.to_vec(),
            supports_ranges,
            filename: item.filename.clone(),
            error_message,
            extra_meta_json: item.extra_meta_json.clone(),
        };
        let _ = self.app.emit("download-progress", &event);
    }

    fn emit_snapshot(
        &self,
        item: &DownloadItem,
        status: &str,
        speed_bps: u64,
        eta_secs: Option<u64>,
        error_message: Option<String>,
    ) {
        let segments: Vec<DownloadSegment> =
            serde_json::from_str(&item.segments_json).unwrap_or_default();
        let event = DownloadProgressEvent {
            id: item.id.clone(),
            downloaded_size: item.downloaded_size,
            total_size: item.total_size,
            speed_bps,
            eta_secs,
            status: status.to_string(),
            segments,
            supports_ranges: item.supports_ranges,
            filename: item.filename.clone(),
            error_message,
            extra_meta_json: item.extra_meta_json.clone(),
        };
        let _ = self.app.emit("download-progress", &event);
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_segment_worker(
    client: Client,
    url: String,
    extra_headers: HashMap<String, String>,
    part_path: PathBuf,
    seg_idx: usize,
    use_range: bool,
    seg_state: Arc<Mutex<Vec<DownloadSegment>>>,
    total_size_shared: Arc<std::sync::atomic::AtomicU64>,
    global_limiter: Arc<TokenBucket>,
    item_limiter: Arc<TokenBucket>,
    queue_limiter: Arc<TokenBucket>,
    cancel_rx: &mut watch::Receiver<bool>,
) -> Result<(), String> {
    let mut attempt: u32 = 0;

    loop {
        if *cancel_rx.borrow() {
            return Ok(());
        }

        let (start, end, mut downloaded) = {
            let mut guard = seg_state.lock().unwrap();
            let s = &mut guard[seg_idx];
            s.status = "active".to_string();
            (s.start, s.end, s.downloaded)
        };

        if use_range {
            let seg_len = end.saturating_sub(start);
            if downloaded >= seg_len {
                let mut guard = seg_state.lock().unwrap();
                guard[seg_idx].status = "completed".to_string();
                guard[seg_idx].speed_bps = 0;
                return Ok(());
            }
        }

        let mut req = client.get(&url);
        for (k, v) in &extra_headers {
            req = req.header(k.as_str(), v.as_str());
        }
        if use_range {
            let range_start = start + downloaded;
            let range_end = end.saturating_sub(1);
            req = req.header(RANGE, format!("bytes={range_start}-{range_end}"));
        }

        let resp = tokio::select! {
            r = req.send() => r,
            _ = cancel_rx.changed() => {
                if *cancel_rx.borrow() {
                    return Ok(());
                }
                continue;
            }
        };

        let resp = match resp {
            Ok(r) => r,
            Err(e) => {
                attempt += 1;
                if attempt > MAX_RETRIES {
                    return Err(format!("Network error after {MAX_RETRIES} retries: {e}"));
                }
                let backoff = Duration::from_secs(1u64 << (attempt - 1).min(4));
                tokio::select! {
                    _ = tokio::time::sleep(backoff) => {}
                    _ = cancel_rx.changed() => {
                        if *cancel_rx.borrow() { return Ok(()); }
                    }
                }
                continue;
            }
        };

        let status = resp.status();
        if status == StatusCode::TOO_MANY_REQUESTS || status.is_server_error() {
            attempt += 1;
            if attempt > MAX_RETRIES {
                return Err(format!("Server returned HTTP {}", status.as_u16()));
            }
            let backoff = Duration::from_secs(1u64 << (attempt - 1).min(4));
            tokio::select! {
                _ = tokio::time::sleep(backoff) => {}
                _ = cancel_rx.changed() => {
                    if *cancel_rx.borrow() { return Ok(()); }
                }
            }
            continue;
        }

        if !status.is_success() && status != StatusCode::PARTIAL_CONTENT {
            return Err(format!("Server returned HTTP {}", status.as_u16()));
        }

        // If we requested a sub-range and server ignored it with 200 OK
        if use_range && status == StatusCode::OK {
            if seg_idx > 0 {
                return Err("Server stopped supporting byte ranges mid-download.".to_string());
            }
            downloaded = 0;
            let mut guard = seg_state.lock().unwrap();
            guard[seg_idx].downloaded = 0;
        }

        // Update total size if previously unknown single-stream
        if !use_range {
            if let Some(len) = resp.content_length() {
                total_size_shared.store(len, Ordering::Relaxed);
                let mut guard = seg_state.lock().unwrap();
                guard[seg_idx].end = len;
            }
        }

        let mut file = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(!use_range && downloaded == 0)
            .open(&part_path)
            .await
            .map_err(|e| format!("File open failed: {e}"))?;

        let write_offset = if use_range { start + downloaded } else { downloaded };
        file.seek(SeekFrom::Start(write_offset))
            .await
            .map_err(|e| format!("File seek failed: {e}"))?;

        let mut stream = resp.bytes_stream();
        let mut had_stream_error = false;
        let mut stream_err_msg = String::new();

        loop {
            let chunk_opt = tokio::select! {
                next = stream.next() => next,
                _ = cancel_rx.changed() => {
                    if *cancel_rx.borrow() {
                        let _ = file.flush().await;
                        return Ok(());
                    }
                    continue;
                }
            };

            let Some(chunk_res) = chunk_opt else {
                break;
            };

            let chunk = match chunk_res {
                Ok(b) => b,
                Err(e) => {
                    had_stream_error = true;
                    stream_err_msg = e.to_string();
                    break;
                }
            };

            let mut slice = chunk.as_ref();
            if use_range {
                let seg_len = end.saturating_sub(start);
                let remaining = seg_len.saturating_sub(downloaded) as usize;
                if remaining == 0 {
                    break;
                }
                if slice.len() > remaining {
                    slice = &slice[..remaining];
                }
            }

            if !slice.is_empty() {
                // Token-bucket throttling: global + queue + per-download limits
                if !global_limiter.acquire(slice.len(), cancel_rx).await {
                    let _ = file.flush().await;
                    return Ok(());
                }
                if !queue_limiter.acquire(slice.len(), cancel_rx).await {
                    let _ = file.flush().await;
                    return Ok(());
                }
                if !item_limiter.acquire(slice.len(), cancel_rx).await {
                    let _ = file.flush().await;
                    return Ok(());
                }

                file.write_all(slice)
                    .await
                    .map_err(|e| format!("Disk write error: {e}"))?;

                downloaded += slice.len() as u64;
                attempt = 0; // reset retry counter once bytes flow again

                let mut guard = seg_state.lock().unwrap();
                guard[seg_idx].downloaded = downloaded;
                if !use_range {
                    let current_total = total_size_shared.load(Ordering::Relaxed);
                    if downloaded > current_total {
                        total_size_shared.store(downloaded, Ordering::Relaxed);
                        guard[seg_idx].end = downloaded;
                    }
                }
            }
        }

        file.flush()
            .await
            .map_err(|e| format!("Disk flush error: {e}"))?;

        if had_stream_error {
            if !use_range {
                // Single-stream without range support cannot safely resume mid-stream
                return Err(format!("Connection dropped: {stream_err_msg}"));
            }
            attempt += 1;
            if attempt > MAX_RETRIES {
                return Err(format!(
                    "Connection dropped after {MAX_RETRIES} retries: {stream_err_msg}"
                ));
            }
            let backoff = Duration::from_secs(1u64 << (attempt - 1).min(4));
            tokio::select! {
                _ = tokio::time::sleep(backoff) => {}
                _ = cancel_rx.changed() => {
                    if *cancel_rx.borrow() { return Ok(()); }
                }
            }
            continue;
        }

        // Segment finished cleanly
        let mut guard = seg_state.lock().unwrap();
        guard[seg_idx].status = "completed".to_string();
        guard[seg_idx].speed_bps = 0;
        if !use_range {
            total_size_shared.store(downloaded, Ordering::Relaxed);
            guard[seg_idx].end = downloaded;
        }
        return Ok(());
    }
}

async fn prepare_part_file(
    path: &Path,
    total_size: u64,
    supports_ranges: bool,
) -> std::io::Result<()> {
    let file = OpenOptions::new()
        .create(true)
        .write(true)
        .open(path)
        .await?;
    if supports_ranges && total_size > 0 {
        let meta = file.metadata().await?;
        if meta.len() < total_size {
            file.set_len(total_size).await?;
        }
    }
    Ok(())
}

fn build_segments(total_size: u64, count: usize) -> Vec<DownloadSegment> {
    let n = count.clamp(1, 16);
    if total_size == 0 || n == 1 {
        return vec![DownloadSegment {
            index: 0,
            start: 0,
            end: total_size,
            downloaded: 0,
            speed_bps: 0,
            status: "active".to_string(),
        }];
    }
    let chunk = total_size / n as u64;
    let mut segs = Vec::with_capacity(n);
    for i in 0..n {
        let start = i as u64 * chunk;
        let end = if i == n - 1 {
            total_size
        } else {
            (i + 1) as u64 * chunk
        };
        segs.push(DownloadSegment {
            index: i,
            start,
            end,
            downloaded: 0,
            speed_bps: 0,
            status: "active".to_string(),
        });
    }
    segs
}

fn sum_downloaded(seg_state: &Arc<Mutex<Vec<DownloadSegment>>>) -> u64 {
    seg_state.lock().unwrap().iter().map(|s| s.downloaded).sum()
}

fn build_part_path(save_dir: &str, filename: &str) -> PathBuf {
    PathBuf::from(save_dir).join(format!("{}.idm.part", sanitize_filename(filename)))
}

fn resolve_unique_path(save_dir: &str, filename: &str) -> PathBuf {
    let safe = sanitize_filename(filename);
    let dir = PathBuf::from(save_dir);
    let candidate = dir.join(&safe);
    if !candidate.exists() {
        return candidate;
    }

    let path = Path::new(&safe);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("download");
    let ext = path.extension().and_then(|e| e.to_str());

    for n in 1..10_000 {
        let alt = match ext {
            Some(ext) if !ext.is_empty() => format!("{stem} ({n}).{ext}"),
            _ => format!("{stem} ({n})"),
        };
        let p = dir.join(alt);
        if !p.exists() {
            return p;
        }
    }
    candidate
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
        "download.bin".to_string()
    } else {
        cleaned
    }
}

fn parse_content_range_total(header_val: &str) -> Option<u64> {
    let slash = header_val.rfind('/')?;
    let total = header_val[slash + 1..].trim();
    if total == "*" {
        return None;
    }
    total.parse::<u64>().ok()
}

fn extract_filename_from_disposition(headers: &reqwest::header::HeaderMap) -> Option<String> {
    let val = headers.get(CONTENT_DISPOSITION)?.to_str().ok()?;
    for part in val.split(';') {
        let trimmed = part.trim();
        if let Some(rest) = trimmed.strip_prefix("filename*=") {
            if let Some(encoded) = rest.split("''").nth(1) {
                return Some(encoded.trim_matches('"').replace("%20", " "));
            }
        }
        if let Some(rest) = trimmed.strip_prefix("filename=") {
            let name = rest.trim_matches('"').trim();
            if !name.is_empty() {
                return Some(name.to_string());
            }
        }
    }
    None
}

fn is_validator_changed(
    old_etag: Option<&str>,
    new_etag: Option<&str>,
    old_lm: Option<&str>,
    new_lm: Option<&str>,
) -> bool {
    if let (Some(o), Some(n)) = (old_etag, new_etag) {
        return o != n;
    }
    if let (Some(o), Some(n)) = (old_lm, new_lm) {
        return o != n;
    }
    false
}

fn parse_custom_headers(json: Option<&str>) -> HashMap<String, String> {
    json.and_then(|s| serde_json::from_str::<HashMap<String, String>>(s).ok())
        .unwrap_or_default()
}

fn compute_global_limit_from_map(settings: &HashMap<String, String>) -> u64 {
    let enabled = settings
        .get("global_speed_limit_enabled")
        .map(|v| v == "true")
        .unwrap_or(false);
    if !enabled {
        return 0;
    }
    settings
        .get("global_speed_limit_bps")
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(5_242_880)
}
