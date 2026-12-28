import { useCallback, useEffect, useMemo, useState } from "react";
import { DownloadCloud, Plus } from "lucide-react";
import { AddUrlModal } from "./components/AddUrlModal";
import { ClipboardToast } from "./components/ClipboardToast";
import { DeleteConfirmModal } from "./components/DeleteConfirmModal";
import { DownloadCard } from "./components/DownloadCard";
import { InstagramReelsView } from "./components/InstagramReelsView";
import { QueuesView } from "./components/QueuesView";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar } from "./components/Sidebar";
import { Titlebar } from "./components/Titlebar";
import { TopActionBar } from "./components/TopActionBar";
import { TorrentsView } from "./components/TorrentsView";
import { TorrentWizardModal } from "./components/TorrentWizardModal";
import { YtDlpWizardModal } from "./components/YtDlpWizardModal";
import { api } from "./services/api";
import {
  normalizeUiTheme,
  type AppInfo,
  type AppSettingsMap,
  type AppTheme,
  type ClipboardUrlEvent,
  type CreateDownloadInput,
  type CreateTorrentInput,
  type DownloadCategory,
  type DownloadItem,
  type DownloadQueue,
  type InterceptedDownloadEvent,
  type SidebarSection,
  type StartVideoDownloadInput,
} from "./types";
import { isTorrentSource, parseSegments } from "./utils/format";

const SECTION_TITLES: Record<SidebarSection, { title: string; subtitle: string }> = {
  all: {
    title: "All Downloads",
    subtitle: "Multi-threaded HTTP/HTTPS downloads with resume & throttling",
  },
  active: {
    title: "Active Transfers",
    subtitle: "Live progress telemetry from the high-speed download engine",
  },
  completed: {
    title: "Completed",
    subtitle: "Finished files saved to your library",
  },
  videos: {
    title: "Videos",
    subtitle: "Video & audio stream downloads",
  },
  instagram: {
    title: "Reels Downloader",
    subtitle: "Save short-form reels, clips & MP3 audio tracks you have permission to download",
  },
  torrents: {
    title: "Torrents",
    subtitle: "BitTorrent & magnet downloads with peer & tracker controls",
  },
  queues: {
    title: "Queues",
    subtitle: "Concurrent slots and schedule windows",
  },
};

