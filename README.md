# Instant Download Manager Free

A fast, lightweight Windows 11/10 Download Manager inspired by Mister Download Manager, built with **Tauri v2 (Rust)**, **React + TypeScript + Tailwind CSS**, and **local SQLite** (`rusqlite`, portable-friendly). Features **single-instance launch**, **6 selectable full-app themes** (defaulting to **Liquid Glass** over native **Mica/Acrylic vibrancy**), **IDM-style pop-out progress windows**, **pre-download Torrent file-selection wizard**, **Reels Downloader**, **`yt-dlp` setup wizard**, and a **Chrome/Edge extension**.

## Screenshots

| Liquid Glass (Default) | Crystal Glass & 6-Theme Selector |
| --- | --- |
| ![Liquid Glass Main Window](docs/screenshots/liquid-glass.png) | ![Crystal Glass Theme Selector](docs/screenshots/crystal-glass-themes.png) |

## Current Status: All 8 Phases Complete (`v0.7.2`)
- **Phase 1 — UI, Vibrancy & SQLite:** Frameless transparent window with Mica (Acrylic fallback), adaptive Light/Dark Liquid Glass UI, segmented progress bars, and portable-friendly SQLite (`downloads`, `queues`, `settings`). Place an empty `portable.flag` beside the `.exe` to store data in `./data/instant_dm.db`.
- **Phase 2 — Multi-Threaded HTTP Engine, Limiter, Queues & Tray:** 1–16 parallel Range streams (`reqwest` + `tokio`) with single-stream fallback, resumable chunk offsets across restarts, exponential backoff retry, throttled 250ms events, token-bucket global/queue/per-file speed limiters, scheduled queues, toggleable clipboard monitor, system tray, and native toast notifications.
- **Phase 3 — Video (`yt-dlp`), Torrents (`librqbit`) & Browser Extension:**
  - Managed `yt-dlp` wrapper (`src-tauri/src/video.rs`) with video URL detection, resolution/format picker (1080p MP4, 720p, Audio Only, direct formats), console-free Windows execution, live progress streaming under **Videos**, and child-process cleanup on pause/exit.
  - Embedded **`librqbit` 9.1.0** BitTorrent engine (`src-tauri/src/torrent.rs`) supporting `.torrent` files and `magnet:` links, file-selection checklist, live peers/trackers info drawer, and seeding toggle.
  - Local `127.0.0.1:45721` HTTP bridge (`src-tauri/src/bridge.rs`) with constant-time `X-IDM-Token` auth + standalone Manifest V3 Chrome/Edge extension in [`browser-extension/`](browser-extension/README.md).
  - Audited shutdown across HTTP workers, `yt-dlp` subprocesses (`kill_on_drop(true)` + `shutdown_all()`), and `librqbit::Session::stop()`.
