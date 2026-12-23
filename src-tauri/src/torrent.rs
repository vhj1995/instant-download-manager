use crate::db::Database;
use crate::models::{
    CreateDownloadInput, CreateTorrentInput, DownloadItem, DownloadProgressEvent,
    DownloadSegment, TorrentFileInfo, TorrentInspectResult, TorrentPeerStats,
};
use librqbit::api::TorrentIdOrHash;
use librqbit::{
    AddTorrent, AddTorrentOptions, AddTorrentResponse, Session, TorrentStatsState,
};
type TorrentId = usize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::{Mutex, OnceCell};
use tokio::time::{Duration, Instant};

struct ActiveTorrent {
    torrent_id: TorrentId,
    info_hash: String,
    seed_on_complete: bool,
    cancel_tx: tokio::sync::oneshot::Sender<()>,
}

pub struct TorrentManager {
    app: AppHandle,
    db: Arc<Database>,
    default_dir: PathBuf,
    session: OnceCell<Arc<Session>>,
    active: Mutex<HashMap<String, ActiveTorrent>>,
}

impl TorrentManager {
    pub fn new(app: AppHandle, db: Arc<Database>, default_dir: PathBuf) -> Arc<Self> {
        Arc::new(Self {
            app,
            db,
            default_dir,
            session: OnceCell::new(),
            active: Mutex::new(HashMap::new()),
        })
    }

    async fn get_session(&self) -> Result<Arc<Session>, String> {
        let dir = self.default_dir.clone();
        self.session
            .get_or_try_init(|| async move {
                let _ = tokio::fs::create_dir_all(&dir).await;
                Session::new(dir)
                    .await
                    .map_err(|e| format!("Failed to initialize BitTorrent session: {e}"))
            })
            .await
            .map(Arc::clone)
    }

    /// Inspects a `magnet:` URI or local `.torrent` file path without starting the download.
    pub async fn inspect(&self, source: &str) -> Result<TorrentInspectResult, String> {
        let session = self.get_session().await?;
        let trimmed = source.trim();
        let add_source = build_add_torrent(trimmed)?;

        let resp = tokio::time::timeout(
            Duration::from_secs(60),
            session.add_torrent(
                add_source,
                Some(AddTorrentOptions {
                    list_only: true,
                    ..Default::default()
                }),
            ),
        )
        .await
        .map_err(|_| {
            "Timed out fetching torrent metadata from peers (60s). Please check trackers/connectivity and try again.".to_string()
        })?
        .map_err(|e| format!("Failed to inspect torrent: {e}"))?;

        match resp {
            AddTorrentResponse::ListOnly(list) => {
                let name = list
                    .info
                    .name()
                    .map(|n| n.into_owned())
                    .unwrap_or_else(|| "torrent-download".to_string());
                let mut files = Vec::new();
                let mut total_size = 0u64;

                for (index, details) in list.info.iter_file_details().enumerate() {
                    total_size = total_size.saturating_add(details.len);
                    files.push(TorrentFileInfo {
                        index,
                        path: details.filename.to_string(),
                        size: details.len,
                    });
                }

                let trackers = extract_magnet_trackers(trimmed);
                Ok(TorrentInspectResult {
                    source: trimmed.to_string(),
                    name,
                    info_hash: list.info_hash.as_string(),
                    total_size,
                    files,
                    trackers,
                })
            }
            AddTorrentResponse::AlreadyManaged(_, handle) => {
                let stats = handle.stats();
                let name = handle
                    .name()
                    .unwrap_or_else(|| "torrent-download".to_string());
                let trackers = handle
                    .shared()
                    .trackers
                    .iter()
                    .map(|u| u.to_string())
                    .collect();
                let files = handle
                    .with_metadata(|meta| {
                        meta.info
                            .iter_file_details()
                            .enumerate()
                            .map(|(index, details)| TorrentFileInfo {
                                index,
                                path: details.filename.to_string(),
                                size: details.len,
                            })
                            .collect::<Vec<TorrentFileInfo>>()
                    })
                    .unwrap_or_default();
                let total_size = if stats.total_bytes > 0 {
                    stats.total_bytes
                } else {
                    files.iter().map(|f| f.size).sum()
                };
                Ok(TorrentInspectResult {
                    source: trimmed.to_string(),
                    name,
                    info_hash: handle.shared().info_hash.as_string(),
                    total_size,
                    files,
                    trackers,
                })
            }
            AddTorrentResponse::Added(_, _) => {
                Err("Unexpected response while listing torrent files.".to_string())
            }
        }
    }