export function App() {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [queues, setQueues] = useState<DownloadQueue[]>([]);
  const [settings, setSettings] = useState<AppSettingsMap>({
    theme: "dark",
    ui_theme: "ios",
    vibrancy_mode: "mica",
    default_save_path: "C:\\Downloads",
    default_connections: "8",
    global_speed_limit_enabled: "false",
    global_speed_limit_bps: "5242880",
    auto_start_downloads: "true",
    show_segment_details: "true",
    clipboard_monitor_enabled: "true",
    minimize_to_tray: "true",
    disable_seeding_after_complete: "true",
    ytdlp_path: "",
    instagram_cookies_path: "",
    launch_on_startup: "false",
    start_minimized_to_tray: "false",
  });
  const [loading, setLoading] = useState(true);
  const [activeSection, setActiveSection] = useState<SidebarSection>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [modalPrefill, setModalPrefill] = useState<ClipboardUrlEvent | null>(null);
  const [modalIntercepted, setModalIntercepted] = useState<InterceptedDownloadEvent | null>(null);
  const [modalAutoFetchVideo, setModalAutoFetchVideo] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DownloadItem | null>(null);
  const [clipboardEvent, setClipboardEvent] = useState<ClipboardUrlEvent | null>(null);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [torrentWizardOpen, setTorrentWizardOpen] = useState(false);
  const [torrentWizardSource, setTorrentWizardSource] = useState("");
  const [instagramPrefillUrl, setInstagramPrefillUrl] = useState<string | null>(null);
  const [instagramAutoFetch, setInstagramAutoFetch] = useState(false);
  const [actionToast, setActionToast] = useState<string | null>(null);

  const openTorrentWizard = useCallback((source = "") => {
    setTorrentWizardSource(source);
    setTorrentWizardOpen(true);
  }, []);

  const showToast = useCallback((msg: string) => {
    setActionToast(msg);
    window.setTimeout(() => {
      setActionToast((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const theme: "light" | "dark" =
    settings.theme === "light" ? "light" : "dark";
  const uiTheme: AppTheme = normalizeUiTheme(settings.ui_theme);
  const isGlassTheme =
    uiTheme === "ios" || uiTheme === "win11" || uiTheme === "crystal-glass";
  const speedLimitEnabled = settings.global_speed_limit_enabled === "true";
  const speedLimitBps = Math.max(
    128 * 1024,
    Number(settings.global_speed_limit_bps || 5_242_880)
  );
  const defaultConnections = Math.max(
    1,
    Math.min(16, Number(settings.default_connections || 8))
  );
  const defaultAutoStart = settings.auto_start_downloads !== "false";
  const defaultSavePath =
    settings.default_save_path ||
    appInfo?.default_downloads_dir ||
    "C:\\Downloads";
  const showSegmentDetails = settings.show_segment_details !== "false";
  const disableSeedingAfterComplete =
    settings.disable_seeding_after_complete !== "false";
  const ytdlpAvailable = Boolean(
    appInfo?.ytdlp_path || (settings.ytdlp_path && settings.ytdlp_path.trim())
  );

  // Initial load from SQLite
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [info, dlList, qList, sMap] = await Promise.all([
          api.getAppInfo(),
          api.listDownloads(),
          api.listQueues(),
          api.getSettings(),
        ]);
        if (!active) return;
        setAppInfo(info);
        setDownloads(dlList);
        setQueues(qList);
        setSettings((prev) => ({ ...prev, ...sMap }));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Subscribe to real-time 250ms Rust download progress events & clipboard URL detection
  useEffect(() => {
    let unlistenProgress: (() => void) | null = null;
    let unlistenClipboard: (() => void) | null = null;
    let unlistenCreated: (() => void) | null = null;
    let unlistenTorrentWizard: (() => void) | null = null;
    let unlistenIntercepted: (() => void) | null = null;
    let unlistenVideoIntercepted: (() => void) | null = null;
    let unlistenInstagramIntercepted: (() => void) | null = null;

    api.onDownloadProgress((evt) => {
      setDownloads((prev) => {
        const idx = prev.findIndex((d) => d.id === evt.id);
        if (idx === -1) return prev;
        const copy = prev.slice();
        copy[idx] = {
          ...copy[idx],
          downloaded_size: evt.downloaded_size,
          total_size: evt.total_size,
          speed_bps: evt.speed_bps,
          status: evt.status,
          segments_json: JSON.stringify(evt.segments),
          supports_ranges: evt.supports_ranges,
          filename: evt.filename,
          error_message: evt.error_message,
          extra_meta_json: evt.extra_meta_json ?? copy[idx].extra_meta_json,
        };
        return copy;
      });
    }).then((fn) => {
      unlistenProgress = fn;
    });

    api.onClipboardUrlDetected((evt) => {
      // Route Instagram Reels straight to the Instagram Reels tab, magnets/torrents to the
      // Torrent Setup Wizard, and direct/video links straight to Add Download.
      if (evt.category === "instagram") {
        setClipboardEvent(null);
        setInstagramPrefillUrl(evt.url);
        setActiveSection("instagram");
        return;
      }
      if (evt.category === "torrents" || isTorrentSource(evt.url)) {
        setClipboardEvent(null);
        setTorrentWizardSource(evt.url);
        setTorrentWizardOpen(true);
        return;
      }
      setClipboardEvent(null);
      setModalPrefill(evt);
      setAddModalOpen(true);
    }).then((fn) => {
      unlistenClipboard = fn;
    });

    api.onDownloadCreated((created) => {
      setDownloads((prev) => [created, ...prev.filter((d) => d.id !== created.id)]);
      setActiveSection((prev) => {
        if (prev === "all" || prev === "active") return prev;
        if (prev === "videos" && created.category === "videos") return prev;
        if (
          prev === "instagram" &&
          (created.category === "instagram" ||
            created.url.toLowerCase().includes("instagram.com"))
        ) {
          return prev;
        }
        if (prev === "torrents" && created.category === "torrents") return prev;
        return "all";
      });
    }).then((fn) => {
      unlistenCreated = fn;
    });

    api.onTorrentWizardRequested((evt) => {
      if (evt.source) {
        setTorrentWizardSource(evt.source);
        setTorrentWizardOpen(true);
      }
    }).then((fn) => {
      unlistenTorrentWizard = fn;
    });

    api.onDownloadIntercepted((evt) => {
      if (!evt.url) return;
      setClipboardEvent(null);
      setModalPrefill(null);
      setModalAutoFetchVideo(false);
      setModalIntercepted(evt);
      setAddModalOpen(true);
    }).then((fn) => {
      unlistenIntercepted = fn;
    });

    api.onVideoIntercepted((evt) => {
      if (!evt.url) return;
      setClipboardEvent(null);
      setModalIntercepted(null);
      setModalPrefill({
        url: evt.url,
        filename: evt.filename || "video-download.mp4",
        category: "videos",
      });
      setModalAutoFetchVideo(true);
      setAddModalOpen(true);
    }).then((fn) => {
      unlistenVideoIntercepted = fn;
    });

    api.onInstagramIntercepted((evt) => {
      if (!evt.url) return;
      setClipboardEvent(null);
      setInstagramAutoFetch(true);
      setInstagramPrefillUrl(evt.url);
      setActiveSection("instagram");
    }).then((fn) => {
      unlistenInstagramIntercepted = fn;
    });

    return () => {
      unlistenProgress?.();
      unlistenClipboard?.();
      unlistenCreated?.();
      unlistenTorrentWizard?.();
      unlistenIntercepted?.();
      unlistenVideoIntercepted?.();
      unlistenInstagramIntercepted?.();
    };
  }, []);

  // Apply scoped data-theme + Light/Dark class (Rust dynamically updates native vibrancy)
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", uiTheme);
    const shouldBeDark =
      uiTheme === "winamp"
        ? true
        : uiTheme === "winxp" || uiTheme === "win98"
          ? false
          : theme === "dark";
    if (shouldBeDark) {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  }, [theme, uiTheme]);

  // Handlers
  const handleToggleTheme = useCallback(async () => {
    const nextTheme = theme === "dark" ? "light" : "dark";
    setSettings((prev) => ({ ...prev, theme: nextTheme }));
    const saved = await api.updateSettings({ theme: nextTheme });
    setSettings((prev) => ({ ...prev, ...saved }));
  }, [theme]);

  const handleToggleSpeedLimit = useCallback(async () => {
    const nextVal = speedLimitEnabled ? "false" : "true";
    setSettings((prev) => ({ ...prev, global_speed_limit_enabled: nextVal }));
    const saved = await api.updateSettings({
      global_speed_limit_enabled: nextVal,
    });
    setSettings((prev) => ({ ...prev, ...saved }));
  }, [speedLimitEnabled]);

  const handleSaveSettings = useCallback(async (updates: AppSettingsMap) => {
    setSettings((prev) => ({ ...prev, ...updates }));
    const saved = await api.updateSettings(updates);
    setSettings((prev) => ({ ...prev, ...saved }));
  }, []);

  const handleCreateDownload = useCallback(async (input: CreateDownloadInput) => {
    const created = await api.createDownload(input);
    setDownloads((prev) => [created, ...prev.filter((d) => d.id !== created.id)]);
  }, []);

  const handleStartVideo = useCallback(async (input: StartVideoDownloadInput) => {
    const created = await api.startVideoDownload(input);
    setDownloads((prev) => [created, ...prev.filter((d) => d.id !== created.id)]);
  }, []);

  const handleStartTorrent = useCallback(async (input: CreateTorrentInput) => {
    const created = await api.startTorrentDownload(input);
    setDownloads((prev) => [created, ...prev.filter((d) => d.id !== created.id)]);
  }, []);

  const handleTogglePause = useCallback(async (item: DownloadItem) => {
    const updated =
      item.status === "downloading" || item.status === "seeding"
        ? await api.pauseDownload(item.id)
        : await api.startDownload(item.id);
    if (updated) {
      setDownloads((prev) =>
        prev.map((d) => (d.id === updated.id ? updated : d))
      );
    }
  }, []);

  const handleUpdateSpeedLimit = useCallback(
    async (id: string, speedLimitBps: number) => {
      await api.updateDownloadSpeedLimit(id, speedLimitBps);
      setDownloads((prev) =>
        prev.map((d) =>
          d.id === id ? { ...d, speed_limit_bps: speedLimitBps } : d
        )
      );
    },
    []
  );

  const handlePauseAll = useCallback(async () => {
    const next = await api.setAllStatus("pause");
    setDownloads(next);
  }, []);

  const handleResumeAll = useCallback(async () => {
    const next = await api.setAllStatus("resume");
    setDownloads(next);
  }, []);

  const handleDelete = useCallback(
    (id: string) => {
      const target = downloads.find((d) => d.id === id) ?? null;
      if (target) {
        setDeleteTarget(target);
      }
    },
    [downloads]
  );

  const handleConfirmDelete = useCallback(
    async (id: string, deleteFilesFromDisk: boolean) => {
      await api.deleteDownload(id, deleteFilesFromDisk);
      setDownloads((prev) => prev.filter((d) => d.id !== id));
      setDeleteTarget(null);
    },
    []
  );

  const handleCancelIntercepted = useCallback(
    async (url: string) => {
      try {
        await api.queueFallbackUrl(url);
        showToast("Download returned to browser");
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [showToast]
  );

  const handleOpenFile = useCallback(
    async (item: DownloadItem) => {
      try {
        await api.openDownloadFile(item.id);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [showToast]
  );

  const handleOpenFolder = useCallback(
    async (item: DownloadItem) => {
      try {
        await api.openDownloadFolder(item.id);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [showToast]
  );

  const handleOpenPopup = useCallback(
    async (item: DownloadItem) => {
      try {
        await api.openDownloadPopup(item.id);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [showToast]
  );

  const handleToggleGlobalDisableSeeding = useCallback(
    async (disable: boolean) => {
      const val = String(disable);
      setSettings((prev) => ({ ...prev, disable_seeding_after_complete: val }));
      const saved = await api.updateSettings({
        disable_seeding_after_complete: val,
      });
      setSettings((prev) => ({ ...prev, ...saved }));
    },
    []
  );

  const handleSaveQueue = useCallback(async (queue: DownloadQueue) => {
    const saved = await api.upsertQueue(queue);
    setQueues((prev) => {
      const exists = prev.some((q) => q.id === saved.id);
      return exists ? prev.map((q) => (q.id === saved.id ? saved : q)) : [...prev, saved];
    });
  }, []);

  const handleQuickAddClipboard = useCallback(
    async (evt: ClipboardUrlEvent) => {
      setClipboardEvent(null);
      if (isTorrentSource(evt.url) || evt.category === "torrents") {
        openTorrentWizard(evt.url);
        return;
      }
      await handleCreateDownload({
        url: evt.url,
        filename: evt.filename,
        save_path: defaultSavePath,
        category: (evt.category as DownloadCategory) || "general",
        queue_id: queues[0]?.id ?? "queue-main",
        max_connections: defaultConnections,
        speed_limit_bps: 0,
        start_immediately: defaultAutoStart,
      });
    },
    [
      handleCreateDownload,
      openTorrentWizard,
      defaultSavePath,
      queues,
      defaultConnections,
      defaultAutoStart,
    ]
  );

  const handleCustomizeClipboard = useCallback(
    (evt: ClipboardUrlEvent) => {
      setClipboardEvent(null);
      if (isTorrentSource(evt.url) || evt.category === "torrents") {
        openTorrentWizard(evt.url);
        return;
      }
      setModalPrefill(evt);
      setAddModalOpen(true);
    },
    [openTorrentWizard]
  );

  // Derived metrics & filters
  const counts = useMemo<Record<SidebarSection, number>>(
    () => ({
      all: downloads.length,
      active: downloads.filter((d) => d.status === "downloading").length,
      completed: downloads.filter((d) => d.status === "completed").length,
      videos: downloads.filter((d) => d.category === "videos").length,
      instagram: downloads.filter(
        (d) =>
          d.category === "instagram" ||
          d.url.toLowerCase().includes("instagram.com")
      ).length,
      torrents: downloads.filter((d) => d.category === "torrents").length,
      queues: queues.length,
    }),
    [downloads, queues]
  );

  const totalSpeedBps = useMemo(
    () =>
      downloads
        .filter((d) => d.status === "downloading")
        .reduce((acc, d) => acc + d.speed_bps, 0),
    [downloads]
  );

  const activeConnections = useMemo(
    () =>
      downloads
        .filter((d) => d.status === "downloading")
        .reduce(
          (acc, d) =>
            acc +
            parseSegments(d.segments_json).filter((s) => s.status === "active")
              .length,
          0
        ),
    [downloads]
  );

  const queueMap = useMemo(
    () => new Map(queues.map((q) => [q.id, q])),
    [queues]
  );

  const filteredDownloads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return downloads.filter((d) => {
      if (activeSection === "active" && d.status !== "downloading") return false;
      if (activeSection === "completed" && d.status !== "completed") return false;
      if (activeSection === "videos" && d.category !== "videos") return false;
      if (
        activeSection === "instagram" &&
        d.category !== "instagram" &&
        !d.url.toLowerCase().includes("instagram.com")
      ) {
        return false;
      }
      if (activeSection === "torrents" && d.category !== "torrents") return false;
      if (!q) return true;
      return (
        d.filename.toLowerCase().includes(q) ||
        d.url.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q)
      );
    });
  }, [downloads, activeSection, searchQuery]);

  const hasActive = counts.active > 0;
  const hasPausedOrQueued = downloads.some(
    (d) => d.status === "paused" || d.status === "queued" || d.status === "error"
  );
  const headerInfo = SECTION_TITLES[activeSection];

  return (
    <div
      className="app-shell relative flex h-screen w-screen flex-col overflow-hidden rounded-xl"
      style={
        appInfo?.vibrancy_supported === false && isGlassTheme
          ? {
              background:
                theme === "dark"
                  ? "rgba(11, 16, 28, 0.94)"
                  : "rgba(241, 245, 255, 0.95)",
            }
          : undefined
      }
    >
      {/* Subtle Ambient Mesh Gradients behind Liquid Glass only */}
      {uiTheme === "ios" && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className={`absolute -left-24 -top-24 h-[420px] w-[420px] rounded-full blur-[95px] animate-mesh-drift-a ${
              theme === "dark" ? "bg-purple-500/20" : "bg-purple-300/40"
            }`}
          />
          <div
            className={`absolute -right-20 top-1/4 h-[380px] w-[380px] rounded-full blur-[100px] animate-mesh-drift-b ${
              theme === "dark" ? "bg-indigo-500/22" : "bg-indigo-300/40"
            }`}
          />
          <div
            className={`absolute bottom-[-120px] left-1/3 h-[360px] w-[420px] rounded-full blur-[100px] animate-mesh-drift-c ${
              theme === "dark" ? "bg-sky-500/14" : "bg-sky-200/40"
            }`}
          />
        </div>
      )}

      {/* Custom Frameless Titlebar */}
      <Titlebar
        theme={theme}
        uiTheme={uiTheme}
        onToggleTheme={handleToggleTheme}
        totalSpeedBps={totalSpeedBps}
        activeCount={counts.active}
      />

      {/* Main Workspace */}
      <div className="relative z-10 flex min-h-0 flex-1 gap-3 p-3">
        <Sidebar
          activeSection={activeSection}
          onSelectSection={setActiveSection}
          counts={counts}
          totalSpeedBps={totalSpeedBps}
          activeConnections={activeConnections}
          portableMode={appInfo?.portable_mode ?? false}
          speedLimitEnabled={speedLimitEnabled}
          speedLimitBps={speedLimitBps}
          onOpenSettings={() => setSettingsModalOpen(true)}
        />

        <main className="flex min-w-0 flex-1 flex-col gap-3">
          <TopActionBar
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onAddUrl={() => {
              setModalPrefill(null);
              setAddModalOpen(true);
            }}
            onPauseAll={handlePauseAll}
            onResumeAll={handleResumeAll}
            speedLimitEnabled={speedLimitEnabled}
            speedLimitBps={speedLimitBps}
            onToggleSpeedLimit={handleToggleSpeedLimit}
            hasActive={hasActive}
            hasPausedOrQueued={hasPausedOrQueued}
          />

          {/* Section Content */}
          <div className="glass-scroll flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-1">
            {activeSection === "queues" ? (
              <QueuesView
                queues={queues}
                downloads={downloads}
                onSaveQueue={handleSaveQueue}
              />
            ) : activeSection === "instagram" ? (
              <InstagramReelsView
                reels={filteredDownloads}
                queueMap={queueMap}
                defaultSavePath={defaultSavePath}
                defaultQueueId={queues[0]?.id ?? "queue-main"}
                showSegmentDetails={showSegmentDetails}
                ytdlpAvailable={ytdlpAvailable}
                cookiesPath={settings.instagram_cookies_path ?? ""}
                prefillUrl={instagramPrefillUrl}
                autoFetchPrefill={instagramAutoFetch}
                onConsumePrefill={() => {
                  setInstagramPrefillUrl(null);
                  setInstagramAutoFetch(false);
                }}
                onSaveCookiesPath={async (path) => {
                  await handleSaveSettings({ instagram_cookies_path: path });
                }}
                onOpenYtDlpWizard={() => setWizardOpen(true)}
                onStartReel={handleStartVideo}
                onTogglePause={handleTogglePause}
                onDelete={handleDelete}
                onUpdateSpeedLimit={handleUpdateSpeedLimit}
                onOpenFile={handleOpenFile}
                onOpenFolder={handleOpenFolder}
                onOpenPopup={handleOpenPopup}
              />
            ) : activeSection === "torrents" ? (
              <TorrentsView
                torrents={filteredDownloads}
                queueMap={queueMap}
                showSegmentDetails={showSegmentDetails}
                disableSeedingAfterComplete={disableSeedingAfterComplete}
                onToggleGlobalDisableSeeding={handleToggleGlobalDisableSeeding}
                onAddTorrent={() => openTorrentWizard("")}
                onTogglePause={handleTogglePause}
                onDelete={handleDelete}
                onUpdateSpeedLimit={handleUpdateSpeedLimit}
                onOpenFile={handleOpenFile}
                onOpenFolder={handleOpenFolder}
                onOpenPopup={handleOpenPopup}
              />
            ) : (
              <>
                <div className="flex items-end justify-between px-1.5 pt-0.5">
                  <div>
                    <h1 className="text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">
                      {headerInfo.title}
                    </h1>
                    <p className="text-[11.5px] text-[var(--text-muted)]">
                      {headerInfo.subtitle}
                    </p>
                  </div>
                  <span className="tabular-nums text-[11.5px] font-medium text-[var(--text-muted)]">
                    {filteredDownloads.length}{" "}
                    {filteredDownloads.length === 1 ? "item" : "items"}
                  </span>
                </div>

                {loading ? (
                  <div className="glass-card flex flex-1 items-center justify-center rounded-2xl p-12 text-[13px] text-[var(--text-muted)]">
                    Loading local SQLite library…
                  </div>
                ) : filteredDownloads.length === 0 ? (
                  <div className="glass-card flex flex-col items-center justify-center rounded-2xl p-12 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-500 dark:text-sky-300">
                      <DownloadCloud className="h-6 w-6" />
                    </div>
                    <h3 className="mt-3 text-[14px] font-semibold text-[var(--text-primary)]">
                      {searchQuery ? "No matching downloads" : "Ready for your first download"}
                    </h3>
                    <p className="mt-1 max-w-xs text-[12px] text-[var(--text-muted)]">
                      {searchQuery
                        ? `No items match "${searchQuery}". Try clearing the search filter.`
                        : "Paste any HTTP/HTTPS file link — or copy one to your clipboard to trigger the quick-add toast."}
                    </p>
                    {!searchQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setModalPrefill(null);
                          setAddModalOpen(true);
                        }}
                        className="glass-btn-primary mt-4 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-semibold"
                      >
                        <Plus className="h-4 w-4" />
                        Add URL
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5 pb-2">
                    {filteredDownloads.map((item) => (
                      <DownloadCard
                        key={item.id}
                        item={item}
                        queue={item.queue_id ? queueMap.get(item.queue_id) : undefined}
                        showSegmentDetails={showSegmentDetails}
                        onTogglePause={handleTogglePause}
                        onDelete={handleDelete}
                        onUpdateSpeedLimit={handleUpdateSpeedLimit}
                        onOpenFile={handleOpenFile}
                        onOpenFolder={handleOpenFolder}
                        onOpenPopup={handleOpenPopup}
                      />
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Action error toast */}
      {actionToast && (
        <div className="glass-panel-strong fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-rose-400/40 px-4 py-2 text-[12px] font-medium text-rose-700 dark:text-rose-200 animate-fade-in">
          {actionToast}
        </div>
      )}

      {/* Clipboard URL Toast */}
      <ClipboardToast
        event={clipboardEvent}
        onQuickAdd={handleQuickAddClipboard}
        onCustomize={handleCustomizeClipboard}
        onDismiss={() => setClipboardEvent(null)}
      />

      {/* Delete Confirmation Modal (2-option: entry only vs entry + disk) */}
      <DeleteConfirmModal
        item={deleteTarget}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />

      {/* Liquid Glass Modals */}
      <AddUrlModal
        isOpen={addModalOpen}
        onClose={() => {
          setAddModalOpen(false);
          setModalPrefill(null);
          setModalIntercepted(null);
          setModalAutoFetchVideo(false);
        }}
        defaultSavePath={defaultSavePath}
        defaultConnections={defaultConnections}
        defaultAutoStart={defaultAutoStart}
        disableSeedingDefault={disableSeedingAfterComplete}
        ytdlpAvailable={ytdlpAvailable}
        onOpenYtDlpWizard={() => setWizardOpen(true)}
        onOpenTorrentWizard={openTorrentWizard}
        queues={queues}
        prefill={modalPrefill}
        intercepted={modalIntercepted}
        autoFetchVideo={modalAutoFetchVideo}
        onCancelIntercepted={handleCancelIntercepted}
        onSubmitHttp={handleCreateDownload}
        onSubmitVideo={handleStartVideo}
        onSubmitTorrent={handleStartTorrent}
      />
      <TorrentWizardModal
        isOpen={torrentWizardOpen}
        initialSource={torrentWizardSource}
        defaultSavePath={defaultSavePath}
        disableSeedingDefault={disableSeedingAfterComplete}
        queues={queues}
        onClose={() => {
          setTorrentWizardOpen(false);
          setTorrentWizardSource("");
        }}
        onStartTorrent={handleStartTorrent}
      />
      <SettingsModal
        isOpen={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        settings={settings}
        appInfo={appInfo}
        onSaveSettings={handleSaveSettings}
        onOpenYtDlpWizard={() => setWizardOpen(true)}
      />
      <YtDlpWizardModal
        isOpen={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onVerified={(status) => {
          setAppInfo((prev) =>
            prev ? { ...prev, ytdlp_path: status.ytdlp_path } : prev
          );
          if (status.ytdlp_path) {
            setSettings((prev) => ({
              ...prev,
              ytdlp_path: status.ytdlp_path ?? "",
            }));
          }
        }}
      />
    </div>
  );
}

export default App;
