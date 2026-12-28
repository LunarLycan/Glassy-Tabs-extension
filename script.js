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

const DEFAULT_WALLPAPER = "wallpaper.jpg";
const STORAGE_FALLBACK_KEY = "glassyTabsSettings";

const hasChromeStorage =
  typeof chrome !== "undefined" && Boolean(chrome.storage && chrome.storage.sync);
const hasChromeTabs = typeof chrome !== "undefined" && Boolean(chrome.tabs);

const ui = {
  siteName: document.getElementById("siteName"),
  reloadBtn: document.getElementById("reload"),
  status: document.getElementById("status"),
  skip: document.getElementById("skip"),
  siteOptionsCard: document.getElementById("siteOptionsCard"),
  transparency: document.getElementById("transparency"),
  darkreader: document.getElementById("darkreader"),
  wallpaper: document.getElementById("wallpaper"),
  wallpaperControls: document.getElementById("wallpaperControls"),
  toggleUrlBtn: document.getElementById("toggleUrlBtn"),
  resetUrlBtn: document.getElementById("resetUrlBtn"),
  customUrl: document.getElementById("customUrl"),
  preview: document.getElementById("preview"),
  previewWrap: document.querySelector(".preview-wrap"),
  blur: document.getElementById("blur"),
  blurValue: document.getElementById("blurValue"),
  tint: document.getElementById("tint"),
  tintValue: document.getElementById("tintValue"),
  checkBtn: document.getElementById("check")
};

let settings = { ...DEFAULTS };
let activeTab = null;
let activeHostname = "";
let isInjectableTab = false;
let statusTimer = null;

function setStatus(message, isError = false, autoClearMs = 3500) {
  if (!ui.status) return;
  if (statusTimer) {
    clearTimeout(statusTimer);
    statusTimer = null;
  }

  if (!message) {
    ui.status.textContent = "";
    ui.status.hidden = true;
    ui.status.classList.remove("is-error");
    return;
  }

  ui.status.textContent = message;
  ui.status.hidden = false;
  ui.status.classList.toggle("is-error", isError);

  if (autoClearMs > 0) {
    statusTimer = setTimeout(() => {
      ui.status.hidden = true;
    }, autoClearMs);
  }
}

