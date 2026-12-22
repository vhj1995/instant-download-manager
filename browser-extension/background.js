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

async function sendToDesktopApp(payload) {
  const config = await getConfig();
  if (!config.token) {
    return { ok: false, error: "Shared token not configured in extension popup." };
  }

  const endpoint = `http://127.0.0.1:${config.port}/api/downloads`;
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-IDM-Token": config.token,
    },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    const data = await resp.json().catch(() => ({}));
    return { ok: false, error: data.error || `HTTP ${resp.status}` };
  }

  const data = await resp.json();
  return { ok: true, data };
}

chrome.downloads.onCreated.addListener(async (item) => {
  const config = await getConfig();
  if (!config.enabled || !config.token) return;

  const url = item.finalUrl || item.url || "";
  if (!url.startsWith("http://") && !url.startsWith("https://")) return;

  // Skip tiny data/blob or localhost links
  if (url.startsWith("http://127.0.0.1:") || url.startsWith("http://localhost:")) {
    return;
  }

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
        chrome.downloads.erase({ id: item.id });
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
        const resp = await fetch(`http://127.0.0.1:${config.port}/health`);
        const data = await resp.json();
        sendResponse({ online: resp.ok && data.ok === true, data });
      } catch {
        sendResponse({ online: false });
      }
    });
    return true;
  }

  if (message?.type === "SEND_URL") {
    (async () => {
      const url = String(message.url || "").trim();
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
