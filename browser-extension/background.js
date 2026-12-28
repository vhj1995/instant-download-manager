// Zero-config deterministic localhost port list (must match desktop app BRIDGE_PORTS)
// Note: This extension intentionally never checks for or performs self-updates (no update_url or remote polling).
const BRIDGE_PORTS = [17835, 17836, 17837, 17838];
const BYPASS_TTL_MS = 30_000;
const MAX_DOWNLOAD_AGE_MS = 15_000;
const HEALTH_POLL_ALARM = "idm-health-poll";
const CONTEXT_MENU_ID = "download-with-idm-free";

// In-memory state for synchronous downloads.onCreated interception checks
let interceptionEnabled = true;
let activePort = null;
let bridgeOnline = false;
let lastVersion = null;

// Short-lived bypass map (url -> expiry epoch ms) to prevent infinite loops on cancel/offline fallback
const bypassUrls = new Map();
const seenDownloadIds = new Set();
let fallbackPollTimer = null;
let fallbackPollUntil = 0;

function normalizeUrl(url) {
  return String(url || "").trim();
}

function pruneBypassUrls() {
  const now = Date.now();
  for (const [key, expiresAt] of bypassUrls.entries()) {
    if (expiresAt <= now) {
      bypassUrls.delete(key);
    }
  }
}

function addBypassUrl(url) {
  const key = normalizeUrl(url);
  if (!key) return;
  pruneBypassUrls();
  bypassUrls.set(key, Date.now() + BYPASS_TTL_MS);
}

function consumeBypassUrl(...candidates) {
  pruneBypassUrls();
  for (const raw of candidates) {
    const key = normalizeUrl(raw);
    if (key && bypassUrls.has(key)) {
      bypassUrls.delete(key);
      return true;
    }
  }
  return false;
}

function hydrateState() {
  chrome.storage.local.get(["enabled", "activePort"], (stored) => {
    void chrome.runtime.lastError;
    interceptionEnabled = stored?.enabled !== false;
    const savedPort = Number(stored?.activePort);
    if (BRIDGE_PORTS.includes(savedPort)) {
      activePort = savedPort;
    }
  });
}

hydrateState();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.enabled) {
    interceptionEnabled = changes.enabled.newValue !== false;
  }
  if (changes.activePort) {
    const next = Number(changes.activePort.newValue);
    activePort = BRIDGE_PORTS.includes(next) ? next : null;
  }
});

function registerContextMenu() {
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create(
      {
        id: CONTEXT_MENU_ID,
        title: "Download with IDM Free",
        contexts: ["link", "video", "audio", "image"],
      },
      () => {
        void chrome.runtime.lastError;
      }
    );
  });
}

function ensurePeriodicAlarm() {
  if (chrome.alarms) {
    chrome.alarms.create(HEALTH_POLL_ALARM, { periodInMinutes: 0.5 });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  hydrateState();
  registerContextMenu();
  ensurePeriodicAlarm();
  discoverBridgePort();
});

chrome.runtime.onStartup.addListener(() => {
  hydrateState();
  registerContextMenu();
  ensurePeriodicAlarm();
  discoverBridgePort();
});

if (chrome.alarms) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === HEALTH_POLL_ALARM) {
      discoverBridgePort().then((res) => {
        if (res.online) pollFallbackUrlsOnce();
      });
    }
  });
}

function setBadge(online) {
  bridgeOnline = online;
  chrome.action.setBadgeText({ text: online ? "" : "OFF" });
  if (!online) {
    chrome.action.setBadgeBackgroundColor({ color: "#d97706" });
  }
}

function showNotification(title, message) {
  chrome.notifications.create(
    {
      type: "basic",
      iconUrl: "icons/icon-128.png",
      title,
      message,
    },
    () => {
      void chrome.runtime.lastError;
    }
  );
}

function shouldSkipUrl(url) {
  if (!url || typeof url !== "string") return true;
  const lower = url.trim().toLowerCase();
  if (
    lower.startsWith("blob:") ||
    lower.startsWith("data:") ||
    lower.startsWith("chrome:") ||
    lower.startsWith("chrome-extension:") ||
    lower.startsWith("edge:") ||
    lower.startsWith("edge-extension:") ||
    lower.startsWith("file:") ||
    lower.startsWith("about:")
  ) {
    return true;
  }
  if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
    return true;
  }
  if (
    lower.startsWith("http://127.0.0.1:") ||
    lower.startsWith("http://localhost:") ||
    lower.startsWith("https://127.0.0.1:") ||
    lower.startsWith("https://localhost:")
  ) {
    return true;
  }
  return false;
}

