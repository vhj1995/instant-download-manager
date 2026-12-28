use crate::models::{CreateDownloadInput, DownloadItem, DownloadQueue};
use chrono::Utc;
use rusqlite::{params, Connection, Result};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

pub struct Database {
    pub conn: Mutex<Connection>,
    pub path: PathBuf,
    pub portable: bool,
}

impl Database {
    pub fn init(app_data_dir: PathBuf, default_downloads_dir: &str) -> Result<Arc<Self>> {
        let (db_path, portable) = resolve_db_path(app_data_dir);
        if let Some(parent) = db_path.parent() {
            let _ = fs::create_dir_all(parent);
        }

        let conn = Connection::open(&db_path)?;
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;

        let db = Arc::new(Self {
            conn: Mutex::new(conn),
            path: db_path,
            portable,
        });
        db.create_tables()?;
        db.migrate_columns()?;
        db.cleanup_phase1_mocks()?;
        db.normalize_on_startup()?;
        db.seed_defaults(default_downloads_dir)?;
        Ok(db)
    }

    fn create_tables(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS downloads (
                id TEXT PRIMARY KEY,
                url TEXT NOT NULL,
                filename TEXT NOT NULL,
                save_path TEXT NOT NULL,
                total_size INTEGER NOT NULL DEFAULT 0,
                downloaded_size INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'queued',
                category TEXT NOT NULL DEFAULT 'general',
                segments_json TEXT NOT NULL DEFAULT '[]',
                speed_bps INTEGER NOT NULL DEFAULT 0,
                speed_limit_bps INTEGER NOT NULL DEFAULT 0,
                queue_id TEXT,
                max_connections INTEGER NOT NULL DEFAULT 8,
                supports_ranges INTEGER NOT NULL DEFAULT 1,
                etag TEXT,
                last_modified TEXT,
                error_message TEXT,
                custom_headers_json TEXT,
                extra_meta_json TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS queues (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                max_concurrent INTEGER NOT NULL DEFAULT 3,
                speed_limit_bps INTEGER NOT NULL DEFAULT 0,
                start_time TEXT,
                end_time TEXT,
                enabled INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            ",
        )?;
        Ok(())
    }

    fn migrate_columns(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let additions = [
            "ALTER TABLE downloads ADD COLUMN speed_bps INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE downloads ADD COLUMN speed_limit_bps INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE downloads ADD COLUMN queue_id TEXT",
            "ALTER TABLE downloads ADD COLUMN max_connections INTEGER NOT NULL DEFAULT 8",
            "ALTER TABLE downloads ADD COLUMN supports_ranges INTEGER NOT NULL DEFAULT 1",
            "ALTER TABLE downloads ADD COLUMN etag TEXT",
            "ALTER TABLE downloads ADD COLUMN last_modified TEXT",
            "ALTER TABLE downloads ADD COLUMN error_message TEXT",
            "ALTER TABLE downloads ADD COLUMN custom_headers_json TEXT",
            "ALTER TABLE downloads ADD COLUMN extra_meta_json TEXT",
            "ALTER TABLE downloads ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''",
        ];
        for sql in additions {
            // Safe idempotent migration: ignore "duplicate column name" errors
            let _ = conn.execute(sql, []);
        }
        Ok(())
    }

    /// Removes Phase 1 mock seed rows once real HTTP downloading is active.
    fn cleanup_phase1_mocks(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM downloads WHERE id LIKE 'mock-%'", [])?;
        Ok(())
    }

    /// Ensures items left mid-download when the app closed cleanly resume as paused.
    fn normalize_on_startup(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE downloads SET status = 'paused', speed_bps = 0, updated_at = ?1 WHERE status = 'downloading'",
            params![now],
        )?;
        Ok(())
    }