- **Phase 4 — Pop-Out Windows, Extension Fix, Torrents Tab, `yt-dlp` Wizard & Startup:**
  - **IDM-style pop-out progress windows** (`popup-*`) opened by double-clicking any download row or clicking the Pop-out button — displays filename, URL, status, file size, downloaded bytes, transfer rate, ETA, resume capability, segmented bar, Pause/Resume, Cancel, Open/Open Folder when completed, and an **Always on Top** pin toggle with live progress sync.
  - **Open & Open Folder buttons** directly beside Delete on completed downloads (launches via Windows Shell / `explorer.exe /select,`).
  - **Browser extension & bridge fixes:** Split TCP header/body read loop, query stripping, `Access-Control-Allow-Private-Network: true` CORS support, HTTP `200 OK` JSON response, live `download-created` UI sync, explicit `blob:`/`data:` skipping, timeouts, and **Connected / App Offline** status with badge indicator.
  - **Dedicated Torrents tab** (`src/components/TorrentsView.tsx`) with All/Active/Completed/Seeding filters, file list display, peers/trackers drawer, and a global **"Disable seeding after download completes"** toggle (enabled by default; immediately pauses in `librqbit` at 100% with per-torrent override).
  - **3-step `yt-dlp` Setup Wizard** (`src/components/YtDlpWizardModal.tsx`): auto-detects `yt-dlp` and optional `ffmpeg`, supports **one-click GitHub download** with progress bar or manual browse, verifies via `--version`, and saves the path to SQLite. Triggered automatically when pasting a video URL while `yt-dlp` is missing.
  - **Persistent settings & Windows startup:** All preferences persist in SQLite; **Launch on Windows Startup** (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`) with optional **Start minimized to tray** (`--minimized`).
  - **Always minimize to tray on close:** Closing any window (`main` or pop-out) always minimizes/hides it to the system tray (preserving the VirtualBox `minimize()` workaround). Exiting the app is only possible via **System Tray → Quit**.
- **Phase 5 — Theme Engine, Purple Branding, Clean Titlebar & Upgradeable Installer:**
  - **Clean titlebar:** Removed vibrancy/backdrop indicator badges (`MICA`, `Acrylic`, etc.) from main and pop-out headers; shows only the purple app icon and app name.
  - **Purple branding everywhere:** New violet-to-purple vector SVG icon (`src-tauri/icons/app-icon.svg`) generated with `tauri icon` and applied across main/pop-out titlebars, taskbar, system tray, Windows installer `.ico`, and browser extension (`16×16`, `48×48`, `128×128`).
  - **Upgrade-friendly Windows installer:** Fixed WiX `upgradeCode` for MSI and NSIS `currentUser` LZMA configuration so re-running the installer upgrades in place while preserving SQLite history and settings.
- **Phase 6 (`v0.5.0`) — Crystal Glass Theme, Safe Theme Names & Torrent Setup Wizard:**
  - **6 trademark-safe themes** (scoped `data-theme`, persisted to SQLite with backward-compatible mapping, live-synced to open pop-out windows via `theme-changed`):
    1. **Liquid Glass (Default):** Frosted translucent glass UI with ambient mesh gradients and Mica/Acrylic vibrancy.
    2. **Modern Fluent:** Calm minimal design with native Mica backdrop and crisp subtle rounding.
    3. **Crystal Glass:** Glossy late-2000s desktop glass with diagonal sheen, glowing window buttons, red close glow, emerald progress bar, and Acrylic blur vibrancy.
    4. **Luna Blue:** Classic glossy blue gradient titlebar, red close button, `#ECE9D8` beige surfaces, glossy green primary button, and Tahoma typography.
    5. **Retro 98:** Beveled `#C0C0C0` grey 3D UI, navy titlebar, sharp square corners, and classic navy progress blocks.
    6. **Amped Retro:** Dark gunmetal metallic skin with glowing `#00FF00` neon green LCD digital readouts for speed/ETA and amber/green segmented progress bars.
  - **Dynamic native vibrancy:** Rust enables Mica/Acrylic for **Liquid Glass**, **Modern Fluent**, and **Crystal Glass** (Acrylic), and clears vibrancy for opaque retro themes (**Luna Blue**, **Retro 98**, **Amped Retro**) with per-window deduplication.
  - **Pre-download Torrent & Magnet Setup Wizard** (`src/components/TorrentWizardModal.tsx`): Intercepts `.torrent` files and `magnet:` links (from Add URL, Clipboard Toast, Torrents tab, and browser extension) to fetch metadata via `librqbit` (`list_only: true`, with Cancel & 60s timeout), show a scrollable file checklist with live **Total Selected Size**, Select All / Deselect All, save folder picker, and **Disable seeding after download completes** — downloading **only** the checked files via `only_files`.
  - **Tray restore refinement:** Left-click/double-click tray icon or **Show** calls `unminimize()`, `show()`, and `set_focus()`.
- **Phase 7 (`v0.6.0`) — Extension Interception Fix, Context Menu, Clipboard Fix, UI Cleanup & Reels Downloader:**
  - **Reliable Chrome/Edge interception:** Extension caches config in memory to pause native downloads synchronously on `onCreated` (stopping the browser download bubble immediately), forwards with a `1.5s` timeout to the async localhost bridge (`200 OK` immediately), cancels & erases on success, and gracefully resumes if the desktop app is offline. Added **Test Connection** button with latency display.
  - **Right-click context menu:** Added `"Download with IDM Free"` for links, videos, audio, and images in Chrome/Edge, forwarding cookies/referrer with notification confirmation.
  - **Rock-solid clipboard watcher:** Polls every `600ms` (even while minimized to tray), silently retries locked Windows clipboard states, deduplicates consecutive copies, matches direct files, `magnet:` links, video sites, and **Reels** links (auto-routing straight to the **Reels** tab and restoring the window).
  - **Clean user-facing copy:** Removed internal engine references (`Rust`, `librqbit`, `Tauri`) from visible UI labels.
  - **Dedicated Reels Downloader tab** (`src/components/InstagramReelsView.tsx`): Accepts `/reel/`, `/reels/`, and `/p/` short-form media links with Paste/Fetch, thumbnail/caption/duration/author preview, MP4 & MP3 quality selector, optional `cookies.txt` picker (for authorized/private or rate-limited links), and automatic `yt-dlp` Setup Wizard prompt if missing.
- **Phase 8 (`v0.7.2`) — Single Instance, Foreground Focus, Windows-Style Progress Bars & Brand-Neutral Reels UI:**
  - **Single-instance enforcement:** Powered by `tauri-plugin-single-instance` (registered first in `src-tauri/src/lib.rs`) so only one copy of the app can run; launching a second instance exits immediately and focuses the existing window (unless `--minimized` is passed).
  - **Bring downloader window to front:** Starting a download from the clipboard link grabber or browser extension reliably brings the main window to the front (unminimizing, showing, and briefly toggling `always_on_top` around `set_focus()` to bypass Windows foreground lock restrictions) and switches to **All** if the newly created download would be hidden by the active tab.
  - **Windows-style progress bars:** Increased progress bar height to `18px` (`16px` compact) to match Windows' file-copy dialog progress bar and removed rounded corners by default (`rounded-none`) so only themes that explicitly style progress bar radii (**Crystal Glass**, **Luna Blue**, **Retro 98**, **Amped Retro**) round them — applied to both transfer bars (`SegmentedProgressBar`) and the `yt-dlp` Setup Wizard progress bar.
  - **Brand-neutral Reels UI:** Renamed sidebar and view copy to **Reels / Reels Downloader** using a generic clapperboard icon and responsible-use subtitle.

> **Responsible Use Note:** Download only content you own, have created, or have explicit permission from the copyright holder to save, and respect each platform's Terms of Service.

## Prerequisites (Windows)
- **Node.js LTS** (`v26.15.1` installed to `%LOCALAPPDATA%\Programs\nodejs`)
- **Rust stable** (`rustc`/`cargo` `1.100.1` installed to `%USERPROFILE%\.cargo\bin`)
- **Visual Studio 2026 — Desktop development with C++ workload** (MSVC x64/x86 build tools + Windows 11 SDK — required to compile native Tauri binary)
- Optional at runtime for **Videos**: use the built-in **Video Engine (`yt-dlp`) Setup Wizard** in Settings, place `yt-dlp.exe` beside the executable, or add `yt-dlp` to `PATH`

## Commands
Use `npm.cmd` if PowerShell execution policy blocks `npm.ps1`:

```powershell
# Frontend-only UI preview
npm.cmd run dev

# Full native Tauri v2 desktop app (after installing VS C++ Build Tools + Windows SDK)
npm.cmd run tauri dev

# Production / portable release build
npm.cmd run build
npm.cmd run tauri build
```

## Browser Extension Setup
See [browser-extension/README.md](browser-extension/README.md) to load the unpacked Manifest V3 extension in Chrome or Edge and pair it with the token in **Settings → Browser & Extras**.

## Automated GitHub Builds
This repo includes [`.github/workflows/build.yml`](.github/workflows/build.yml):
- **Every push to `main`/`master` (or manual run):** Automatically builds on `windows-latest`, uploads downloadable **Actions Artifacts** (retained 30 days), AND creates or updates the GitHub **Release** tagged and named with the app version from `src-tauri/tauri.conf.json` (e.g., `v0.7.2`) containing all four files: portable `.zip` (with `portable.flag`), NSIS setup `.exe`, `.msi` installer, and `browser-extension.zip`.
- **Version tags (e.g., `git tag v0.7.2 && git push --tags`):** Automatically publishes a versioned GitHub Release named after the tag with auto-generated notes.

## License
Licensed under the [MIT License](LICENSE).