async function getCookiesHeader(url) {
  try {
    const cookies = await chrome.cookies.getAll({ url });
    if (!cookies || cookies.length === 0) return "";
    return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  } catch {
    return "";
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 1000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function probePort(port, timeoutMs = 600) {
  const start = Date.now();
  try {
    const resp = await fetchWithTimeout(
      `http://127.0.0.1:${port}/health`,
      { method: "GET" },
      timeoutMs
    );
    if (!resp.ok) return null;
    const data = await resp.json().catch(() => null);
    if (!data) return null;
    const isIdm = data.app === "idm-free" || data.ok === true;
    const isOk = data.status === "ok" || data.ok === true;
    if (!isIdm || !isOk) return null;
    return {
      port,
      version: data.version || null,
      latencyMs: Date.now() - start,
      data,
    };
  } catch {
    return null;
  }
}

let discoverInFlight = null;

async function discoverBridgePort() {
  if (discoverInFlight) return discoverInFlight;
  discoverInFlight = (async () => {
    const orderedPorts = [];
    if (activePort && BRIDGE_PORTS.includes(activePort)) {
      orderedPorts.push(activePort);
    }
    for (const p of BRIDGE_PORTS) {
      if (!orderedPorts.includes(p)) orderedPorts.push(p);
    }

    for (const port of orderedPorts) {
      const hit = await probePort(port, 500);
      if (hit) {
        activePort = hit.port;
        lastVersion = hit.version;
        setBadge(true);
        chrome.storage.local.set({ activePort: hit.port });
        return {
          online: true,
          port: hit.port,
          version: hit.version,
          latencyMs: hit.latencyMs,
          enabled: interceptionEnabled,
        };
      }
    }

    setBadge(false);
    return {
      online: false,
      port: null,
      version: null,
      latencyMs: null,
      enabled: interceptionEnabled,
    };
  })();

  try {
    return await discoverInFlight;
  } finally {
    discoverInFlight = null;
  }
}

async function sendIntercept(payload, timeoutMs = 2000) {
  // Always verify / auto-discover right before sending
  const health = await discoverBridgePort();
  if (!health.online || !health.port) {
    return { ok: false, offline: true, error: "App Offline" };
  }

  try {
    const resp = await fetchWithTimeout(
      `http://127.0.0.1:${health.port}/intercept`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      timeoutMs
    );
    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}));
      return { ok: false, offline: false, error: data.error || `HTTP ${resp.status}` };
    }
    const data = await resp.json().catch(() => ({ ok: true }));
    startFallbackPollingBurst(180_000);
    return { ok: true, data, port: health.port };
  } catch {
    setBadge(false);
    return { ok: false, offline: true, error: "App Offline" };
  }
}

function triggerBrowserFallback(url, originalUrl) {
  const target = normalizeUrl(url || originalUrl);
  if (!target || shouldSkipUrl(target)) return;
  addBypassUrl(target);
  if (originalUrl && normalizeUrl(originalUrl) !== target) {
    addBypassUrl(originalUrl);
  }
  chrome.downloads.download({ url: target }, () => {
    void chrome.runtime.lastError;
  });
}

async function pollFallbackUrlsOnce() {
  if (!activePort) return;
  try {
    const resp = await fetchWithTimeout(
      `http://127.0.0.1:${activePort}/fallback-urls`,
      { method: "GET" },
      800
    );
    if (!resp.ok) return;
    const data = await resp.json().catch(() => null);
    if (!data || !Array.isArray(data.urls) || data.urls.length === 0) return;
    for (const url of data.urls) {
      triggerBrowserFallback(url);
    }
  } catch {
    // Ignore transient network errors while polling
  }
}

function startFallbackPollingBurst(durationMs = 180_000) {
  fallbackPollUntil = Math.max(fallbackPollUntil, Date.now() + durationMs);
  if (fallbackPollTimer) return;
  fallbackPollTimer = setInterval(async () => {
    if (Date.now() > fallbackPollUntil) {
      clearInterval(fallbackPollTimer);
      fallbackPollTimer = null;
      return;
    }
    await pollFallbackUrlsOnce();
  }, 1200);
}

function cancelAndEraseDownload(downloadId) {
  chrome.downloads.cancel(downloadId, () => {
    void chrome.runtime.lastError;
    chrome.downloads.erase({ id: downloadId }, () => {
      void chrome.runtime.lastError;
    });
  });
}

function isHistoricalOrCompletedDownload(item) {
  // Ignore history entries that Chrome/Edge replays on startup or extension reload
  if (item.state && item.state !== "in_progress") return true;
  if (item.endTime) return true;
  if (item.totalBytes > 0 && item.bytesReceived >= item.totalBytes) return true;
  if (item.startTime) {
    const startedAt = Date.parse(item.startTime);
    if (Number.isFinite(startedAt) && Date.now() - startedAt > MAX_DOWNLOAD_AGE_MS) {
      return true;
    }
  }
  return false;
}

