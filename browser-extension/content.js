(() => {
  "use strict";

  const HOST = window.location.hostname.toLowerCase();
  const IS_YOUTUBE = HOST.includes("youtube.com");
  const IS_INSTAGRAM = HOST.includes("instagram.com");

  if (!IS_YOUTUBE && !IS_INSTAGRAM) return;

  const DOWNLOAD_ICON = `<svg class="idm-dl-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>`;

  let toastTimer = null;
  let lastUrl = window.location.href;
  let syncScheduled = false;

  function showToast(message, variant = "ok") {
    let toast = document.getElementById("idm-free-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "idm-free-toast";
      toast.className = "idm-free-toast";
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.remove("is-ok", "is-offline", "is-visible");
    toast.classList.add(variant === "offline" ? "is-offline" : "is-ok");
    // Trigger reflow for clean transition
    void toast.offsetWidth;
    toast.classList.add("is-visible");

    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove("is-visible");
    }, 2600);
  }

  function sendMediaToApp(btn, url, source, defaultLabel) {
    if (!btn || btn.dataset.idmBusy === "true") return;
    btn.dataset.idmBusy = "true";

    const labelEl = btn.querySelector(".idm-dl-label");
    if (labelEl) labelEl.textContent = "Sending…";

    try {
      chrome.runtime.sendMessage(
        {
          type: "SEND_MEDIA_URL",
          url,
          source,
          referrer: window.location.href,
        },
        (res) => {
          void chrome.runtime.lastError;
          btn.dataset.idmBusy = "false";
          const ok = Boolean(res && res.ok);

          btn.classList.remove("is-sent", "is-offline");
          btn.classList.add(ok ? "is-sent" : "is-offline");
          if (labelEl) labelEl.textContent = ok ? "Sent!" : "App Offline";
          showToast(
            ok
              ? "Sent to Downloader"
              : "App Offline — start Instant Download Manager Free",
            ok ? "ok" : "offline"
          );

          setTimeout(() => {
            btn.classList.remove("is-sent", "is-offline");
            if (labelEl) labelEl.textContent = defaultLabel;
          }, 2200);
        }
      );
    } catch {
      btn.dataset.idmBusy = "false";
      showToast("Reload this tab to reconnect extension", "offline");
      if (labelEl) labelEl.textContent = defaultLabel;
    }
  }

  function createButton({ label, className, getUrl, source }) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `idm-dl-btn ${className}`;
    btn.dataset.idmInjected = "true";
    btn.title = `Send to Instant Download Manager Free`;
    btn.innerHTML = `${DOWNLOAD_ICON}<span class="idm-dl-label">${label}</span>`;

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const targetUrl = getUrl();
      if (!targetUrl) {
        showToast("Could not detect media URL", "offline");
        return;
      }
      sendMediaToApp(btn, targetUrl, source, label);
    });

    return btn;
  }

  // ---------------- YouTube ----------------
  function syncYouTube() {
    const path = window.location.pathname;
    const isWatch = path === "/watch";
    const isShort = path.startsWith("/shorts/");

    // Clean up buttons when navigating away from watch/shorts pages
    if (!isWatch && !isShort) {
      document
        .querySelectorAll('[data-idm-injected="true"]')
        .forEach((el) => el.remove());
      return;
    }

    if (isWatch) {
      // Remove any shorts button if we transitioned directly
      document
        .querySelectorAll(".idm-dl-yt-short")
        .forEach((el) => el.remove());

      if (document.querySelector(".idm-dl-yt-watch[data-idm-injected='true']")) {
        return;
      }

      const target =
        document.querySelector("#above-the-fold #top-level-buttons-computed") ||
        document.querySelector("ytd-watch-metadata #top-level-buttons-computed") ||
        document.querySelector("#actions-inner #menu") ||
        document.querySelector("#actions #actions-inner");

      const btn = createButton({
        label: "Download",
        className: "idm-dl-yt-watch",
        getUrl: () => window.location.href,
        source: "youtube",
      });

      if (target) {
        target.insertBefore(btn, target.firstChild);
      } else {
        const player = document.querySelector("#movie_player") || document.querySelector("ytd-player");
        if (player && !player.querySelector('[data-idm-injected="true"]')) {
          btn.classList.add("idm-dl-floating-corner");
          player.style.position = player.style.position || "relative";
          player.appendChild(btn);
        }
      }
      return;
    }

    if (isShort) {
      document
        .querySelectorAll(".idm-dl-yt-watch")
        .forEach((el) => el.remove());

      if (document.querySelector(".idm-dl-yt-short[data-idm-injected='true']")) {
        return;
      }

      const btn = createButton({
        label: "Download",
        className: "idm-dl-yt-short",
        getUrl: () => window.location.href,
        source: "youtube",
      });
      document.body.appendChild(btn);
    }
  }

  // ---------------- Instagram ----------------
  function resolveInstagramUrl(container) {
    if (container) {
      const link = container.querySelector('a[href*="/reel/"], a[href*="/p/"]');
      if (link && link.href) return link.href;
    }
    return window.location.href;
  }

  function isInstagramMediaPath() {
    const p = window.location.pathname;
    return p.startsWith("/reel/") || p.startsWith("/reels/") || p.startsWith("/p/");
  }

  function syncInstagram() {
    if (!isInstagramMediaPath()) {
      document
        .querySelectorAll('[data-idm-injected="true"]')
        .forEach((el) => el.remove());
      return;
    }

    const path = window.location.pathname;
    const isReelsFeed = path.startsWith("/reels/");

    if (isReelsFeed) {
      // Remove single-page floating pill if we moved into the scrollable /reels/ feed
      document
        .querySelectorAll(".idm-dl-ig-fixed")
        .forEach((el) => el.remove());

      // Inject once per visible Reel container (video wrapper)
      const videos = document.querySelectorAll("main video");
      videos.forEach((video) => {
        const container = video.closest("section, article") || video.parentElement?.parentElement;
        if (!container) return;
        if (container.querySelector('[data-idm-injected="true"]')) return;

        const computed = window.getComputedStyle(container);
        if (computed.position === "static") {
          container.style.position = "relative";
        }

        const btn = createButton({
          label: "Download Reel",
          className: "idm-dl-ig-overlay",
          getUrl: () => resolveInstagramUrl(container),
          source: "instagram",
        });
        container.appendChild(btn);
      });

      // Fallback floating button if Instagram DOM layout changed and no container matched
      if (!document.querySelector('[data-idm-injected="true"]')) {
        const btn = createButton({
          label: "Download Reel",
          className: "idm-dl-ig-fixed",
          getUrl: () => window.location.href,
          source: "instagram",
        });
        document.body.appendChild(btn);
      }
      return;
    }

    // Single Reel (/reel/<id>/) or Post (/p/<id>/)
    document
      .querySelectorAll(".idm-dl-ig-overlay")
      .forEach((el) => el.remove());

    if (document.querySelector(".idm-dl-ig-fixed[data-idm-injected='true']")) {
      return;
    }

    const btn = createButton({
      label: "Download Reel",
      className: "idm-dl-ig-fixed",
      getUrl: () => window.location.href,
      source: "instagram",
    });
    document.body.appendChild(btn);
  }

  function runSync() {
    syncScheduled = false;
    if (IS_YOUTUBE) syncYouTube();
    if (IS_INSTAGRAM) syncInstagram();
  }

  function scheduleSync() {
    if (syncScheduled) return;
    syncScheduled = true;
    requestAnimationFrame(runSync);
  }

  // SPA navigation listeners
  if (IS_YOUTUBE) {
    window.addEventListener("yt-navigate-finish", () => {
      document
        .querySelectorAll('[data-idm-injected="true"]')
        .forEach((el) => el.remove());
      setTimeout(runSync, 250);
    });
  }
  window.addEventListener("popstate", () => setTimeout(runSync, 200));

  // Observe DOM mutations for dynamic SPA loads and infinite scrolling
  const observer = new MutationObserver(() => {
    if (window.location.href !== lastUrl) {
      lastUrl = window.location.href;
      document
        .querySelectorAll('[data-idm-injected="true"]')
        .forEach((el) => el.remove());
    }
    scheduleSync();
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  // Periodic URL check fallback for SPAs using history.pushState silently
  setInterval(() => {
    if (window.location.href !== lastUrl) {
      lastUrl = window.location.href;
      document
        .querySelectorAll('[data-idm-injected="true"]')
        .forEach((el) => el.remove());
      runSync();
    } else {
      scheduleSync();
    }
  }, 1500);

  runSync();
})();
