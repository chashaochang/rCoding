import { IPC_CHANNELS } from "./ipc-channels.js";

const THEME_MODES = new Set(["system", "light", "dark"]);
const RESOLVED_THEME_MODES = new Set(["light", "dark"]);

export function normalizeConsoleThemeState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const mode = String(value.mode || "");
  const resolvedMode = String(value.resolvedMode || "");
  if (!THEME_MODES.has(mode) || !RESOLVED_THEME_MODES.has(resolvedMode)) return null;
  if (mode !== "system" && mode !== resolvedMode) return null;
  return { mode, resolvedMode };
}

export class ConsoleThemeController {
  constructor(options) {
    this.ipcMain = options.ipcMain;
    this.nativeTheme = options.nativeTheme;
    this.getConsoleContents = options.getConsoleContents;
    this.started = false;
    this.handleThemeChanged = this.handleThemeChanged.bind(this);
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.ipcMain.on(IPC_CHANNELS.CONSOLE_THEME_CHANGED, this.handleThemeChanged);
  }

  handleThemeChanged(event, value) {
    const contents = this.getConsoleContents?.();
    if (!contents || event?.sender !== contents) return;
    // 主题 preload 只应在当前 Console 主 frame 生效，拒绝子 frame 或旧页面事件。
    if (contents.mainFrame && event?.senderFrame !== contents.mainFrame) return;
    const theme = normalizeConsoleThemeState(value);
    if (!theme || this.nativeTheme.themeSource === theme.mode) return;
    this.nativeTheme.themeSource = theme.mode;
  }

  shutdown() {
    if (!this.started) return;
    this.started = false;
    this.ipcMain.removeListener(
      IPC_CHANNELS.CONSOLE_THEME_CHANGED,
      this.handleThemeChanged,
    );
  }
}
