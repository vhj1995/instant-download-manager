mod bridge;
mod clipboard;
mod commands;
mod db;
mod engine;
mod limiter;
mod models;
mod scheduler;
mod startup;
mod torrent;
mod tray;
mod video;

use db::Database;
use engine::DownloadManager;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{Manager, WindowEvent};
use torrent::TorrentManager;
use tray::TrayState;
use video::VideoManager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(TrayState::new())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data directory");

            let default_downloads_dir = app
                .path()
                .download_dir()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|_| "C:\\Downloads".to_string());

            let database = Database::init(app_data_dir, &default_downloads_dir)
                .expect("failed to initialize SQLite database");

            let settings = database.get_settings().unwrap_or_default();
            let vibrancy_mode = settings
                .get("vibrancy_mode")
                .cloned()
                .unwrap_or_else(|| "mica".to_string());
            let is_dark = settings
                .get("theme")
                .map(|t| t == "dark")
                .unwrap_or(true);
            let minimize_to_tray = settings
                .get("minimize_to_tray")
                .map(|v| v != "false")
                .unwrap_or(true);

            if let Some(tray_state) = app.try_state::<TrayState>() {
                tray_state
                    .minimize_to_tray
                    .store(minimize_to_tray, Ordering::Relaxed);
            }

            if let Some(window) = app.get_webview_window("main") {
                commands::apply_window_vibrancy(&window, &vibrancy_mode, is_dark);

                let launch_minimized = std::env::args().any(|a| a == "--minimized")
                    || settings
                        .get("start_minimized_to_tray")
                        .map(|v| v == "true")
                        .unwrap_or(false)
                        && std::env::args().any(|a| a == "--startup");
                if launch_minimized {
                    if commands::is_vibrancy_supported() && minimize_to_tray {
                        let _ = window.hide();
                    } else {
                        let _ = window.minimize();
                    }
                }
            }

            let manager = DownloadManager::new(app.handle().clone(), Arc::clone(&database));
            let video_manager = VideoManager::new(app.handle().clone(), Arc::clone(&database));
            let torrent_manager = TorrentManager::new(
                app.handle().clone(),
                Arc::clone(&database),
                PathBuf::from(&default_downloads_dir),
            );

            // System tray icon & menu
            if let Err(e) = tray::setup_tray(
                app.handle(),
                Arc::clone(&manager),
                Arc::clone(&video_manager),
                Arc::clone(&torrent_manager),
            ) {
                eprintln!("Warning: could not initialize system tray: {e}");
            }

            // Background queue scheduler, clipboard monitor & local 127.0.0.1 browser bridge
            scheduler::spawn_queue_scheduler(Arc::clone(&database), Arc::clone(&manager));
            clipboard::spawn_clipboard_monitor(app.handle().clone(), Arc::clone(&database));
            bridge::spawn_bridge_server(
                app.handle().clone(),
                Arc::clone(&database),
                Arc::clone(&manager),
                Arc::clone(&torrent_manager),
            );

            app.manage(database);
            app.manage(manager);
            app.manage(video_manager);
            app.manage(torrent_manager);
            Ok(())
        })
        .on_window_event(|window, event| {
            // Pop-out progress windows close normally without shutting down or minimizing the main app
            if window.label() != "main" {
                return;
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let (is_quitting, minimize_to_tray) = match app.try_state::<TrayState>() {
                    Some(s) => (
                        s.quitting.load(Ordering::Relaxed),
                        s.minimize_to_tray.load(Ordering::Relaxed),
                    ),
                    None => (false, false),
                };

                if is_quitting {
                    return;
                }

                // Never lock SQLite inside WM_CLOSE — use cached AtomicBool!
                if minimize_to_tray {
                    api.prevent_close();
                    // On virtual/software GPUs, minimize cleanly to taskbar/tray avoid VBoxWddm SW_HIDE hang
                    if commands::is_vibrancy_supported() {
                        let _ = window.hide();
                    } else {
                        let _ = window.minimize();
                    }
                } else {
                    if let Some(s) = app.try_state::<TrayState>() {
                        if s.quitting.swap(true, Ordering::Relaxed) {
                            return;
                        }
                    }
                    api.prevent_close();
                    let handle = app.clone();
                    let m = app.try_state::<Arc<DownloadManager>>().map(|s| Arc::clone(s.inner()));
                    let v = app.try_state::<Arc<VideoManager>>().map(|s| Arc::clone(s.inner()));
                    let t = app.try_state::<Arc<TorrentManager>>().map(|s| Arc::clone(s.inner()));
                    tauri::async_runtime::spawn(async move {
                        tray::graceful_shutdown(m, v, t).await;
                        handle.exit(0);
                    });
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_app_info,
            commands::list_downloads,
            commands::create_download,
            commands::start_download,
            commands::pause_download,
            commands::update_download_speed_limit,
            commands::set_all_downloads_status,
            commands::delete_download,
            commands::fetch_video_formats,
            commands::start_video_download,
            commands::inspect_torrent,
            commands::start_torrent_download,
            commands::get_torrent_peer_stats,
            commands::set_torrent_seeding,
            commands::get_bridge_config,
            commands::regenerate_bridge_token,
            commands::list_queues,
            commands::upsert_queue,
            commands::delete_queue,
            commands::get_settings,
            commands::update_settings,
            commands::set_window_vibrancy,
            commands::get_download,
            commands::open_download_file,
            commands::open_download_folder,
            commands::open_download_popup,
            commands::set_popup_always_on_top,
            commands::detect_video_tools,
            commands::download_ytdlp,
            commands::verify_ytdlp,
            commands::save_ytdlp_path,
            commands::get_startup_status,
            commands::set_startup_enabled,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Instant Download Manager Free");
}
