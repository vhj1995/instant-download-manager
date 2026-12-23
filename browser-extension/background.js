const DEFAULT_CONFIG = {
  enabled: true,
  port: 45721,
  token: "",
};

async function getConfig() {
  const stored = await chrome.storage.local.get(["enabled", "port", "token"]);
  return {
    enabled: stored.enabled !== false,
    port: Number(stored.port) || DEFAULT_CONFIG.port,
    token: typeof stored.token === "string" ? stored.token.trim() : "",
  };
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

async function fetchWithTimeout(url, options = {}, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function sendToDesktopApp(payload) {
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
    4500
  );

  if (!resp.ok) {
    const data = await resp.json().catch(() => ({}));
    return { ok: false, error: data.error || `HTTP ${resp.status}` };
  }

  const data = await resp.json().catch(() => ({ ok: true }));
  return { ok: true, data };
}

chrome.downloads.onCreated.addListener(async (item) => {
  const config = await getConfig();
  if (!config.enabled || !config.token) return;

  const url = item.finalUrl || item.url || "";
  if (shouldSkipUrl(url)) return;

  // Extract base filename from path if Chrome already knows it
  let filename = "";
  if (item.filename) {
    const parts = item.filename.split(/[\\/]/);
    filename = parts[parts.length - 1] || "";
  }

  const cookies = await getCookiesHeader(url);
  const referrer = item.referrer || "";

  try {
    const result = await sendToDesktopApp({
      url,
      filename: filename || undefined,
      referrer: referrer || undefined,
      cookies: cookies || undefined,
      headers: {
        "User-Agent": navigator.userAgent,
      },
      start_immediately: true,
    });

    if (result.ok) {
      // Cancel browser's native download ONLY after the desktop app confirmed receipt
      chrome.downloads.cancel(item.id, () => {
        void chrome.runtime.lastError;
        chrome.downloads.erase({ id: item.id }, () => {
          void chrome.runtime.lastError;
        });
      });
    }
  } catch {
    // Desktop app is offline — gracefully allow browser's native download to continue
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "CHECK_HEALTH") {
    getConfig().then(async (config) => {
      try {
        const resp = await fetchWithTimeout(
          `http://127.0.0.1:${config.port}/health`,
          { method: "GET" },
          2500
        );
        const data = await resp.json().catch(() => ({}));
        const online = resp.ok && data.ok === true;
        chrome.action.setBadgeText({ text: online ? "" : "OFF" });
        if (!online) {
          chrome.action.setBadgeBackgroundColor({ color: "#e11d48" });
        }
        sendResponse({ online, hasToken: Boolean(config.token), data });
      } catch {
        chrome.action.setBadgeText({ text: "OFF" });
        chrome.action.setBadgeBackgroundColor({ color: "#e11d48" });
        sendResponse({ online: false, hasToken: Boolean(config.token) });
      }
    });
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
      const res = await sendToDesktopApp({
        url,
        cookies: cookies || undefined,
        headers: { "User-Agent": navigator.userAgent },
        start_immediately: true,
      });
      sendResponse(res);
    })().catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
});
