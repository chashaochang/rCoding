const DEFAULT_DOWNLOAD_URL =
  "https://dl.rcodex.org/rcodex/desktop/rCodex-windows-x64-setup.exe";
const DEFAULT_STARTUP_DELAY_MS = 6000;
const DEFAULT_PROGRESS_INTERVAL_MS = 500;

const UPDATE_EVENTS = [
  "update-available",
  "update-not-available",
  "download-progress",
  "update-downloaded",
  "error",
];

function cleanVersion(value) {
  return String(value || "").trim().slice(0, 64);
}

function percentValue(value) {
  const percent = Number(value);
  if (!Number.isFinite(percent)) return null;
  return Math.max(0, Math.min(100, Math.round(percent)));
}

export class DesktopUpdateController {
  constructor(options) {
    Object.assign(this, options);
    this.enabled = options.enabled !== false;
    this.downloadUrl = options.downloadUrl || DEFAULT_DOWNLOAD_URL;
    this.startupDelayMs = options.startupDelayMs ?? DEFAULT_STARTUP_DELAY_MS;
    this.progressIntervalMs = options.progressIntervalMs
      ?? DEFAULT_PROGRESS_INTERVAL_MS;
    this.setTimer = options.setTimer || setTimeout;
    this.clearTimer = options.clearTimer || clearTimeout;
    this.logger = options.logger || console;
    this.getParentWindow = options.getParentWindow || (() => undefined);
    this.openExternal = options.openExternal || (async () => undefined);
    this.prepareForInstall = options.prepareForInstall || (async () => undefined);
    this.state = {
      status: "idle",
      availableVersion: null,
      percent: null,
    };
    this.started = false;
    this.automaticCheckScheduled = false;
    this.checkPromise = null;
    this.promptPromise = null;
    this.startupTimer = null;
    this.manualRequest = false;
    this.deferredInstall = false;
    this.downloadedInfo = null;
    this.lastProgressAt = 0;
    this.listeners = new Map([
      ["update-available", (info) => { void this.onUpdateAvailable(info); }],
      ["update-not-available", (info) => { void this.onUpdateNotAvailable(info); }],
      ["download-progress", (progress) => this.onDownloadProgress(progress)],
      ["update-downloaded", (info) => { void this.onUpdateDownloaded(info); }],
      ["error", (error) => { void this.onError(error); }],
    ]);
  }

  start() {
    if (this.started || !this.enabled) return;
    this.started = true;
    this.autoUpdater.autoDownload = true;
    this.autoUpdater.autoInstallOnAppQuit = false;
    this.autoUpdater.allowPrerelease = false;
    this.autoUpdater.allowDowngrade = false;
    for (const [eventName, listener] of this.listeners) {
      this.autoUpdater.on(eventName, listener);
    }
  }

  getState() {
    return { ...this.state };
  }

  startAutomaticCheck() {
    if (!this.enabled || this.automaticCheckScheduled) return;
    this.automaticCheckScheduled = true;
    this.startupTimer = this.setTimer(() => {
      this.startupTimer = null;
      void this.checkForUpdates();
    }, this.startupDelayMs);
    this.startupTimer?.unref?.();
  }

  async checkForUpdates(options = {}) {
    const manual = options.manual === true;
    if (!this.enabled) return { ok: false, reason: "disabled" };
    this.start();

    if (this.state.status === "downloaded") {
      if (manual) await this.promptToInstall();
      return { ok: true, state: this.getState() };
    }
    if (this.checkPromise || ["checking", "downloading"].includes(this.state.status)) {
      return this.checkPromise || { ok: true, state: this.getState() };
    }

    this.manualRequest = manual;
    this.state = {
      ...this.state,
      status: "checking",
      percent: null,
    };
    const pending = Promise.resolve(this.autoUpdater.checkForUpdates())
      .catch(async (error) => {
        if (this.state.status !== "error") await this.onError(error);
        return null;
      })
      .finally(() => {
        if (this.checkPromise === pending) this.checkPromise = null;
      });
    this.checkPromise = pending;
    await pending;
    return { ok: this.state.status !== "error", state: this.getState() };
  }