function isValidHttpUrl(raw) {
  if (!raw || typeof raw !== "string") return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function isRestrictedUrl(url) {
  if (!url) return true;
  if (!/^https?:\/\//i.test(url)) return true;
  // Chrome Web Store blocks content scripts even on https
  if (/^https:\/\/chromewebstore\.google\.com\b/i.test(url)) return true;
  if (/^https:\/\/chrome\.google\.com\/webstore\b/i.test(url)) return true;
  return false;
}

function updateSliderTrack(input) {
  if (!input) return;
  const min = Number(input.min) || 0;
  const max = Number(input.max) || 100;
  const value = Number(input.value) || 0;
  const percent = max > min ? ((value - min) / (max - min)) * 100 : 0;
  input.style.setProperty("--fill", `${percent}%`);
}

function updatePreview() {
  const custom = settings.customUrl.trim();
  const src = custom && isValidHttpUrl(custom) ? custom : DEFAULT_WALLPAPER;

  if (ui.preview.getAttribute("src") !== src) {
    ui.preview.src = src;
  }

  // Mirror blur and tint visually inside the popup preview
  const blurPreview = Math.round(Number(settings.blur) * 0.45);
  const brightness = Math.max(0.35, 1 - Number(settings.tint) / 140);
  ui.preview.style.filter = settings.wallpaper
    ? `blur(${blurPreview}px) brightness(${brightness.toFixed(2)})`
    : "grayscale(1) brightness(0.45)";

  ui.resetUrlBtn.hidden = !custom;
}

function updateDisabledStates() {
  const siteSkipped = ui.skip.checked;
  const wpDisabled = !settings.wallpaper || siteSkipped;

  ui.siteOptionsCard.classList.toggle("is-disabled", siteSkipped);
  ui.transparency.disabled = siteSkipped;
  ui.darkreader.disabled = siteSkipped;

  ui.wallpaperControls.classList.toggle("wallpaper-off", wpDisabled);
  ui.blur.disabled = wpDisabled;
  ui.tint.disabled = wpDisabled;
  ui.customUrl.disabled = siteSkipped;
}

function renderUI() {
  const skipped = activeHostname
    ? settings.skippedSites.includes(activeHostname)
    : false;

  ui.skip.checked = skipped;
  ui.skip.disabled = !activeHostname;
  ui.transparency.checked = Boolean(settings.transparency);
  ui.darkreader.checked = Boolean(settings.darkreader);
  ui.wallpaper.checked = Boolean(settings.wallpaper);

  ui.customUrl.value = settings.customUrl || "";

  ui.blur.value = String(settings.blur);
  ui.blurValue.textContent = `${settings.blur}px`;
  updateSliderTrack(ui.blur);

  ui.tint.value = String(settings.tint);
  ui.tintValue.textContent = `${settings.tint}%`;
  updateSliderTrack(ui.tint);

  updatePreview();
  updateDisabledStates();
}

function loadSettings() {
  return new Promise((resolve) => {
    if (hasChromeStorage) {
      chrome.storage.sync.get(DEFAULTS, (stored) => {
        if (chrome.runtime.lastError) {
          resolve({ ...DEFAULTS });
          return;
        }
        resolve({
          ...DEFAULTS,
          ...stored,
          skippedSites: Array.isArray(stored.skippedSites) ? stored.skippedSites : []
        });
      });
      return;
    }

    // Fallback when previewed outside Chrome extension context
    try {
      const raw = localStorage.getItem(STORAGE_FALLBACK_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      resolve({
        ...DEFAULTS,
        ...parsed,
        skippedSites: Array.isArray(parsed.skippedSites) ? parsed.skippedSites : []
      });
    } catch {
      resolve({ ...DEFAULTS });
    }
  });
}

function saveSettings() {
  if (hasChromeStorage) {
    chrome.storage.sync.set(settings);
    return;
  }
  try {
    localStorage.setItem(STORAGE_FALLBACK_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors in standalone preview
  }
}

async function queryActiveTab() {
  if (!hasChromeTabs) {
    ui.siteName.textContent = "Preview mode (load in Chrome)";
    return;
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) {
      ui.siteName.textContent = "No active tab";
      return;
    }

    activeTab = tab;
    const url = tab.url || "";
    if (!url || isRestrictedUrl(url)) {
      activeHostname = "";
      isInjectableTab = false;
      ui.siteName.textContent = url ? "Browser-protected page" : "Restricted page";
      return;
    }

    activeHostname = new URL(url).hostname.toLowerCase();
    isInjectableTab = true;
    ui.siteName.textContent = activeHostname;
  } catch {
    activeHostname = "";
    isInjectableTab = false;
    ui.siteName.textContent = "Unavailable on this tab";
  }
}

function pushSettingsToActiveTab() {
  if (!hasChromeTabs || !activeTab?.id || !isInjectableTab) return;

  chrome.tabs.sendMessage(
    activeTab.id,
    { type: "GLASSY_TABS_APPLY", settings },
    () => {
      // Suppress error if tab wasn't injected yet (e.g. open before install)
      void chrome.runtime.lastError;
    }
  );
}

function commitChange(patch, { push = true } = {}) {
  settings = { ...settings, ...patch };
  saveSettings();
  updateDisabledStates();
  updatePreview();
  if (push) pushSettingsToActiveTab();
}

function reloadPage() {
  if (!hasChromeTabs || !activeTab?.id) {
    setStatus("Reload works when loaded as a Chrome extension.", true);
    return;
  }
  chrome.tabs.reload(activeTab.id);
  setStatus("Reloading tab…");
}

function toggleCustomUrlInput(forceShow) {
  const show = typeof forceShow === "boolean" ? forceShow : ui.customUrl.hidden;
  ui.customUrl.hidden = !show;
  const hasCustom = Boolean(settings.customUrl && settings.customUrl.trim());
  ui.toggleUrlBtn.textContent = show
    ? "Hide custom URL"
    : hasCustom
      ? "Edit custom URL"
      : "Use custom image URL";
  if (show) ui.customUrl.focus();
}

function checkImageLoad(url) {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(false), 6000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(true);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
    img.src = url;
  });
}

async function ensureInjectedAndCheck() {
  ui.checkBtn.disabled = true;
  const originalLabel = ui.checkBtn.textContent;
  ui.checkBtn.textContent = "Checking…";

  try {
    // 1. Validate custom wallpaper URL if provided
    const custom = settings.customUrl.trim();
    if (custom) {
      if (!isValidHttpUrl(custom)) {
        ui.customUrl.classList.add("is-invalid");
        setStatus("Custom URL must start with https:// or http://.", true, 5000);
        return;
      }
      const loaded = await checkImageLoad(custom);
      if (!loaded) {
        ui.customUrl.classList.add("is-invalid");
        setStatus("Could not load that image URL. Using default preview.", true, 5000);
        return;
      }
      ui.customUrl.classList.remove("is-invalid");
    }

    // 2. Check active tab injection status
    if (!hasChromeTabs || !activeTab?.id) {
      setStatus("Wallpaper looks good! Load this folder in Chrome to test on tabs.");
      return;
    }

    if (!isInjectableTab) {
      setStatus("Chrome blocks extensions on this page.", true, 5000);
      return;
    }

    const response = await new Promise((resolve) => {
      chrome.tabs.sendMessage(activeTab.id, { type: "GLASSY_TABS_PING" }, (res) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(res);
      });
    });

    if (response?.ok) {
      pushSettingsToActiveTab();
      setStatus(
        response.skipped
          ? `Ready — currently skipped on ${activeHostname}.`
          : `Glassy Tabs is active on ${activeHostname}.`
      );
      return;
    }

    // Content script wasn't loaded yet (e.g., tab opened before installing extension)
    if (chrome.scripting) {
      await chrome.scripting.insertCSS({
        target: { tabId: activeTab.id },
        files: ["glass.css"]
      });
      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        files: ["content.js"]
      });
      setTimeout(pushSettingsToActiveTab, 80);
      setStatus(`Applied Glassy Tabs to ${activeHostname}.`);
    } else {
      setStatus("Please reload the page to apply Glassy Tabs.", true, 5000);
    }
  } catch {
    setStatus("Could not access this tab. Try reloading the page.", true, 5000);
  } finally {
    ui.checkBtn.disabled = false;
    ui.checkBtn.textContent = originalLabel;
  }
}

