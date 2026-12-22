use crate::db::Database;
use crate::engine::DownloadManager;
use chrono::{Local, NaiveTime, Timelike};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::time::Duration;

/// Periodically enforces queue concurrency limits and optional start/stop time windows.
pub fn spawn_queue_scheduler(db: Arc<Database>, manager: Arc<DownloadManager>) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(3));
        loop {
            interval.tick().await;

            let Ok(queues) = db.list_queues() else { continue };
            let Ok(downloads) = db.list_downloads() else { continue };

            let active_ids = manager.active_ids().await;
            let mut active_by_queue: HashMap<String, usize> = HashMap::new();
            for item in &downloads {
                if active_ids.contains(&item.id) {
                    if let Some(qid) = &item.queue_id {
                        *active_by_queue.entry(qid.clone()).or_insert(0) += 1;
                    }
                }
            }

            let now = Local::now();
            let current_minutes = now.hour() * 60 + now.minute();

            for queue in queues {
                let in_window = is_within_window(
                    current_minutes,
                    queue.start_time.as_deref(),
                    queue.end_time.as_deref(),
                );

                // If queue has a schedule window and we are outside it, pause its active items
                if (!queue.enabled || !in_window) && (queue.start_time.is_some() || !queue.enabled)
                {
                    if queue.start_time.is_some() && !in_window {
                        for item in &downloads {
                            if item.queue_id.as_deref() == Some(&queue.id)
                                && active_ids.contains(&item.id)
                            {
                                let _ = manager.pause_download(&item.id).await;
                            }
                        }
                    }
                    continue;
                }

                if !queue.enabled || !in_window {
                    continue;
                }

                let running = *active_by_queue.get(&queue.id).unwrap_or(&0);
                let max_slots = queue.max_concurrent.max(1) as usize;
                if running >= max_slots {
                    continue;
                }

                let mut slots_free = max_slots - running;
                // FIFO by created_at (list_downloads is DESC, so reverse)
                for item in downloads.iter().rev() {
                    if slots_free == 0 {
                        break;
                    }
                    if item.queue_id.as_deref() == Some(&queue.id)
                        && item.status == "queued"
                        && item.category != "torrents"
                        && !item
                            .extra_meta_json
                            .as_deref()
                            .map(|s| s.contains("\"kind\":\"video\""))
                            .unwrap_or(false)
                        && !active_ids.contains(&item.id)
                    {
                        if manager.start_download(item.id.clone()).await.is_ok() {
                            slots_free -= 1;
                        }
                    }
                }
            }
        }
    });
}

fn is_within_window(current_minutes: u32, start: Option<&str>, end: Option<&str>) -> bool {
    let (Some(start_str), Some(end_str)) = (start, end) else {
        return true;
    };
    let (Some(s), Some(e)) = (parse_hhmm(start_str), parse_hhmm(end_str)) else {
        return true;
    };
    if s == e {
        return true;
    }
    if s < e {
        current_minutes >= s && current_minutes < e
    } else {
        // Overnight window (e.g., 22:00 to 06:00)
        current_minutes >= s || current_minutes < e
    }
}

fn parse_hhmm(val: &str) -> Option<u32> {
    let t = NaiveTime::parse_from_str(val.trim(), "%H:%M").ok()?;
    Some(t.hour() * 60 + t.minute())
}