  async onUpdateAvailable(info) {
    const version = cleanVersion(info?.version);
    this.state = {
      status: "downloading",
      availableVersion: version || null,
      percent: 0,
    };
    if (!this.manualRequest) return;
    await this.showMessage({
      type: "info",
      message: version
        ? `发现新版本 ${version}，正在后台下载。`
        : "发现新版本，正在后台下载。",
      detail: "下载完成后会提示重启安装。",
      buttons: ["确定"],
    });
  }

  async onUpdateNotAvailable() {
    const manual = this.manualRequest;
    this.manualRequest = false;
    this.state = {
      status: "idle",
      availableVersion: null,
      percent: null,
    };
    if (!manual) return;
    await this.showMessage({
      type: "info",
      message: "当前已是最新版本。",
      buttons: ["确定"],
    });
  }

  onDownloadProgress(progress) {
    const now = Date.now();
    if (this.lastProgressAt && now - this.lastProgressAt < this.progressIntervalMs) return;
    this.lastProgressAt = now;
    this.state = {
      ...this.state,
      status: "downloading",
      percent: percentValue(progress?.percent),
    };
  }

  async onUpdateDownloaded(info) {
    this.downloadedInfo = info || {};
    this.manualRequest = false;
    if (this.state.status === "downloaded" && this.deferredInstall) return;
    this.deferredInstall = false;
    this.state = {
      status: "downloaded",
      availableVersion: cleanVersion(info?.version) || this.state.availableVersion,
      percent: 100,
    };
    await this.promptToInstall();
  }

  async promptToInstall() {
    if (!this.downloadedInfo || this.promptPromise) return this.promptPromise;
    const version = cleanVersion(this.downloadedInfo.version);
    const pending = this.showMessage({
      type: "info",
      message: version ? `rCodex ${version} 已准备好。` : "rCodex 新版本已准备好。",
      detail: "可以立即重启安装，也可以稍后从菜单再次检查更新。",
      buttons: ["立即重启安装", "稍后"],
      defaultId: 0,
      cancelId: 1,
    }).then(async ({ response }) => {
      if (response !== 0) {
        this.deferredInstall = true;
        return { installed: false };
      }
      await this.prepareForInstall();
      this.autoUpdater.quitAndInstall(false, true);
      return { installed: true };
    }).catch((error) => this.onError(error, { forceManual: true }))
      .finally(() => {
        if (this.promptPromise === pending) this.promptPromise = null;
      });
    this.promptPromise = pending;
    return pending;
  }

  async onError(error, options = {}) {
    const manual = options.forceManual === true || this.manualRequest;
    this.manualRequest = false;
    this.state = {
      ...this.state,
      status: "error",
      percent: null,
    };
    this.logger.warn?.("[desktop-update] 更新失败", error);
    if (!manual) return { ok: false };
    const result = await this.showMessage({
      type: "warning",
      message: "检查更新失败。",
      detail: "当前版本可以继续使用，也可以前往下载页手动安装。",
      buttons: ["前往下载页", "关闭"],
      defaultId: 1,
      cancelId: 1,
    });
    if (result.response === 0) await this.openExternal(this.downloadUrl);
    return { ok: false };
  }

  showMessage(options) {
    const parent = this.getParentWindow();
    const messageOptions = {
      title: "rCodex",
      noLink: true,
      ...options,
    };
    return parent
      ? this.dialog.showMessageBox(parent, messageOptions)
      : this.dialog.showMessageBox(messageOptions);
  }

  shutdown() {
    if (this.startupTimer) {
      this.clearTimer(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.started) {
      for (const eventName of UPDATE_EVENTS) {
        this.autoUpdater.removeListener(eventName, this.listeners.get(eventName));
      }
    }
    this.started = false;
  }
}