    pub async fn start_new_torrent(
        self: &Arc<Self>,
        input: CreateTorrentInput,
    ) -> Result<DownloadItem, String> {
        let meta = serde_json::json!({
            "kind": "torrent",
            "info_hash": input.info_hash.unwrap_or_default(),
            "selected_files": input.selected_files,
            "seed_on_complete": input.seed_on_complete,
            "trackers": input.trackers.unwrap_or_default(),
            "files": input.files.unwrap_or_default(),
        });

        let item = self
            .db
            .create_download(CreateDownloadInput {
                url: input.source.trim().to_string(),
                filename: input.name.trim().to_string(),
                save_path: input.save_path.trim().to_string(),
                category: "torrents".to_string(),
                queue_id: input.queue_id,
                max_connections: 1,
                speed_limit_bps: Some(0),
                total_size: Some(input.total_size),
                start_immediately: true,
                custom_headers: None,
                extra_meta_json: Some(meta.to_string()),
            })
            .map_err(|e| e.to_string())?;

        self.start_or_resume_torrent(&item.id).await?;
        self.db
            .get_download(&item.id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Torrent record missing.".to_string())
    }

    pub async fn start_or_resume_torrent(self: &Arc<Self>, id: &str) -> Result<(), String> {
        let item = self
            .db
            .get_download(id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Torrent not found.".to_string())?;

        let meta_val: Value = item
            .extra_meta_json
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_else(|| serde_json::json!({}));

        let selected_files: Option<Vec<usize>> = meta_val
            .get("selected_files")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_u64().map(|n| n as usize))
                    .collect::<Vec<usize>>()
            })
            .filter(|v| !v.is_empty());

        let seed_on_complete = meta_val
            .get("seed_on_complete")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        let session = self.get_session().await?;
        let add_source = build_add_torrent(&item.url)?;
        let _ = tokio::fs::create_dir_all(&item.save_path).await;

        let resp = session
            .add_torrent(
                add_source,
                Some(AddTorrentOptions {
                    overwrite: true,
                    only_files: selected_files.clone(),
                    output_folder: Some(item.save_path.clone()),
                    ..Default::default()
                }),
            )
            .await
            .map_err(|e| format!("Failed to start torrent: {e}"))?;

        let (tid, handle) = match resp {
            AddTorrentResponse::Added(tid, h) => (tid, h),
            AddTorrentResponse::AlreadyManaged(tid, h) => {
                let _ = session.unpause(&h).await;
                (tid, h)
            }
            AddTorrentResponse::ListOnly(_) => {
                return Err("Torrent opened in list-only mode unexpectedly.".to_string());
            }
        };

        let info_hash = handle.shared().info_hash.as_string();
        let trackers: Vec<String> = handle
            .shared()
            .trackers
            .iter()
            .map(|u| u.to_string())
            .collect();

        let existing_files = meta_val
            .get("files")
            .cloned()
            .unwrap_or_else(|| serde_json::json!([]));

        let updated_meta = serde_json::json!({
            "kind": "torrent",
            "info_hash": info_hash,
            "selected_files": selected_files.unwrap_or_default(),
            "seed_on_complete": seed_on_complete,
            "trackers": trackers,
            "files": existing_files,
        })
        .to_string();
        let _ = self.db.update_download_extra_meta(id, &updated_meta);
        let _ = self.db.set_download_status(id, "downloading", None);

        let (cancel_tx, mut cancel_rx) = tokio::sync::oneshot::channel::<()>();
        {
            let mut active = self.active.lock().await;
            if let Some(prev) = active.insert(
                id.to_string(),
                ActiveTorrent {
                    torrent_id: tid,
                    info_hash: info_hash.clone(),
                    seed_on_complete,
                    cancel_tx,
                },
            ) {
                let _ = prev.cancel_tx.send(());
            }
        }

