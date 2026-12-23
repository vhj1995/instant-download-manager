# Instant Download Manager Free

A fast, lightweight Windows 11/10 Download Manager inspired by Mister Download Manager, built with **Tauri v2 (Rust)**, **React + TypeScript + Tailwind CSS**, and **local SQLite** (`rusqlite`, portable-friendly). Designed with an **iOS Liquid Glass** aesthetic layered over native **Windows 11 Mica/Acrylic vibrancy**.

## Current Status: All 3 Phases Complete (`v0.3.0`)
- **Phase 1 — UI, Vibrancy & SQLite:** Frameless transparent window with Windows 11 Mica (Acrylic fallback), adaptive Light/Dark Liquid Glass UI, segmented progress bars, and portable-friendly SQLite (`downloads`, `queues`, `settings`). Place an empty `portable.flag` beside the `.exe` to store data in `./data/instant_dm.db`.
- **Phase 2 — Multi-Threaded HTTP Engine, Limiter, Queues & Tray:** 1–16 parallel Range streams (`reqwest` + `tokio`) with single-stream fallback, resumable chunk offsets across restarts, exponential backoff retry, throttled 250ms events, token-bucket global/queue/per-file speed limiters, scheduled queues, toggleable clipboard monitor, system tray (minimize on close), and native toast notifications.
- **Phase 3 — Video (`yt-dlp`), Torrents (`librqbit`) & Browser Extension:**
  - Managed `yt-dlp` wrapper (`src-tauri/src/video.rs`) with video URL detection, resolution/format picker (1080p MP4, 720p, Audio Only, direct formats), console-free Windows execution, live progress streaming under **Videos**, and child-process cleanup on pause/exit.
  - Embedded **`librqbit` 9.1.0** BitTorrent engine (`src-tauri/src/torrent.rs`) supporting `.torrent` files and `magnet:` links, file-selection checklist, live peers/trackers info drawer, and seeding toggle (stops seeding on completion by default).
  - Local `127.0.0.1:45721` HTTP bridge (`src-tauri/src/bridge.rs`) with constant-time `X-IDM-Token` auth + standalone Manifest V3 Chrome/Edge extension in [`browser-extension/`](browser-extension/README.md).
  - Audited shutdown across HTTP workers, `yt-dlp` subprocesses (`kill_on_drop(true)` + `shutdown_all()`), and `librqbit::Session::stop()`.

## Prerequisites (Windows)
- **Node.js LTS** (`v26.15.1` installed to `%LOCALAPPDATA%\Programs\nodejs`)
- **Rust stable** (`rustc`/`cargo` `1.100.1` installed to `%USERPROFILE%\.cargo\bin`)
- **Visual Studio 2026 — Desktop development with C++ workload** (MSVC x64/x86 build tools + Windows 11 SDK — required to compile native Tauri binary)
- Optional at runtime for **Videos**: place `yt-dlp.exe` beside the executable (or add `yt-dlp` to `PATH`)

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
- **Every push to `main`/`master` (or manual run):** Automatically builds on `windows-latest`, uploads downloadable **Actions Artifacts** (retained 30 days), AND creates or updates the GitHub **Release** tagged and named with the app version from `src-tauri/tauri.conf.json` (e.g., `v0.3.0`) containing all four files: portable `.zip` (with `portable.flag`), NSIS setup `.exe`, `.msi` installer, and `browser-extension.zip`.
- **Version tags (e.g., `git tag v0.4.0 && git push --tags`):** Automatically publishes a versioned GitHub Release named after the tag with auto-generated notes.

## License
Licensed under the [MIT License](LICENSE).
