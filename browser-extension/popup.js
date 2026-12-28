const toggleEnabled = document.getElementById("toggle-enabled");
const inputPort = document.getElementById("input-port");
const inputToken = document.getElementById("input-token");
const btnSave = document.getElementById("btn-save");
const btnTest = document.getElementById("btn-test");
const inputManualUrl = document.getElementById("input-manual-url");
const btnSend = document.getElementById("btn-send");
const statusBadge = document.getElementById("status-badge");
const statusText = document.getElementById("status-text");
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

async function refreshHealth() {
  chrome.runtime.sendMessage({ type: "CHECK_HEALTH" }, (res) => {
    void chrome.runtime.lastError;
    const online = Boolean(res && res.online);
    statusBadge.classList.toggle("online", online);
    statusBadge.classList.toggle("offline", !online);
    statusText.textContent = online ? "Connected" : "App Offline";
    if (online && res && res.hasToken === false && !feedback.textContent) {
      showMessage("Paste the shared token from Settings to enable interception", true);
    }
  });
}

let healthTimer = null;

async function init() {
  const stored = await chrome.storage.local.get(["enabled", "port", "token"]);
  toggleEnabled.checked = stored.enabled !== false;
  inputPort.value = stored.port || 45721;
  inputToken.value = stored.token || "";
  refreshHealth();
  healthTimer = setInterval(refreshHealth, 5000);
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

btnSave.addEventListener("click", async () => {
  const port = Math.max(1024, Math.min(65535, Number(inputPort.value) || 45721));
  const token = inputToken.value.trim();
  await chrome.storage.local.set({ port, token });
  inputPort.value = port;
  showMessage("Connection settings saved");
  refreshHealth();
});

btnTest.addEventListener("click", () => {
  btnTest.disabled = true;
  statusText.textContent = "Testing…";
  chrome.runtime.sendMessage({ type: "TEST_CONNECTION" }, (res) => {
    void chrome.runtime.lastError;
    btnTest.disabled = false;
    const online = Boolean(res && res.online);
    statusBadge.classList.toggle("online", online);
    statusBadge.classList.toggle("offline", !online);
    statusText.textContent = online ? "Connected" : "App Offline";
    if (online) {
      const ver = res?.data?.version ? `v${res.data.version}` : "app";
      const ms = typeof res?.latencyMs === "number" ? ` (${res.latencyMs}ms)` : "";
      showMessage(
        res.hasToken
          ? `Connected to ${ver}${ms}`
          : `Connected to ${ver}, but shared token is empty`,
        !res.hasToken
      );
    } else {
      showMessage("App Offline — start Instant Download Manager Free", true);
    }
  });
});

btnSend.addEventListener("click", () => {
  const url = inputManualUrl.value.trim();
  if (!url) {
    showMessage("Paste a URL first", true);
    return;
  }
  chrome.runtime.sendMessage({ type: "SEND_URL", url }, (res) => {
    if (res && res.ok) {
      inputManualUrl.value = "";
      showMessage("Sent to Instant Download Manager");
    } else {
      showMessage(res?.error || "Could not reach app", true);
    }
  });
});

init();
