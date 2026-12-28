const DEFAULT_CONFIG = {
  enabled: true,
  port: 45721,
  token: "",
};

const CONTEXT_MENU_ID = "download-with-idm-free";

// In-memory config cache so downloads.onCreated can pause synchronously with zero async delay
let cachedConfig = { ...DEFAULT_CONFIG };
const bypassingIds = new Set();

function hydrateConfig() {
  chrome.storage.local.get(["enabled", "port", "token"], (stored) => {
    void chrome.runtime.lastError;
    cachedConfig = {
      enabled: stored?.enabled !== false,
      port: Number(stored?.port) || DEFAULT_CONFIG.port,
      token: typeof stored?.token === "string" ? stored.token.trim() : "",
    };
  });
}

hydrateConfig();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.enabled) cachedConfig.enabled = changes.enabled.newValue !== false;
  if (changes.port) cachedConfig.port = Number(changes.port.newValue) || DEFAULT_CONFIG.port;
  if (changes.token) {
    cachedConfig.token =
      typeof changes.token.newValue === "string" ? changes.token.newValue.trim() : "";
  }
});

async function getConfig() {
  const stored = await chrome.storage.local.get(["enabled", "port", "token"]);
  cachedConfig = {
    enabled: stored.enabled !== false,
    port: Number(stored.port) || DEFAULT_CONFIG.port,
    token: typeof stored.token === "string" ? stored.token.trim() : "",
  };
  return cachedConfig;
}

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

chrome.runtime.onInstalled.addListener(() => {
  hydrateConfig();
  registerContextMenu();
});

chrome.runtime.onStartup.addListener(() => {
  hydrateConfig();
  registerContextMenu();
});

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
    lower.startsWith("file:") ||
    lower.startsWith("chrome:") ||
    lower.startsWith("chrome-extension:") ||
    lower.startsWith("edge:") ||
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

async function fetchWithTimeout(url, options = {}, timeoutMs = 1500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function sendToDesktopApp(payload, timeoutMs = 1500) {
  const config = await getConfig();
  if (!config.token) {
    return { ok: false, error: "Shared token not configured in extension popup." };
  }

  const endpoint = `http://127.0.0.1:${config.port}/api/downloads`;
  const resp = await fetchWithTimeout(
    endpoint,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-IDM-Token": config.token,
      },
      body: JSON.stringify(payload),
    },
    timeoutMs
  );

  if (!resp.ok) {
    const data = await resp.json().catch(() => ({}));
    return { ok: false, error: data.error || `HTTP ${resp.status}` };
  }

  const data = await resp.json().catch(() => ({ ok: true }));
  return { ok: true, data };
}

function resumeNativeDownload(downloadId) {
  bypassingIds.add(downloadId);
  chrome.downloads.resume(downloadId, () => {
    void chrome.runtime.lastError;
    setTimeout(() => bypassingIds.delete(downloadId), 5000);
  });
}

function cancelAndEraseNativeDownload(downloadId) {
  chrome.downloads.cancel(downloadId, () => {
    void chrome.runtime.lastError;
    chrome.downloads.erase({ id: downloadId }, () => {
      void chrome.runtime.lastError;
    });
  });
}

chrome.downloads.onCreated.addListener((item) => {
  if (bypassingIds.has(item.id)) return;
  if (!cachedConfig.enabled || !cachedConfig.token) return;

  const url = item.finalUrl || item.url || "";
  if (shouldSkipUrl(url)) return;

  // Pause IMMEDIATELY (synchronously before any async work) so Chrome/Edge stops downloading
  // while we hand off to the desktop app within 1.5s.
  chrome.downloads.pause(item.id, () => {
    void chrome.runtime.lastError;
  });

  (async () => {
    let filename = "";
    if (item.filename) {
      const parts = item.filename.split(/[\\/]/);
      filename = parts[parts.length - 1] || "";
    }

    const cookies = await getCookiesHeader(url);
    const referrer = item.referrer || "";

    try {
      const result = await sendToDesktopApp(
        {
          url,
          filename: filename || undefined,
          referrer: referrer || undefined,
          cookies: cookies || undefined,
          headers: {
            "User-Agent": navigator.userAgent,
          },
          start_immediately: true,
        },
        1500
      );

      if (result.ok) {
        cancelAndEraseNativeDownload(item.id);
      } else {
        // Bridge rejected or token mismatch — resume native browser download cleanly
        resumeNativeDownload(item.id);
      }
    } catch {
      // Desktop app is offline or timed out — fall back gracefully to browser download
      resumeNativeDownload(item.id);
    }
  })();
});

// Right-click context menu: "Download with IDM Free"
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID) return;

  const url = (info.linkUrl || info.srcUrl || info.pageUrl || "").trim();
  if (!url || (!url.startsWith("http://") && !url.startsWith("https://") && !url.startsWith("magnet:"))) {
    showNotification("Instant Download Manager Free", "No supported link or media URL found.");
    return;
  }

  const cookies = url.startsWith("http") ? await getCookiesHeader(url) : "";
  const referrer = info.pageUrl || tab?.url || "";

  try {
    const res = await sendToDesktopApp(
      {
        url,
        referrer: referrer || undefined,
        cookies: cookies || undefined,
        headers: { "User-Agent": navigator.userAgent },
        start_immediately: true,
      },
      2500
    );

    if (res.ok) {
      showNotification(
        "Sent to Instant Download Manager Free",
        res.data?.filename ? `Queued: ${res.data.filename}` : "Download sent to desktop app."
      );
    } else {
      showNotification(
        "Could not send download",
        res.error || "Check that the desktop app is running and the token matches."
      );
    }
  } catch {
    showNotification(
      "App Offline",
      "Start Instant Download Manager Free to download this link."
    );
  }
});

async function checkBridgeHealth() {
  const config = await getConfig();
  const start = Date.now();
  try {
    const resp = await fetchWithTimeout(
      `http://127.0.0.1:${config.port}/health`,
      { method: "GET" },
      1500
    );
    const data = await resp.json().catch(() => ({}));
    const latencyMs = Date.now() - start;
    const online = resp.ok && data.ok === true;
    chrome.action.setBadgeText({ text: online ? "" : "OFF" });
    if (!online) {
      chrome.action.setBadgeBackgroundColor({ color: "#e11d48" });
    }
    return { online, hasToken: Boolean(config.token), latencyMs, data };
  } catch {
    chrome.action.setBadgeText({ text: "OFF" });
    chrome.action.setBadgeBackgroundColor({ color: "#e11d48" });
    return { online: false, hasToken: Boolean(config.token), latencyMs: null };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "CHECK_HEALTH" || message?.type === "TEST_CONNECTION") {
    checkBridgeHealth().then(sendResponse);
    return true;
  }

  if (message?.type === "SEND_URL") {
    (async () => {
      const url = String(message.url || "").trim();
      if (!url || url.toLowerCase().startsWith("blob:") || url.toLowerCase().startsWith("data:")) {
        sendResponse({ ok: false, error: "Unsupported URL scheme." });
        return;
      }
      const cookies = url.startsWith("http") ? await getCookiesHeader(url) : "";
      const res = await sendToDesktopApp(
        {
          url,
          cookies: cookies || undefined,
          headers: { "User-Agent": navigator.userAgent },
          start_immediately: true,
        },
        2500
      );
      sendResponse(res);
    })().catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
});
