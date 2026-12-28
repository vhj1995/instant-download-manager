const toggleEnabled = document.getElementById("toggle-enabled");
const inputManualUrl = document.getElementById("input-manual-url");
const btnSend = document.getElementById("btn-send");
const statusBadge = document.getElementById("status-badge");
const statusText = document.getElementById("status-text");
const connectionDetail = document.getElementById("connection-detail");
const feedback = document.getElementById("feedback");

function showMessage(msg, isError = false) {
  feedback.textContent = msg;
  feedback.classList.toggle("error", isError);
  if (msg) {
    setTimeout(() => {
      if (feedback.textContent === msg) feedback.textContent = "";
    }, 3000);
  }
}

function renderStatus(res) {
  const online = Boolean(res && res.online);
  statusBadge.classList.toggle("online", online);
  statusBadge.classList.toggle("offline", !online);
  statusText.textContent = online ? "Connected" : "App Offline";

  if (online) {
    const parts = ["Auto-connected"];
    if (res.version) parts.push(`v${res.version}`);
    if (res.port) parts.push(`port ${res.port}`);
    connectionDetail.textContent = parts.join(" · ");
  } else {
    connectionDetail.textContent =
      "Start Instant Download Manager Free — downloads will use the browser until connected.";
  }
}

function refreshHealth() {
  chrome.runtime.sendMessage({ type: "CHECK_HEALTH" }, (res) => {
    void chrome.runtime.lastError;
    renderStatus(res);
  });
}

let healthTimer = null;

async function init() {
  const stored = await chrome.storage.local.get(["enabled"]);
  toggleEnabled.checked = stored.enabled !== false;
  refreshHealth();
  healthTimer = setInterval(refreshHealth, 3000);
}

window.addEventListener("unload", () => {
  if (healthTimer) clearInterval(healthTimer);
});

inputManualUrl.addEventListener("keydown", (e) => {
  if (e.key === "Enter") btnSend.click();
});

toggleEnabled.addEventListener("change", async () => {
  await chrome.storage.local.set({ enabled: toggleEnabled.checked });
  showMessage(toggleEnabled.checked ? "Interception enabled" : "Interception paused");
});

btnSend.addEventListener("click", () => {
  const url = inputManualUrl.value.trim();
  if (!url) {
    showMessage("Paste a URL first", true);
    return;
  }
  btnSend.disabled = true;
  chrome.runtime.sendMessage({ type: "SEND_URL", url, source: "popup" }, (res) => {
    void chrome.runtime.lastError;
    btnSend.disabled = false;
    if (res && res.ok) {
      inputManualUrl.value = "";
      showMessage("Sent to Instant Download Manager");
    } else {
      showMessage(res?.error || "App Offline", true);
    }
  });
});

init();
