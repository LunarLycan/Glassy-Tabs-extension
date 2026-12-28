(() => {
  "use strict";

  const DEFAULTS = {
    transparency: true,
    darkreader: true,
    wallpaper: true,
    customUrl: "",
    blur: 8,
    tint: 35,
    skippedSites: []
  };

  const WALLPAPER_LAYER_ID = "glassy-tabs-wallpaper-layer";
  const TINT_LAYER_ID = "glassy-tabs-tint-layer";

  let currentSettings = { ...DEFAULTS };

  function isSafeImageUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return false;
    try {
      const parsed = new URL(rawUrl);
      return (
        parsed.protocol === "https:" ||
        parsed.protocol === "http:" ||
        parsed.protocol === "chrome-extension:"
      );
    } catch {
      return false;
    }
  }

  function toCssUrl(url) {
    // Escape characters that could break out of url("...")
    const escaped = url.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n|\r/g, "");
    return `url("${escaped}")`;
  }

  function clampNumber(value, min, max, fallback) {
    const num = Number(value);
    if (Number.isNaN(num)) return fallback;
    return Math.min(max, Math.max(min, num));
  }

  function getWallpaperUrl(settings) {
    const trimmed = typeof settings.customUrl === "string" ? settings.customUrl.trim() : "";
    if (trimmed && isSafeImageUrl(trimmed)) {
      return trimmed;
    }
    return chrome.runtime.getURL("wallpaper.jpg");
  }

  function ensureBackdropLayers() {
    const root = document.documentElement;
    if (!root) return;

    if (!document.getElementById(WALLPAPER_LAYER_ID)) {
      const wpLayer = document.createElement("div");
      wpLayer.id = WALLPAPER_LAYER_ID;
      wpLayer.setAttribute("aria-hidden", "true");
      root.appendChild(wpLayer);
    }

    if (!document.getElementById(TINT_LAYER_ID)) {
      const tintLayer = document.createElement("div");
      tintLayer.id = TINT_LAYER_ID;
      tintLayer.setAttribute("aria-hidden", "true");
      root.appendChild(tintLayer);
    }
  }

  function removeBackdropLayers() {
    document.getElementById(WALLPAPER_LAYER_ID)?.remove();
    document.getElementById(TINT_LAYER_ID)?.remove();
  }

  function isCurrentSiteSkipped(settings) {
    const host = location.hostname.toLowerCase();
    if (!host) return false;
    const list = Array.isArray(settings.skippedSites) ? settings.skippedSites : [];
    return list.includes(host);
  }

  function applySettings(settings) {
    currentSettings = { ...DEFAULTS, ...settings };
    const root = document.documentElement;
    if (!root) return;

    const skipped = isCurrentSiteSkipped(currentSettings);
    if (skipped) {
      root.removeAttribute("data-gt-enabled");
      root.removeAttribute("data-gt-transparency");
      root.removeAttribute("data-gt-dark");
      root.removeAttribute("data-gt-wallpaper");
      root.style.removeProperty("--gt-blur");
      root.style.removeProperty("--gt-tint");
      root.style.removeProperty("--gt-wallpaper");
      removeBackdropLayers();
      return;
    }

    const blurPx = clampNumber(currentSettings.blur, 0, 30, DEFAULTS.blur);
    const tintPct = clampNumber(currentSettings.tint, 0, 100, DEFAULTS.tint);
    const wallpaperUrl = getWallpaperUrl(currentSettings);

    root.setAttribute("data-gt-enabled", "true");
    root.setAttribute("data-gt-transparency", String(Boolean(currentSettings.transparency)));
    root.setAttribute("data-gt-dark", String(Boolean(currentSettings.darkreader)));
    root.setAttribute("data-gt-wallpaper", String(Boolean(currentSettings.wallpaper)));

    root.style.setProperty("--gt-blur", `${blurPx}px`);
    root.style.setProperty("--gt-tint", String(tintPct / 100));
    root.style.setProperty("--gt-wallpaper", currentSettings.wallpaper ? toCssUrl(wallpaperUrl) : "none");

    ensureBackdropLayers();
  }

  // Initial load from storage
  function loadAndApply() {
    chrome.storage.sync.get(DEFAULTS, (stored) => {
      if (chrome.runtime.lastError) {
        applySettings(DEFAULTS);
        return;
      }
      applySettings(stored);
    });
  }

  // React to live updates from the popup
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== "object") return false;

    if (message.type === "GLASSY_TABS_APPLY") {
      applySettings(message.settings || currentSettings);
      sendResponse({
        ok: true,
        host: location.hostname,
        skipped: isCurrentSiteSkipped(currentSettings)
      });
      return true;
    }

    if (message.type === "GLASSY_TABS_PING") {
      sendResponse({
        ok: true,
        host: location.hostname,
        skipped: isCurrentSiteSkipped(currentSettings),
        enabled: document.documentElement?.getAttribute("data-gt-enabled") === "true"
      });
      return true;
    }

    return false;
  });

  // Sync changes across all open tabs when settings change in storage
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync") return;
    const next = { ...currentSettings };
    for (const [key, change] of Object.entries(changes)) {
      if (key in DEFAULTS) {
        next[key] = change.newValue;
      }
    }
    applySettings(next);
  });

  // Prevent sites from removing our backdrop layers on SPA navigations
  document.addEventListener("DOMContentLoaded", () => {
    if (!isCurrentSiteSkipped(currentSettings)) {
      ensureBackdropLayers();
    }
  });

  loadAndApply();
})();
