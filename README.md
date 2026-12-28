<div align="center">
  <img src="public/app-icon.png" alt="Instant Download Manager Free" width="84" height="84" />
  <h1>Instant Download Manager Free</h1>
  <p><strong>A fast, lightweight, free Windows download manager with multi-threaded downloads, video &amp; Reels support, built-in BitTorrent, Chrome/Edge interception, and 6 full-app themes.</strong></p>

  <p>
    <img src="https://img.shields.io/badge/version-v0.7.2-7c3aed?style=flat-square" alt="Version v0.7.2" />
    <img src="https://img.shields.io/badge/platform-Windows%2010%20%2F%2011%20(x64)-2563eb?style=flat-square" alt="Windows 10/11" />
    <img src="https://img.shields.io/badge/license-MIT-059669?style=flat-square" alt="MIT License" />
    <img src="https://img.shields.io/badge/mode-Installer%20%2B%20Portable-0891b2?style=flat-square" alt="Installer and Portable" />
  </p>

  <p>
    <a href="#screenshots">Screenshots</a> &nbsp;·&nbsp;
    <a href="#features">Features</a> &nbsp;·&nbsp;
    <a href="#themes">Themes</a> &nbsp;·&nbsp;
    <a href="#download--install">Install</a> &nbsp;·&nbsp;
    <a href="#browser-extension">Browser Extension</a> &nbsp;·&nbsp;
    <a href="#portable-mode">Portable Mode</a> &nbsp;·&nbsp;
    <a href="#building-from-source">Build</a>
  </p>
</div>

---

## Screenshots

| Liquid Glass (Default) | Crystal Glass &amp; 6-Theme Selector |
| :---: | :---: |
| ![Liquid Glass Main Window](docs/screenshots/liquid-glass.png) | ![Crystal Glass Theme Selector](docs/screenshots/crystal-glass-themes.png) |
| <sub>Multi-threaded segmented transfers, live speed &amp; ETA, search (`Ctrl+K`), and quick actions</sub> | <sub>6 full-app themes with Light/Dark mode and native Mica/Acrylic backdrop controls</sub> |

---

## Features

