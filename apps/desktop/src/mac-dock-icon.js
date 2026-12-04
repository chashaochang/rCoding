import path from "node:path";

export function applyMacDockIcon(app, options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== "darwin" || typeof app.dock?.setIcon !== "function") {
    return false;
  }

  const iconPath = path.join(
    app.getAppPath(),
    "assets",
    "rcoding-macos.png",
  );
  try {
    // macOS 可能继续使用同一 Bundle ID 的旧 Dock 缓存，启动后显式刷新当前资源。
    app.dock.setIcon(iconPath);
    return true;
  } catch (error) {
    options.logger?.warn?.("[desktop-dock] 刷新 Dock 图标失败", error);
    return false;
  }
}