        let manager = Arc::clone(self);
        let dl_id = id.to_string();
        let item_clone = item.clone();

        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_millis(500));
            let mut last_db_write = Instant::now();
            let mut notified_done = false;

            loop {
                tokio::select! {
                    _ = &mut cancel_rx => {
                        let _ = session.pause(&handle).await;
                        let stats = handle.stats();
                        let segs = build_file_segments(&stats.file_progress, stats.total_bytes, "paused");
                        let segs_json = serde_json::to_string(&segs).unwrap_or_else(|_| "[]".into());
                        let _ = manager.db.save_download_state(
                            &dl_id,
                            stats.progress_bytes,
                            stats.total_bytes,
                            "paused",
                            &segs_json,
                            0,
                            None,
                        );
                        manager.emit_progress(
                            &item_clone,
                            stats.progress_bytes,
                            stats.total_bytes,
                            0,
                            None,
                            "paused",
                            segs,
                            None,
                            Some(updated_meta.clone()),
                        );
                        break;
                    }
                    _ = ticker.tick() => {
                        let stats = handle.stats();
                        let dl_speed = stats
                            .live
                            .as_ref()
                            .map(|l| l.download_speed.as_bytes())
                            .unwrap_or(0);

                        let is_seed_now = manager
                            .active
                            .lock()
                            .await
                            .get(&dl_id)
                            .map(|t| t.seed_on_complete)
                            .unwrap_or(false);

                        let status_str = if stats.error.is_some() {
                            "error"
                        } else if stats.finished {
                            if is_seed_now { "seeding" } else { "completed" }
                        } else if matches!(stats.state, TorrentStatsState::Paused) {
                            "paused"
                        } else {
                            "downloading"
                        };

                        let seg_status = match status_str {
                            "completed" | "seeding" => "completed",
                            "paused" => "paused",
                            "error" => "error",
                            _ => "active",
                        };

                        let segs = build_file_segments(&stats.file_progress, stats.total_bytes, seg_status);
                        let eta = if dl_speed > 0 && stats.total_bytes > stats.progress_bytes {
                            Some((stats.total_bytes - stats.progress_bytes) / dl_speed)
                        } else if stats.finished {
                            Some(0)
                        } else {
                            None
                        };

                        manager.emit_progress(
                            &item_clone,
                            stats.progress_bytes,
                            stats.total_bytes,
                            dl_speed,
                            eta,
                            status_str,
                            segs.clone(),
                            stats.error.clone(),
                            Some(updated_meta.clone()),
                        );

                        if last_db_write.elapsed() >= Duration::from_millis(1200) || stats.finished || stats.error.is_some() {
                            last_db_write = Instant::now();
                            let segs_json = serde_json::to_string(&segs).unwrap_or_else(|_| "[]".into());
                            let _ = manager.db.save_download_state(
                                &dl_id,
                                stats.progress_bytes,
                                stats.total_bytes,
                                status_str,
                                &segs_json,
                                dl_speed,
                                stats.error.as_deref(),
                            );
                        }

                        if stats.finished && !notified_done {
                            notified_done = true;
                            let _ = manager
                                .app
                                .notification()
                                .builder()
                                .title("Torrent complete")
                                .body(format!(
                                    "{}{}",
                                    item_clone.filename,
                                    if is_seed_now { " (seeding)" } else { "" }
                                ))
                                .show();

                            // Stop seeding on completion by default
                            if !is_seed_now {
                                let _ = session.pause(&handle).await;
                                break;
                            }
                        }

                        if stats.error.is_some() {
                            break;
                        }
                    }
                }
            }

            let mut active = manager.active.lock().await;
            active.remove(&dl_id);
        });

        Ok(())
    }

    pub async fn pause(&self, id: &str) -> bool {
        let entry = {
            let mut active = self.active.lock().await;
            active.remove(id)
        };
        if let Some(t) = entry {
            let _ = t.cancel_tx.send(());
            return true;
        }
        false
    }

    pub async fn is_active(&self, id: &str) -> bool {
        self.active.lock().await.contains_key(id)
    }

    pub async fn set_seeding(&self, id: &str, seed: bool) -> Result<(), String> {
        let mut stop_now: Option<(TorrentId, tokio::sync::oneshot::Sender<()>)> = None;
        {
            let mut active = self.active.lock().await;
            if let Some(t) = active.get_mut(id) {
                t.seed_on_complete = seed;
            }
            if !seed {
                if let (Some(t), Some(session)) = (active.get(id), self.session.get()) {
                    if let Some(handle) = session.get(TorrentIdOrHash::Id(t.torrent_id)) {
                        if handle.stats().finished {
                            let tid = t.torrent_id;
                            if let Some(removed) = active.remove(id) {
                                stop_now = Some((tid, removed.cancel_tx));
                            }
                        }
                    }
                }
            }
        }
        if let Ok(Some(item)) = self.db.get_download(id) {
            let mut meta: Value = item
                .extra_meta_json
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_else(|| serde_json::json!({ "kind": "torrent" }));
            if let Some(obj) = meta.as_object_mut() {
                obj.insert("seed_on_complete".to_string(), Value::Bool(seed));
            }
            let meta_str = meta.to_string();
            let _ = self.db.update_download_extra_meta(id, &meta_str);

            if let Some((tid, cancel_tx)) = stop_now {
                drop(cancel_tx);
                if let Some(session) = self.session.get() {
                    if let Some(handle) = session.get(TorrentIdOrHash::Id(tid)) {
                        let _ = session.pause(&handle).await;
                        let stats = handle.stats();
                        let segs = build_file_segments(&stats.file_progress, stats.total_bytes, "completed");
                        let segs_json = serde_json::to_string(&segs).unwrap_or_else(|_| "[]".into());
                        let _ = self.db.save_download_state(
                            id,
                            stats.progress_bytes,
                            stats.total_bytes,
                            "completed",
                            &segs_json,
                            0,
                            None,
                        );
                        self.emit_progress(
                            &item,
                            stats.progress_bytes,
                            stats.total_bytes,
                            0,
                            Some(0),
                            "completed",
                            segs,
                            None,
                            Some(meta_str),
                        );
                    }
                }
            } else if !seed && item.status == "seeding" {
                let _ = self.db.set_download_status(id, "completed", None);
                self.emit_progress(
                    &item,
                    item.downloaded_size,
                    item.total_size,
                    0,
                    Some(0),
                    "completed",
                    Vec::new(),
                    None,
                    Some(meta_str),
                );
            }
        }
        Ok(())
    }

    pub async fn get_peer_stats(&self, id: &str) -> Result<TorrentPeerStats, String> {
        let item = self
            .db
            .get_download(id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Torrent not found.".to_string())?;

        let meta: Value = item
            .extra_meta_json
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_else(|| serde_json::json!({}));

        let seed_on_complete = meta
            .get("seed_on_complete")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let fallback_hash = meta
            .get("info_hash")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let fallback_trackers: Vec<String> = meta
            .get("trackers")
            .and_then(|v| v.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default();

        let active_tid = self.active.lock().await.get(id).map(|t| (t.torrent_id, t.info_hash.clone()));

        if let (Some((tid, hash)), Some(session)) = (active_tid, self.session.get()) {
            if let Some(handle) = session.get(TorrentIdOrHash::Id(tid)) {
                let stats = handle.stats();
                let trackers: Vec<String> = handle
                    .shared()
                    .trackers
                    .iter()
                    .map(|u| u.to_string())
                    .collect();
                let (peers_live, peers_queued, peers_seen, up_speed, down_speed) =
                    match stats.live {
                        Some(live) => (
                            live.snapshot.peer_stats.live,
                            live.snapshot.peer_stats.queued,
                            live.snapshot.peer_stats.seen,
                            live.upload_speed.as_bytes(),
                            live.download_speed.as_bytes(),
                        ),
                        None => (0, 0, 0, 0, 0),
                    };

                return Ok(TorrentPeerStats {
                    id: id.to_string(),
                    info_hash: hash,
                    peers_live,
                    peers_queued,
                    peers_seen,
                    upload_speed_bps: up_speed,
                    uploaded_bytes: stats.uploaded_bytes,
                    download_speed_bps: down_speed,
                    seed_on_complete,
                    trackers: if trackers.is_empty() {
                        fallback_trackers
                    } else {
                        trackers
                    },
                    state: stats.state.to_string(),
                });
            }
        }

        Ok(TorrentPeerStats {
            id: id.to_string(),
            info_hash: fallback_hash,
            peers_live: 0,
            peers_queued: 0,
            peers_seen: 0,
            upload_speed_bps: 0,
            uploaded_bytes: 0,
            download_speed_bps: 0,
            seed_on_complete,
            trackers: fallback_trackers,
            state: item.status,
        })
    }

    pub async fn remove(&self, id: &str, delete_files: bool) {
        let entry = {
            let mut active = self.active.lock().await;
            active.remove(id)
        };
        if let Some(t) = entry {
            let _ = t.cancel_tx.send(());
            if let Some(session) = self.session.get() {
                let _ = session
                    .delete(TorrentIdOrHash::Id(t.torrent_id), delete_files)
                    .await;
            }
        }
    }

    pub async fn shutdown(&self) {
        let tasks: Vec<ActiveTorrent> = {
            let mut active = self.active.lock().await;
            active.drain().map(|(_, v)| v).collect()
        };
        for t in tasks {
            let _ = t.cancel_tx.send(());
        }
        if let Some(session) = self.session.get() {
            session.stop().await;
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
        segments: Vec<DownloadSegment>,
        error_message: Option<String>,
        extra_meta_json: Option<String>,
    ) {
        let event = DownloadProgressEvent {
            id: item.id.clone(),
            downloaded_size: downloaded,
            total_size: total,
            speed_bps,
            eta_secs,
            status: status.to_string(),
            segments,
            supports_ranges: true,
            filename: item.filename.clone(),
            error_message,
            extra_meta_json,
        };
        let _ = self.app.emit("download-progress", &event);
    }
}

fn build_add_torrent(source: &str) -> Result<AddTorrent<'static>, String> {
    if source.to_lowercase().starts_with("magnet:")
        || source.starts_with("http://")
        || source.starts_with("https://")
    {
        Ok(AddTorrent::from_url(source.to_string()))
    } else {
        AddTorrent::from_local_filename(source).map_err(|e| format!("Invalid .torrent file: {e}"))
    }
}

fn build_file_segments(file_progress: &[u64], total_bytes: u64, status: &str) -> Vec<DownloadSegment> {
    if file_progress.is_empty() {
        return vec![DownloadSegment {
            index: 0,
            start: 0,
            end: total_bytes,
            downloaded: 0,
            speed_bps: 0,
            status: status.to_string(),
        }];
    }
    let count = file_progress.len().min(16);
    let mut segs = Vec::with_capacity(count);
    let mut offset = 0u64;
    let avg = if count > 0 { total_bytes / count as u64 } else { 0 };
    for (i, &prog) in file_progress.iter().take(count).enumerate() {
        let end = if i == count - 1 {
            total_bytes.max(offset + prog)
        } else {
            (offset + avg.max(prog)).min(total_bytes.max(offset + prog))
        };
        segs.push(DownloadSegment {
            index: i,
            start: offset,
            end,
            downloaded: prog,
            speed_bps: 0,
            status: if status == "completed" {
                "completed".to_string()
            } else {
                status.to_string()
            },
        });
        offset = end;
    }
    segs
}

fn extract_magnet_trackers(magnet: &str) -> Vec<String> {
    let Some(query) = magnet.split('?').nth(1) else {
        return Vec::new();
    };
    let mut trackers = Vec::new();
    for pair in query.split('&') {
        if let Some(raw) = pair.strip_prefix("tr=") {
            let decoded = url::form_urlencoded::parse(format!("x={raw}").as_bytes())
                .next()
                .map(|(_, v)| v.into_owned())
                .unwrap_or_else(|| raw.to_string());
            if !decoded.is_empty() {
                trackers.push(decoded);
            }
        }
    }
    trackers
}