### ⚡ Fast, Resumable Downloads
- **Up to 16 parallel connections:** Splits supported HTTP/HTTPS files into multiple byte-range chunks for faster downloads, with automatic single-stream fallback when a server doesn't support ranges.
- **Pause, resume &amp; auto-retry:** Saves progress locally so interrupted or paused downloads pick up right where they left off, with automatic retries on transient network errors.
- **Windows-style progress bars:** Clear, tall (`18px`) segmented progress bars with sharp corners by default (matching Windows' file-copy dialog), hover tooltips per chunk, and an expandable chunk inspector showing byte ranges and individual stream speeds.
- **Instant search &amp; bulk controls:** Filter your library with `Ctrl+K`, plus one-click **Pause All** and **Resume All** buttons.

### 🌐 Smart Browser Extension &amp; Clipboard Capture
- **Chrome &amp; Edge interception:** Automatically catches browser downloads (stopping the browser download bubble immediately) and hands them off to the desktop app with filename, referrer, and cookies.
- **Right-click menu:** Right-click any link, video, audio, or image and choose **Download with IDM Free**.
- **Test Connection &amp; graceful fallback:** Check bridge status (**Connected / App Offline**) with latency display directly in the extension popup. If the desktop app is offline or paused, downloads continue normally in your browser.
- **Clipboard link watcher:** Detects copied direct download links, `magnet:` links, video pages, and Reels URLs in the background (even while minimized to tray) and routes them straight to the right dialog or tab. Toggleable in **Settings → General**.
- **Brings the downloader window to front:** Starting a new download from your browser or clipboard automatically restores and focuses the app window (and switches to **All** if the active tab wouldn't show the new item).

### 🎬 Video &amp; Reels Downloader
- **Video format &amp; quality picker:** Paste links from popular video sites to choose resolution (1080p, 720p, direct formats) or **Audio Only** downloads.
- **Dedicated Reels tab:** Paste `/reel/`, `/reels/`, or `/p/` links to preview thumbnail, caption, author, and duration, then download as MP4 or MP3. Includes an optional `cookies.txt` picker for authorized/private or rate-limited links.
- **Built-in 3-step `yt-dlp` Setup Wizard:** Automatically detects `yt-dlp` and optional `ffmpeg`, offers **one-click download** with live progress or manual file selection, verifies the executable, and saves it automatically.

### 🧲 Built-In BitTorrent Client
- **`.torrent` files &amp; `magnet:` links:** Open torrents from Add URL, clipboard, browser extension, or the **Torrents** tab.
- **Pre-download Setup Wizard:** Inspects torrent metadata before downloading so you can pick exact files with a checklist (**Select All / Deselect All**), view **Total Selected Size**, and choose the save folder.
- **Dedicated Torrents view:** Filter by **All / Active / Completed / Seeding**, inspect selected files, and expand a live **Peers &amp; Trackers** drawer (live/queued/seen peers, upload speed, info hash, tracker list).
- **No unwanted uploading:** **Disable seeding after download completes** is enabled by default, with a per-torrent override whenever you want to seed.

### 🚦 Speed Limits, Queues &amp; Scheduling
- **Three-level speed throttling:** Set a **global speed limit**, a **per-queue limit**, or a **per-file cap** (quick presets from `512 KB/s` to `10 MB/s` or Unlimited).
- **Queues &amp; schedules:** Organize downloads into queues with customizable concurrency limits and scheduled download windows.

### 🪟 Pop-Out Windows &amp; Windows Integration
- **IDM-style pop-out progress windows:** Double-click any download (or click the pop-out icon) for a compact live window showing file size, downloaded bytes, speed, ETA, resume capability, segmented bar, Pause/Resume, Cancel, Open/Open Folder, and an **Always on Top** pin toggle.
- **One-click open:** Completed downloads show **Open** and **Open Folder** buttons right beside Delete (selecting the file directly in File Explorer).
- **Single-instance launch:** Only one copy of the app runs at a time — launching it again focuses your existing window instead of opening duplicates.
- **System Tray &amp; startup options:** Closing a window minimizes it to the system tray (use **System Tray → Quit** to exit completely). Includes optional **Launch on Windows Startup** and **Start minimized to tray**, plus native desktop notifications.
- **Local &amp; private:** History, queues, and settings are stored locally in SQLite — no accounts, no ads, and no telemetry.

---

## Themes

Switch themes anytime in **Settings → Appearance**. Theme changes apply live to both the main window and any open pop-out progress windows.

| Theme | Style | Backdrop / Surface | Progress Bar |
| :--- | :--- | :--- | :--- |
| **Liquid Glass** *(Default)* | Frosted translucent glass with subtle ambient glow | Light/Dark · Mica, Acrylic, or Solid Glass | Sharp Windows-style `18px` segments |
| **Modern Fluent** | Clean, calm minimal design | Light/Dark · Mica, Acrylic, or Solid Glass | Sharp Windows-style `18px` segments |
| **Crystal Glass** | Glossy late-2000s glass sheen &amp; glowing window controls | Light/Dark · Acrylic blur | Emerald glossy bar (themed subtle rounding) |
| **Luna Blue** | Classic glossy blue titlebar &amp; `#ECE9D8` beige surfaces | Light · Opaque classic frame | Classic segmented green bar |
| **Retro 98** | Beveled `#C0C0C0` 3D UI &amp; navy titlebar | Light · Opaque sharp frame | Classic square navy blocks |
| **Amped Retro** | Dark gunmetal skin with glowing `#00FF00` LCD readouts | Dark · Opaque metallic frame | Green-to-amber spectrum bar |

---

## Download &amp; Install

Grab the latest Windows x64 build from the **Releases** page:

- **Setup Installer (`.exe`)** — Recommended NSIS installer (upgrades in place while keeping your download history and settings).
- **MSI Installer (`.msi`)** — Standard Windows Installer package (supports clean in-place upgrades).
- **Portable (`.zip`)** — Unzip anywhere and run `Instant Download Manager Free.exe` with zero installation (includes `portable.flag`).
- **Browser Extension (`.zip`)** — Companion Manifest V3 extension for Chrome and Edge.

### Portable Mode
The portable zip already includes `portable.flag`. To switch any copy into portable mode, place an empty `portable.flag` file beside `Instant Download Manager Free.exe` — your SQLite database (`instant_dm.db`) will automatically be stored in a local `./data/` folder next to the app.

---

## Browser Extension

Pair Chrome or Edge with the desktop app in a minute:

1. Open **Settings → Browser &amp; Extras** in Instant Download Manager Free and copy your **Shared Token** (default port `45721`).
2. Extract the browser extension zip (or use the `browser-extension/` folder).
3. Go to `chrome://extensions` or `edge://extensions` and enable **Developer mode**.
4. Click **Load unpacked** and select the `browser-extension` folder.
5. Open the extension popup, paste your **Shared Token**, and click **Save Connection**.

See [browser-extension/README.md](browser-extension/README.md) for additional setup and security details. The local bridge binds strictly to `127.0.0.1` and verifies requests with your shared token.

---

## Responsible Use

> Download only content you own, have created, or have explicit permission from the copyright holder to save, and respect each platform's Terms of Service.

---

## Building from Source

### Prerequisites (Windows)
- **Node.js LTS**
- **Rust stable** (`rustc` / `cargo`)
- **Visual Studio Build Tools / Visual Studio — Desktop development with C++ workload** (MSVC build tools + Windows SDK)
- *(Optional for Videos &amp; Reels)*: Install `yt-dlp` via the in-app **Setup Wizard**, place `yt-dlp.exe` next to the app, or add `yt-dlp` to `PATH` (optional `ffmpeg` for merging/audio conversion).

### Commands
Use `npm.cmd` if PowerShell execution policy blocks `npm.ps1`:

```powershell
# Frontend-only UI preview
npm.cmd run dev

# Full desktop app in development mode
npm.cmd run tauri dev

# Production build & Windows installers
npm.cmd run build
npm.cmd run tauri build
```

### Automated GitHub Builds
[`.github/workflows/build.yml`](.github/workflows/build.yml) builds on `windows-latest` for every push to `main`/`master` and every `v*` tag, uploading downloadable Artifacts (30-day retention) and publishing a GitHub Release containing the portable `.zip`, NSIS `.exe`, `.msi` installer, and `browser-extension.zip`.

---

## License

Licensed under the [MIT License](LICENSE).
