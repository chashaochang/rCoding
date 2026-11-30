const SHORTCUT_ACTIONS = Object.freeze({
  NEW: "new",
  MANAGE: "manage",
  RELOAD: "reload",
  FORCE_RELOAD: "forceReload",
  RESET_ZOOM: "resetZoom",
  ZOOM_IN: "zoomIn",
  ZOOM_OUT: "zoomOut",
});

export function resolveDesktopShortcut(input = {}) {
  if (input.type !== "keyDown" || input.alt || (!input.control && !input.meta)) {
    return null;
  }
  const key = String(input.key || "").toLowerCase();
  if (input.shift && key === "g") return SHORTCUT_ACTIONS.NEW;
  if (!input.shift && key === ",") return SHORTCUT_ACTIONS.MANAGE;
  if (key === "r") {
    return input.shift ? SHORTCUT_ACTIONS.FORCE_RELOAD : SHORTCUT_ACTIONS.RELOAD;
  }
  if (!input.shift && key === "0") return SHORTCUT_ACTIONS.RESET_ZOOM;
  if (key === "+" || (!input.shift && key === "=")) return SHORTCUT_ACTIONS.ZOOM_IN;
  if (!input.shift && key === "-") return SHORTCUT_ACTIONS.ZOOM_OUT;
  return null;
}

export function installDesktopShortcuts(webContentsList, actions) {
  const contentsList = [...new Set(webContentsList.filter(Boolean))];
  const listener = (event, input) => {
    const action = resolveDesktopShortcut(input);
    if (!action || typeof actions[action] !== "function") return;
    event.preventDefault();
    try {
      void Promise.resolve(actions[action]()).catch(() => {});
    } catch {
      // 快捷键命令失败不应影响后续窗口输入事件。
    }
  };
  for (const contents of contentsList) {
    contents.on("before-input-event", listener);
  }
  return () => {
    for (const contents of contentsList) {
      if (!contents.isDestroyed?.()) {
        contents.removeListener("before-input-event", listener);
      }
    }
  };
}
