use crate::engine::DownloadManager;
use crate::torrent::TorrentManager;
use crate::video::VideoManager;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};
use tokio::time::Duration;

pub struct TrayState {
    pub quitting: AtomicBool,
}

impl TrayState {
    pub fn new() -> Self {
        Self {
            quitting: AtomicBool::new(false),
        }
    }
}

/// Runs graceful subsystem shutdown with a hard timeout so exiting never hangs Windows or the app.
pub async fn graceful_shutdown(
    manager: Option<Arc<DownloadManager>>,
    video: Option<Arc<VideoManager>>,
    torrent: Option<Arc<TorrentManager>>,
) {
    let _ = tokio::time::timeout(Duration::from_secs(2), async move {
        if let Some(m) = manager {
            m.shutdown().await;
        }
        if let Some(v) = video {
            v.shutdown_all().await;
        }
        if let Some(t) = torrent {
            t.shutdown().await;
        }
    })
    .await;
}

pub fn setup_tray(
    app: &AppHandle,
    manager: Arc<DownloadManager>,
    video: Arc<VideoManager>,
    torrent: Arc<TorrentManager>,
) -> tauri::Result<()> {
    let show_item =
        MenuItem::with_id(app, "show", "Show Instant Download Manager", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let pause_all = MenuItem::with_id(app, "pause_all", "Pause All", true, None::<&str>)?;
    let resume_all = MenuItem::with_id(app, "resume_all", "Resume All", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[&show_item, &sep1, &pause_all, &resume_all, &sep2, &quit_item],
    )?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("Instant Download Manager Free")
        .show_menu_on_left_click(false);

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    let manager_menu = Arc::clone(&manager);
    let video_menu = Arc::clone(&video);
    let torrent_menu = Arc::clone(&torrent);

    builder
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            "pause_all" => {
                let m = Arc::clone(&manager_menu);
                let v = Arc::clone(&video_menu);
                tauri::async_runtime::spawn(async move {
                    m.pause_all().await;
                    v.shutdown_all().await;
                });
            }
            "resume_all" => {
                let m = Arc::clone(&manager_menu);
                tauri::async_runtime::spawn(async move {
                    m.resume_all().await;
                });
            }
            "quit" => {
                if let Some(state) = app.try_state::<TrayState>() {
                    if state.quitting.swap(true, Ordering::Relaxed) {
                        return;
                    }
                }
                let m = Some(Arc::clone(&manager_menu));
                let v = Some(Arc::clone(&video_menu));
                let t = Some(Arc::clone(&torrent_menu));
                let app_handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    graceful_shutdown(m, v, t).await;
                    app_handle.exit(0);
                });
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
            | TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => {
                show_main_window(tray.app_handle());
            }
            _ => {}
        })
        .build(app)?;

    Ok(())
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let was_on_top = window.is_always_on_top().unwrap_or(false);
        let _ = window.unminimize();
        let _ = window.show();
        // Briefly toggle always-on-top so Windows brings the window above
        // foreground apps (such as a browser) when restored from background.
        if !was_on_top {
            let _ = window.set_always_on_top(true);
        }
        let _ = window.set_focus();
        if !was_on_top {
            let _ = window.set_always_on_top(false);
        }
    }
}