// Seamless interception: cancel native download immediately so browser Save popup never appears
chrome.downloads.onCreated.addListener((item) => {
  if (!interceptionEnabled) return;
  if (!item || typeof item.id !== "number") return;

  // Never re-intercept downloads created by this extension (cancel/offline fallback)
  if (item.byExtensionId && item.byExtensionId === chrome.runtime.id) return;

  // Deduplicate repeated onCreated events for the same download id
  if (seenDownloadIds.has(item.id)) return;

  // Ignore completed, interrupted, or old downloads restored when the browser starts
  if (isHistoricalOrCompletedDownload(item)) return;

  const url = normalizeUrl(item.finalUrl || item.url);
  const originalUrl = normalizeUrl(item.url);

  // 1. Ignore unsupported/internal schemes
  if (shouldSkipUrl(url)) return;

  // 2. If user cancelled in desktop app (or app was offline), let browser handle normally
  if (consumeBypassUrl(url, originalUrl)) {
    return;
  }

  seenDownloadIds.add(item.id);
  if (seenDownloadIds.size > 500) {
    const oldest = seenDownloadIds.values().next().value;
    if (oldest !== undefined) seenDownloadIds.delete(oldest);
  }

  // 3. Immediately cancel & erase browser download so Chrome/Edge shows NO Save popup
  cancelAndEraseDownload(item.id);

  // 4. Forward metadata to desktop app Add New dialog
  (async () => {
    let filename = "";
    if (item.filename) {
      const parts = item.filename.split(/[\\/]/);
      filename = parts[parts.length - 1] || "";
    }
    const cookies = await getCookiesHeader(url);
    const referrer = item.referrer || "";

    const result = await sendIntercept({
      url,
      filename: filename || undefined,
      referrer: referrer || undefined,
      mimeType: item.mime || undefined,
      fileSize: typeof item.totalBytes === "number" && item.totalBytes > 0 ? item.totalBytes : undefined,
      source: "browser",
      cookies: cookies || undefined,
      headers: {
        "User-Agent": navigator.userAgent,
      },
    });

    // 5. If desktop app is offline or unreachable, hand back to browser seamlessly
    if (!result.ok) {
      triggerBrowserFallback(url, originalUrl);
    }
  })();
});

// Right-click context menu: "Download with IDM Free"
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID) return;

  const url = normalizeUrl(info.linkUrl || info.srcUrl || info.pageUrl);
  if (!url || (!url.startsWith("http://") && !url.startsWith("https://") && !url.startsWith("magnet:"))) {
    showNotification("Instant Download Manager Free", "No supported link or media URL found.");
    return;
  }

  const referrer = info.pageUrl || tab?.url || "";
  const lower = url.toLowerCase();
  const source = lower.includes("instagram.com/") && (lower.includes("/reel/") || lower.includes("/reels/") || lower.includes("/p/"))
    ? "instagram"
    : lower.includes("youtube.com/") || lower.includes("youtu.be/")
      ? "youtube"
      : "context-menu";

  const cookies = url.startsWith("http") ? await getCookiesHeader(url) : "";
  const res = await sendIntercept({
    url,
    referrer: referrer || undefined,
    source,
    cookies: cookies || undefined,
    headers: { "User-Agent": navigator.userAgent },
  });

  if (res.ok) {
    showNotification(
      "Sent to Instant Download Manager Free",
      res.data?.filename ? `Opened: ${res.data.filename}` : "Opened in desktop app."
    );
  } else {
    showNotification(
      "App Offline",
      "Start Instant Download Manager Free to download this link."
    );
  }
});

// Handle messages from popup and content scripts (YouTube / Instagram buttons)
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "CHECK_HEALTH" || message?.type === "TEST_CONNECTION") {
    discoverBridgePort().then(sendResponse);
    return true;
  }

  if (message?.type === "SEND_MEDIA_URL" || message?.type === "SEND_URL") {
    (async () => {
      const url = normalizeUrl(message.url);
      if (!url || (!url.startsWith("http://") && !url.startsWith("https://") && !url.startsWith("magnet:"))) {
        sendResponse({ ok: false, error: "Unsupported URL scheme." });
        return;
      }
      const source = String(message.source || "popup").toLowerCase();
      const cookies = url.startsWith("http") ? await getCookiesHeader(url) : "";
      const res = await sendIntercept(
        {
          url,
          referrer: message.referrer || undefined,
          source,
          cookies: cookies || undefined,
          headers: { "User-Agent": navigator.userAgent },
        },
        2500
      );
      sendResponse(res);
    })().catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
});

// Kick off auto-discovery immediately when the service worker loads
discoverBridgePort();
