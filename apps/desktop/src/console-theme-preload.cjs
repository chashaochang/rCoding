const { ipcRenderer } = require("electron");

const CHANNEL = "desktop:console-theme-changed";
const THEME_MODES = new Set(["system", "light", "dark"]);
const RESOLVED_THEME_MODES = new Set(["light", "dark"]);

if (process.isMainFrame) {
  let observer = null;
  let lastSignature = "";

  const reportTheme = () => {
    const root = document.documentElement;
    if (!root) return;
    const mode = String(root.dataset.themeMode || "");
    const resolvedMode = String(root.dataset.resolvedTheme || "");
    if (!THEME_MODES.has(mode) || !RESOLVED_THEME_MODES.has(resolvedMode)) return;
    if (mode !== "system" && mode !== resolvedMode) return;
    const signature = `${mode}:${resolvedMode}`;
    if (signature === lastSignature) return;
    lastSignature = signature;
    ipcRenderer.send(CHANNEL, { mode, resolvedMode });
  };

  const installObserver = () => {
    const root = document.documentElement;
    if (!root || observer) return;
    reportTheme();
    observer = new MutationObserver(reportTheme);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["data-theme-mode", "data-resolved-theme"],
    });
  };

  if (document.readyState === "loading") {
    globalThis.addEventListener("DOMContentLoaded", installObserver, { once: true });
  } else {
    installObserver();
  }

  globalThis.addEventListener("pagehide", () => {
    observer?.disconnect();
    observer = null;
  }, { once: true });
}