function bindEvents() {
  ui.reloadBtn.addEventListener("click", reloadPage);

  ui.skip.addEventListener("change", () => {
    if (!activeHostname) return;
    const set = new Set(settings.skippedSites);
    if (ui.skip.checked) {
      set.add(activeHostname);
      setStatus(`Skipping Glassy Tabs on ${activeHostname}.`);
    } else {
      set.delete(activeHostname);
      setStatus(`Enabled Glassy Tabs on ${activeHostname}.`);
    }
    commitChange({ skippedSites: Array.from(set) });
  });

  ui.transparency.addEventListener("change", () => {
    commitChange({ transparency: ui.transparency.checked });
  });

  ui.darkreader.addEventListener("change", () => {
    commitChange({ darkreader: ui.darkreader.checked });
  });

  ui.wallpaper.addEventListener("change", () => {
    commitChange({ wallpaper: ui.wallpaper.checked });
  });

  ui.toggleUrlBtn.addEventListener("click", () => toggleCustomUrlInput());
  ui.previewWrap.addEventListener("click", () => toggleCustomUrlInput());

  ui.resetUrlBtn.addEventListener("click", () => {
    ui.customUrl.value = "";
    ui.customUrl.classList.remove("is-invalid");
    if (ui.customUrl.hidden) {
      ui.toggleUrlBtn.textContent = "Use custom image URL";
    }
    commitChange({ customUrl: "" });
    setStatus("Reset to default wallpaper.");
  });

  ui.customUrl.addEventListener("input", () => {
    const val = ui.customUrl.value.trim();
    if (!val) {
      ui.customUrl.classList.remove("is-invalid");
      commitChange({ customUrl: "" });
      return;
    }

    if (isValidHttpUrl(val)) {
      ui.customUrl.classList.remove("is-invalid");
      commitChange({ customUrl: val });
    } else {
      ui.customUrl.classList.add("is-invalid");
    }
  });

  ui.preview.addEventListener("error", () => {
    if (ui.preview.getAttribute("src") !== DEFAULT_WALLPAPER) {
      ui.preview.src = DEFAULT_WALLPAPER;
      setStatus("Image failed to load — showing default wallpaper.", true, 4000);
    }
  });

  ui.blur.addEventListener("input", () => {
    const value = Number(ui.blur.value);
    ui.blurValue.textContent = `${value}px`;
    updateSliderTrack(ui.blur);
    commitChange({ blur: value });
  });

  ui.tint.addEventListener("input", () => {
    const value = Number(ui.tint.value);
    ui.tintValue.textContent = `${value}%`;
    updateSliderTrack(ui.tint);
    commitChange({ tint: value });
  });

  ui.checkBtn.addEventListener("click", ensureInjectedAndCheck);
}

async function init() {
  const [loadedSettings] = await Promise.all([loadSettings(), queryActiveTab()]);
  settings = loadedSettings;
  renderUI();
  bindEvents();

  if (settings.customUrl) {
    ui.toggleUrlBtn.textContent = "Edit custom URL";
  }
}

init();