    fn seed_defaults(&self, default_downloads_dir: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = Utc::now().to_rfc3339();

        let default_settings: [(&str, &str); 16] = [
            ("theme", "dark"),
            ("ui_theme", "ios"),
            ("vibrancy_mode", "mica"),
            ("default_save_path", default_downloads_dir),
            ("default_connections", "8"),
            ("global_speed_limit_enabled", "false"),
            ("global_speed_limit_bps", "5242880"),
            ("clipboard_monitor_enabled", "true"),
            ("minimize_to_tray", "true"),
            ("auto_start_downloads", "true"),
            ("show_segment_details", "true"),
            ("disable_seeding_after_complete", "true"),
            ("ytdlp_path", ""),
            ("instagram_cookies_path", ""),
            ("launch_on_startup", "false"),
            ("start_minimized_to_tray", "false"),
        ];

        for (key, value) in default_settings {
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?1, ?2)",
                params![key, value],
            )?;
        }

        let queue_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM queues", [], |row| row.get(0))?;
        if queue_count == 0 {
            conn.execute(
                "INSERT INTO queues (id, name, max_concurrent, speed_limit_bps, start_time, end_time, enabled, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    "queue-main",
                    "Main Queue",
                    3,
                    0i64,
                    Option::<String>::None,
                    Option::<String>::None,
                    1,
                    &now
                ],
            )?;
            conn.execute(
                "INSERT INTO queues (id, name, max_concurrent, speed_limit_bps, start_time, end_time, enabled, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    "queue-night",
                    "Night Batch",
                    2,
                    2_621_440i64,
                    Some("01:00"),
                    Some("06:30"),
                    1,
                    &now
                ],
            )?;
        }

        Ok(())
    }

    fn map_download(row: &rusqlite::Row<'_>) -> Result<DownloadItem> {
        Ok(DownloadItem {
            id: row.get(0)?,
            url: row.get(1)?,
            filename: row.get(2)?,
            save_path: row.get(3)?,
            total_size: row.get::<_, i64>(4)?.max(0) as u64,
            downloaded_size: row.get::<_, i64>(5)?.max(0) as u64,
            status: row.get(6)?,
            category: row.get(7)?,
            segments_json: row.get(8)?,
            speed_bps: row.get::<_, i64>(9)?.max(0) as u64,
            speed_limit_bps: row.get::<_, i64>(10)?.max(0) as u64,
            queue_id: row.get(11)?,
            max_connections: row.get::<_, i64>(12)?.clamp(1, 16) as u32,
            supports_ranges: row.get::<_, i64>(13)? != 0,
            etag: row.get(14)?,
            last_modified: row.get(15)?,
            error_message: row.get(16)?,
            custom_headers_json: row.get(17)?,
            extra_meta_json: row.get(18)?,
            created_at: row.get(19)?,
            updated_at: row.get(20)?,
        })
    }

    const DOWNLOAD_SELECT: &'static str =
        "SELECT id, url, filename, save_path, total_size, downloaded_size, status, category,
                segments_json, speed_bps, speed_limit_bps, queue_id, max_connections,
                supports_ranges, etag, last_modified, error_message, custom_headers_json,
                extra_meta_json, created_at, updated_at
         FROM downloads";

    pub fn list_downloads(&self) -> Result<Vec<DownloadItem>> {
        let conn = self.conn.lock().unwrap();
        let sql = format!("{} ORDER BY created_at DESC", Self::DOWNLOAD_SELECT);
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([], Self::map_download)?;
        let mut items = Vec::new();
        for item in rows {
            items.push(item?);
        }
        Ok(items)
    }

    pub fn list_downloads_by_status(&self, status: &str) -> Result<Vec<DownloadItem>> {
        let conn = self.conn.lock().unwrap();
        let sql = format!(
            "{} WHERE status = ?1 ORDER BY created_at ASC",
            Self::DOWNLOAD_SELECT
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params![status], Self::map_download)?;
        let mut items = Vec::new();
        for item in rows {
            items.push(item?);
        }
        Ok(items)
    }

    pub fn get_download(&self, id: &str) -> Result<Option<DownloadItem>> {
        let conn = self.conn.lock().unwrap();
        let sql = format!("{} WHERE id = ?1", Self::DOWNLOAD_SELECT);
        let item = conn
            .query_row(&sql, params![id], Self::map_download)
            .ok();
        Ok(item)
    }

    pub fn has_url(&self, url: &str) -> Result<bool> {
        let conn = self.conn.lock().unwrap();
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM downloads WHERE url = ?1",
            params![url.trim()],
            |row| row.get(0),
        )?;
        Ok(count > 0)
    }

    pub fn create_download(&self, input: CreateDownloadInput) -> Result<DownloadItem> {
        let conn = self.conn.lock().unwrap();
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let conns = input.max_connections.clamp(1, 16);
        let total_size = input.total_size.unwrap_or(0);
        let speed_limit_bps = input.speed_limit_bps.unwrap_or(0);
        let custom_headers_json = input
            .custom_headers
            .as_ref()
            .filter(|h| !h.is_empty())
            .and_then(|h| serde_json::to_string(h).ok());

        let item = DownloadItem {
            id: id.clone(),
            url: input.url.trim().to_string(),
            filename: input.filename.trim().to_string(),
            save_path: input.save_path.trim().to_string(),
            total_size,
            downloaded_size: 0,
            status: "queued".to_string(),
            category: input.category,
            segments_json: "[]".to_string(),
            speed_bps: 0,
            speed_limit_bps,
            queue_id: input.queue_id,
            max_connections: conns,
            supports_ranges: true,
            etag: None,
            last_modified: None,
            error_message: None,
            custom_headers_json,
            extra_meta_json: input.extra_meta_json,
            created_at: now.clone(),
            updated_at: now,
        };

        conn.execute(
            "INSERT INTO downloads
             (id, url, filename, save_path, total_size, downloaded_size, status, category,
              segments_json, speed_bps, speed_limit_bps, queue_id, max_connections,
              supports_ranges, etag, last_modified, error_message, custom_headers_json,
              extra_meta_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)",
            params![
                item.id,
                item.url,
                item.filename,
                item.save_path,
                item.total_size as i64,
                item.downloaded_size as i64,
                item.status,
                item.category,
                item.segments_json,
                item.speed_bps as i64,
                item.speed_limit_bps as i64,
                item.queue_id,
                item.max_connections as i64,
                if item.supports_ranges { 1 } else { 0 },
                item.etag,
                item.last_modified,
                item.error_message,
                item.custom_headers_json,
                item.extra_meta_json,
                item.created_at,
                item.updated_at,
            ],
        )?;

        Ok(item)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_download_metadata(
        &self,
        id: &str,
        filename: &str,
        total_size: u64,
        supports_ranges: bool,
        etag: Option<&str>,
        last_modified: Option<&str>,
        segments_json: &str,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE downloads
             SET filename = ?1, total_size = ?2, supports_ranges = ?3,
                 etag = ?4, last_modified = ?5, segments_json = ?6, updated_at = ?7
             WHERE id = ?8",
            params![
                filename,
                total_size as i64,
                if supports_ranges { 1 } else { 0 },
                etag,
                last_modified,
                segments_json,
                now,
                id
            ],
        )?;
        Ok(())
    }

    pub fn save_download_state(
        &self,
        id: &str,
        downloaded_size: u64,
        total_size: u64,
        status: &str,
        segments_json: &str,
        speed_bps: u64,
        error_message: Option<&str>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE downloads
             SET downloaded_size = ?1, total_size = ?2, status = ?3,
                 segments_json = ?4, speed_bps = ?5, error_message = ?6, updated_at = ?7
             WHERE id = ?8",
            params![
                downloaded_size as i64,
                total_size as i64,
                status,
                segments_json,
                speed_bps as i64,
                error_message,
                now,
                id
            ],
        )?;
        Ok(())
    }

    pub fn set_download_status(
        &self,
        id: &str,
        status: &str,
        error_message: Option<&str>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE downloads SET status = ?1, speed_bps = 0, error_message = ?2, updated_at = ?3 WHERE id = ?4",
            params![status, error_message, now, id],
        )?;
        Ok(())
    }

    pub fn update_download_extra_meta(&self, id: &str, extra_meta_json: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE downloads SET extra_meta_json = ?1, updated_at = ?2 WHERE id = ?3",
            params![extra_meta_json, now, id],
        )?;
        Ok(())
    }

    pub fn update_download_speed_limit(&self, id: &str, speed_limit_bps: u64) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE downloads SET speed_limit_bps = ?1, updated_at = ?2 WHERE id = ?3",
            params![speed_limit_bps as i64, now, id],
        )?;
        Ok(())
    }

    pub fn delete_download(&self, id: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM downloads WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn list_queues(&self) -> Result<Vec<DownloadQueue>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, max_concurrent, speed_limit_bps, start_time, end_time, enabled, created_at
             FROM queues
             ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(DownloadQueue {
                id: row.get(0)?,
                name: row.get(1)?,
                max_concurrent: row.get::<_, i64>(2)?.max(1) as u32,
                speed_limit_bps: row.get::<_, i64>(3)?.max(0) as u64,
                start_time: row.get(4)?,
                end_time: row.get(5)?,
                enabled: row.get::<_, i64>(6)? != 0,
                created_at: row.get(7)?,
            })
        })?;

        let mut queues = Vec::new();
        for q in rows {
            queues.push(q?);
        }
        Ok(queues)
    }

    pub fn upsert_queue(&self, queue: DownloadQueue) -> Result<DownloadQueue> {
        let conn = self.conn.lock().unwrap();
        let id = if queue.id.trim().is_empty() {
            Uuid::new_v4().to_string()
        } else {
            queue.id.clone()
        };
        let created_at = if queue.created_at.trim().is_empty() {
            Utc::now().to_rfc3339()
        } else {
            queue.created_at.clone()
        };
        let saved = DownloadQueue {
            id,
            created_at,
            ..queue
        };
        conn.execute(
            "INSERT INTO queues (id, name, max_concurrent, speed_limit_bps, start_time, end_time, enabled, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               max_concurrent = excluded.max_concurrent,
               speed_limit_bps = excluded.speed_limit_bps,
               start_time = excluded.start_time,
               end_time = excluded.end_time,
               enabled = excluded.enabled",
            params![
                saved.id,
                saved.name,
                saved.max_concurrent as i64,
                saved.speed_limit_bps as i64,
                saved.start_time,
                saved.end_time,
                if saved.enabled { 1 } else { 0 },
                saved.created_at,
            ],
        )?;
        Ok(saved)
    }

    pub fn delete_queue(&self, id: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        if id == "queue-main" {
            return Ok(());
        }
        conn.execute(
            "UPDATE downloads SET queue_id = 'queue-main' WHERE queue_id = ?1",
            params![id],
        )?;
        conn.execute("DELETE FROM queues WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn get_settings(&self) -> Result<HashMap<String, String>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare("SELECT key, value FROM settings")?;
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut map = HashMap::new();
        for entry in rows {
            let (k, v) = entry?;
            map.insert(k, v);
        }
        Ok(map)
    }

    pub fn update_settings(
        &self,
        updates: HashMap<String, String>,
    ) -> Result<HashMap<String, String>> {
        {
            let mut conn = self.conn.lock().unwrap();
            let tx = conn.transaction()?;
            {
                let mut stmt = tx.prepare(
                    "INSERT INTO settings (key, value) VALUES (?1, ?2)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                )?;
                for (k, v) in updates {
                    stmt.execute(params![k, v])?;
                }
            }
            tx.commit()?;
        }
        self.get_settings()
    }
}

fn resolve_db_path(app_data_dir: PathBuf) -> (PathBuf, bool) {
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            let flag = exe_dir.join("portable.flag");
            let portable_data = exe_dir.join("data");
            if flag.exists() || portable_data.exists() {
                return (portable_data.join("instant_dm.db"), true);
            }
        }
    }
    (app_data_dir.join("instant_dm.db"), false)
}
