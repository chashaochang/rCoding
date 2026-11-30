import { GatewayManagerController } from "./gateway-manager-controller.js";
import {
  activeGateway,
  MAX_MENU_GATEWAYS,
  recentGateways,
  setGatewayConsoleVersion,
} from "./gateway-profiles.js";
import {
  gatewayConsoleUrl,
  gatewayStoragePartition,
  isUrlWithinGatewayScope,
} from "./gateway-url.js";
import { IPC_CHANNELS, IPC_EVENTS } from "./ipc-channels.js";
import { normalizeWindowState } from "./window-state.js";

const WINDOW_SAVE_DELAY_MS = 250;
const APP_CONTROLLER_IPC_CHANNELS = [
  IPC_CHANNELS.GET_GATEWAY_STATE,
  IPC_CHANNELS.SAVE_GATEWAY,
  IPC_CHANNELS.ACTIVATE_GATEWAY,
  IPC_CHANNELS.REMOVE_GATEWAY,
  IPC_CHANNELS.CLOSE_SPACE_MODAL,
];

function errorMessage(error, fallback) {
  return String(error?.message || fallback);
}

function actionError(code, message) {
  return { ok: false, error: { code, message } };
}

export class AppController {
  constructor(options) {
    Object.assign(this, options);
    this.consoleWindow = null;
    this.spaceModalView = null;
    this.spaceModalDismissible = false;
    this.mode = "idle";
    this.activeOrigin = "";
    this.saveTimer = null;
    this.saveChain = Promise.resolve();
    this.ipcRegistered = false;
    this.securedConsolePartitions = new Set();
    this.recoveringConsole = false;
    this.recoveringSpaceModal = false;
    this.profileActionPending = false;
    this.pendingWindowSave = false;
    this.navigationSequence = 0;
    this.uninstallConsoleContextMenu = null;

    this.gatewayManager = new GatewayManagerController({
      appVersion: this.appVersion,
      configStore: this.configStore,
      probe: this.probe,
      onActivated: (profile, previous, probeResult) => (
        this.handleGatewayActivated(profile, previous, probeResult)
      ),
      onRemoved: (profile, nextActive) => this.handleGatewayRemoved(profile, nextActive),
    });
  }

  get currentWindow() {
    return this.consoleWindow;
  }

  async start() {
    this.registerIpcHandlers();
    this.installDynamicSessionSecurity();
    const config = await this.configStore.load();
    await this.ensureMainWindow(config.window);
    const gateway = activeGateway(config);
    if (!gateway) {
      await this.showSpaceModal({ beginNew: true, dismissible: false });
      return;
    }

    this.activeOrigin = gateway.origin;
    try {
      const probeResult = await this.probe(gateway.origin);
      await this.showConsole(gateway.origin, {
        gatewayId: gateway.id,
        storedConsoleVersion: gateway.consoleVersion,
        detectedConsoleVersion: probeResult.gatewayVersion,
      });
    } catch (error) {
      await this.showSpaceModal({
        initialError: errorMessage(error, "无法连接 Gateway。"),
        dismissible: false,
      });
    }
  }

  installDynamicSessionSecurity(explicitPartition) {
    const partition = explicitPartition || (this.activeOrigin
      ? gatewayStoragePartition(this.activeOrigin)
      : "persist:rcodex-console");
    if (this.securedConsolePartitions.has(partition)) return;
    this.activeConsolePartition = partition;
    this.installConsoleSessionSecurity(this.getConsoleSession(partition), {
      getGatewayOrigin: () => this.activeOrigin,
    });
    this.securedConsolePartitions.add(partition);
  }

  registerIpcHandlers() {
    if (this.ipcRegistered) return;
    this.ipcRegistered = true;
    this.ipcMain.handle(IPC_CHANNELS.GET_GATEWAY_STATE, async () => ({
      ...await this.gatewayManager.getState(),
      dismissible: this.canCloseSpaceModal(),
    }));
    this.ipcMain.handle(IPC_CHANNELS.SAVE_GATEWAY, (_event, value) => (
      this.runGatewayAction(() => this.gatewayManager.saveGateway(value))
    ));
    this.ipcMain.handle(IPC_CHANNELS.ACTIVATE_GATEWAY, (_event, id) => (
      this.runGatewayAction(() => this.gatewayManager.activateGateway(id))
    ));
    this.ipcMain.handle(IPC_CHANNELS.REMOVE_GATEWAY, (_event, id) => (
      this.runGatewayAction(() => this.gatewayManager.removeGateway(id))
    ));
    this.ipcMain.handle(IPC_CHANNELS.CLOSE_SPACE_MODAL, (event) => (
      this.closeSpaceModal(event.sender)
    ));
  }

  async runGatewayAction(action) {
    if (this.profileActionPending) return action();
    await this.flushWindowState();
    this.profileActionPending = true;
    try {
      const result = await action();
      if (result?.ok) {
        await this.onGatewayStateChanged?.();
        return { ...result, dismissible: this.canCloseSpaceModal() };
      }
      return result;
    } finally {
      this.profileActionPending = false;
      if (this.pendingWindowSave) {
        this.pendingWindowSave = false;
        this.scheduleWindowStateSave(this.consoleWindow);
      }
    }
  }

  async ensureMainWindow(rawWindowState) {
    if (this.consoleWindow && !this.consoleWindow.isDestroyed?.()) return this.consoleWindow;
    const config = rawWindowState
      ? { window: rawWindowState }
      : await this.configStore.load();
    const windowState = normalizeWindowState(config.window, this.displays());
    let window;
    window = this.createConsoleWindow({
      windowState,
      onClosed: () => this.clearMainWindow(window),
      onShellRendererGone: (details) => this.handleShellRendererGone(window, details),
    });
    this.consoleWindow = window;
    this.installWindowStateTracking(window);
    this.updateMode();
    await (window.shellLoadPromise || window.loadPromise);
    return window;
  }

  async showSpaceModal(options = {}) {
    const window = await this.ensureMainWindow();
    const dismissible = options.dismissible ?? this.canCloseSpaceModal();
    if (options.initialError) this.gatewayManager.initialError = options.initialError;
    this.spaceModalDismissible = Boolean(dismissible && this.consoleContents());

    let view = this.spaceModalView;
    if (!view || view.webContents?.isDestroyed?.()) {
      view = this.createSpaceModalView({
        parentWindow: window,
        onRendererGone: (details) => this.handleSpaceModalRendererGone(view, details),
      });
      this.spaceModalView = view;
      window.spaceModalView = view;
    } else if (options.initialError || options.dismissible !== undefined) {
      view.webContents.reload?.();
    }
    this.updateMode();
    this.focusWindow(window);
    await view.loadPromise;
    if (options.beginNew && !view.webContents?.isDestroyed?.()) {
      view.webContents.send(IPC_EVENTS.BEGIN_NEW_GATEWAY);
    }
    return view;
  }

  canCloseSpaceModal() {
    const contents = this.consoleContents();
    return Boolean(contents && !contents.isDestroyed?.());
  }

  closeSpaceModal(sender) {
    const contents = this.spaceModalView?.webContents;
    if (!contents || sender !== contents) {
      return actionError("invalid_sender", "无法关闭空间管理。");
    }
    if (!this.canCloseSpaceModal()) {
      return actionError("space_required", "请先添加可用空间。");
    }
    this.destroySpaceModal();
    return { ok: true };
  }

  destroySpaceModal() {
    const view = this.spaceModalView;
    this.spaceModalView = null;
    this.spaceModalDismissible = false;
    if (view) this.destroySpaceModalView(this.consoleWindow, view);
    this.updateMode();
  }

  refreshSpaceModal() {
    const contents = this.spaceModalView?.webContents;
    if (contents && !contents.isDestroyed?.()) contents.reload?.();
  }

  async showConsole(origin, options = {}) {
    const window = await this.ensureMainWindow(options.windowState);
    const cacheInvalidated = await this.prepareConsoleCache(origin, options);
    if (this.consoleContents(window)) {
      const nextPartition = gatewayStoragePartition(origin);
      if (nextPartition !== this.activeConsolePartition) {
        // 分区不同（如直连↔Relay 或不同 Relay Gateway），必须销毁旧 View 重建。
        this.detachCurrentConsoleView(window);
      } else {
        await this.navigateConsole(origin, {
          ...options,
          forceReload: cacheInvalidated,
        });
        if (options.closeModal !== false) this.destroySpaceModal();
        return window;
      }
    }

    const previousOrigin = this.activeOrigin;
    this.activeOrigin = origin;
    const partition = gatewayStoragePartition(origin);
    this.activeConsolePartition = partition;
    // 每个 Relay Gateway 使用独立持久化分区。首次挂载前必须通过统一
    // Session 入口安装权限和下载处理器，不能只保护默认直连分区。
    this.installDynamicSessionSecurity(partition);
    let view;
    view = this.attachConsoleView(window, {
      gatewayOrigin: origin,
      partition,
      onLoadFailure: (details) => this.handleConsoleLoadFailure(window, view, details),
      onRendererGone: (details) => this.handleConsoleRendererGone(window, view, details),
    });
    this.installConsoleIntegrations(window);
    this.updateMode();
    try {
      await (view.loadPromise || window.consoleLoadPromise || window.loadPromise);
      await this.completeConsoleLoad(options);
      if (options.closeModal !== false) this.destroySpaceModal();
      this.focusWindow(window);
      return window;
    } catch (error) {
      this.detachCurrentConsoleView(window);
      this.activeOrigin = previousOrigin;
      await this.showSpaceModal({
        initialError: errorMessage(error, "无法加载 Gateway Console，请检查地址和网络。"),
        dismissible: false,
      });
      throw error;
    }
  }

  async prepareConsoleCache(origin, options = {}) {
    const detectedVersion = String(options.detectedConsoleVersion || "");
    if (!detectedVersion || detectedVersion === String(options.storedConsoleVersion || "")) {
      return false;
    }
    const partition = gatewayStoragePartition(origin);
    const consoleSession = this.getConsoleSession(partition);
    // 只清 HTTP Cache，保留 Cookie、LocalStorage 和登录态。
    await consoleSession.clearCache();
    return true;
  }

  async completeConsoleLoad(options = {}) {
    if (!options.detectedConsoleVersion) return;
    const contents = this.consoleContents();
    await this.waitForConsoleReady(contents);
    await this.rememberConsoleVersion(
      options.gatewayId,
      options.detectedConsoleVersion,
    );
  }

  async rememberConsoleVersion(gatewayId, detectedVersion) {
    if (!gatewayId || !detectedVersion) return;
    try {
      const config = await this.configStore.load();
      const gateway = config.gateways.find((item) => item.id === gatewayId);
      if (!gateway || gateway.consoleVersion === detectedVersion) return;
      await this.configStore.save(setGatewayConsoleVersion(
        config,
        gatewayId,
        detectedVersion,
      ));
    } catch (error) {
      // 版本记录失败不应让已经可用的 Console 退出；下次启动会再次刷新缓存。
      console.warn("[desktop] Console 缓存版本保存失败:", error);
    }
  }

  installConsoleIntegrations(window) {
    const contents = this.consoleContents(window);
    this.installWebContentsSecurity(contents, {
      getGatewayOrigin: () => this.activeOrigin,
      openExternal: this.openExternal,
    });
    this.uninstallConsoleContextMenu?.();
    this.uninstallConsoleContextMenu = this.installContextMenu?.(contents) || null;
  }

  detachCurrentConsoleView(window = this.consoleWindow) {
    this.uninstallConsoleContextMenu?.();
    this.uninstallConsoleContextMenu = null;
    if (window) this.detachConsoleView(window);
    this.updateMode();
  }

  async navigateConsole(origin, options = {}) {
    const window = this.consoleWindow;
    if (!window || window.isDestroyed?.() || !this.consoleContents(window)) {
      return this.showConsole(origin);
    }
    const contents = this.consoleContents(window);
    if (
      !options.forceReload
      && origin === this.activeOrigin
      && contents.getURL?.().startsWith(origin)
    ) {
      this.focusWindow(window);
      return window;
    }

    const previousOrigin = this.activeOrigin;
    const sequence = ++this.navigationSequence;
    this.activeOrigin = origin;
    const loadPromise = this.loadConsoleURL(window, gatewayConsoleUrl(origin));
    window.consoleLoadPromise = loadPromise;
    window.loadPromise = loadPromise;
    try {
      await loadPromise;
      await this.completeConsoleLoad(options);
      if (sequence === this.navigationSequence) {
        this.focusWindow(window);
        this.updateMode();
      }
      return window;
    } catch (error) {
      if (sequence !== this.navigationSequence) throw error;
      this.activeOrigin = previousOrigin;
      let recovered = false;
      if (previousOrigin) {
        try {
          const recovery = this.loadConsoleURL(window, gatewayConsoleUrl(previousOrigin));
          window.consoleLoadPromise = recovery;
          window.loadPromise = recovery;
          await recovery;
          recovered = true;
        } catch {
          this.detachCurrentConsoleView(window);
        }
      }
      await this.showSpaceModal({
        initialError: "无法加载 Gateway Console，请检查地址和网络。",
        dismissible: recovered,
      });
      throw error;
    }
  }

  async handleGatewayActivated(profile, previous, probeResult = {}) {
    const previousOrigin = previous?.origin || this.activeOrigin;
    try {
      await this.showConsole(profile.origin, {
        gatewayId: profile.id,
        storedConsoleVersion: profile.consoleVersion,
        detectedConsoleVersion: probeResult.gatewayVersion,
      });
    } catch (error) {
      this.activeOrigin = previousOrigin;
      throw error;
    }
  }

  async handleGatewayRemoved(profile, nextActive) {
    const removedPartition = gatewayStoragePartition(profile.origin);
    await this.clearConsoleOriginStorage(this.getConsoleSession(removedPartition), profile.origin);
    if (profile.origin !== this.activeOrigin) {
      this.refreshSpaceModal();
      return;
    }
    if (!nextActive) {
      this.activeOrigin = "";
      this.detachCurrentConsoleView();
      await this.showSpaceModal({ beginNew: true, dismissible: false });
      return;
    }

    try {
      const probeResult = await this.probe(nextActive.origin);
      await this.showConsole(nextActive.origin, {
        gatewayId: nextActive.id,
        storedConsoleVersion: nextActive.consoleVersion,
        detectedConsoleVersion: probeResult.gatewayVersion,
      });
    } catch (error) {
      this.activeOrigin = nextActive.origin;
      this.detachCurrentConsoleView();
      await this.showSpaceModal({
        initialError: errorMessage(error, "无法连接下一个 Gateway。"),
        dismissible: false,
      });
    }
  }

  openConnectionSettings() {
    return this.showSpaceModal();
  }

  openNewGateway() {
    return this.showSpaceModal({ beginNew: true });
  }

  async getGatewayMenuState() {
    const config = await this.configStore.load();
    const active = activeGateway(config);
    const recent = recentGateways(config, MAX_MENU_GATEWAYS);
    const gateways = active
      ? [active, ...recent.filter((item) => item.id !== active.id)].slice(0, MAX_MENU_GATEWAYS)
      : recent;
    return {
      gateways: gateways.map((item) => ({ ...item })),
      activeGatewayId: config.activeGatewayId,
    };
  }

  async activateGateway(id) {
    const result = await this.runGatewayAction(() => this.gatewayManager.activateGateway(id));
    if (result?.ok) this.refreshSpaceModal();
    return result;
  }

  installWindowStateTracking(window) {
    const schedule = () => this.scheduleWindowStateSave(window);
    for (const eventName of ["move", "resize", "maximize", "unmaximize"]) {
      window.on(eventName, schedule);
    }
  }

  scheduleWindowStateSave(window) {
    if (!window || window !== this.consoleWindow) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.persistWindowState(window);
    }, WINDOW_SAVE_DELAY_MS);
  }

  persistWindowState(window = this.consoleWindow) {
    if (!window || window.isDestroyed?.()) return this.saveChain;
    if (this.profileActionPending) {
      this.pendingWindowSave = true;
      return this.saveChain;
    }
    const bounds = window.isMaximized?.() ? window.getNormalBounds() : window.getBounds();
    const windowState = { bounds, maximized: Boolean(window.isMaximized?.()) };
    this.saveChain = this.saveChain
      .catch(() => {})
      .then(async () => {
        const config = await this.configStore.load();
        await this.configStore.save({ ...config, window: windowState });
      });
    return this.saveChain;
  }

  async flushWindowState() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (this.consoleWindow && !this.consoleWindow.isDestroyed?.()) {
      await this.persistWindowState(this.consoleWindow);
    }
    await this.saveChain;
  }

  async destroyMainWindow() {
    const window = this.consoleWindow;
    if (!window) return;
    await this.flushWindowState();
    this.destroySpaceModal();
    this.detachCurrentConsoleView(window);
    this.consoleWindow = null;
    if (!window.isDestroyed?.()) window.destroy();
    this.updateMode();
  }

  clearMainWindow(window) {
    if (this.consoleWindow !== window) return;
    this.uninstallConsoleContextMenu?.();
    this.uninstallConsoleContextMenu = null;
    this.consoleWindow = null;
    this.spaceModalView = null;
    this.updateMode();
  }

  updateMode() {
    this.mode = this.spaceModalView
      ? "space-modal"
      : this.consoleContents()
        ? "console"
        : "idle";
  }

  async handleConsoleLoadFailure(window, view, details = {}) {
    if (window !== this.consoleWindow || view !== window.consoleView || details.errorCode === -3) return;
    if (details.validatedUrl) {
      if (!isUrlWithinGatewayScope(details.validatedUrl, this.activeOrigin)) return;
    }
    await this.showSpaceModal({
      initialError: "无法加载 Gateway Console，请检查地址和网络。",
      dismissible: this.canCloseSpaceModal(),
    });
  }

  async handleConsoleRendererGone(window, view, details = {}) {
    if (details.reason === "clean-exit") return;
    if (window !== this.consoleWindow || view !== window.consoleView || this.recoveringConsole) return;
    this.recoveringConsole = true;
    const keepModal = Boolean(this.spaceModalView);
    try {
      this.detachCurrentConsoleView(window);
      if (this.activeOrigin) {
        await this.showConsole(this.activeOrigin, { closeModal: !keepModal });
      } else {
        await this.showSpaceModal({ beginNew: true, dismissible: false });
      }
    } finally {
      this.recoveringConsole = false;
    }
  }

  async handleSpaceModalRendererGone(view, details = {}) {
    if (details.reason === "clean-exit") return;
    if (view !== this.spaceModalView || this.recoveringSpaceModal) return;
    this.recoveringSpaceModal = true;
    const canDismiss = this.canCloseSpaceModal();
    try {
      this.destroySpaceModal();
      if (!canDismiss) {
        await this.showSpaceModal({
          initialError: "空间管理异常退出，已自动恢复。",
          beginNew: true,
          dismissible: false,
        });
      }
    } finally {
      this.recoveringSpaceModal = false;
    }
  }

  async handleShellRendererGone(window, details = {}) {
    if (details.reason === "clean-exit" || window !== this.consoleWindow) return;
    const config = await this.configStore.load();
    const gateway = activeGateway(config);
    await this.destroyMainWindow();
    await this.ensureMainWindow(config.window);
    if (gateway) {
      this.activeOrigin = gateway.origin;
      await this.showConsole(gateway.origin);
    } else {
      await this.showSpaceModal({ beginNew: true, dismissible: false });
    }
  }

  focusWindow(window) {
    if (!window || window.isDestroyed?.()) return;
    if (window.isMinimized?.()) window.restore();
    window.focus();
  }

  focusCurrentWindow() {
    this.focusWindow(this.consoleWindow);
  }

  consoleContents(window = this.consoleWindow) {
    return window?.consoleWebContents || null;
  }

  loadConsoleURL(window, url) {
    if (typeof window?.loadConsoleURL === "function") return window.loadConsoleURL(url);
    return this.consoleContents(window)?.loadURL(url);
  }

  commandWebContents() {
    return this.consoleContents() || this.spaceModalView?.webContents || null;
  }

  reload() {
    this.commandWebContents()?.reload();
  }

  forceReload() {
    this.commandWebContents()?.reloadIgnoringCache();
  }

  resetZoom() {
    this.commandWebContents()?.setZoomLevel(0);
  }

  changeZoom(delta) {
    const contents = this.commandWebContents();
    if (!contents) return;
    const next = Math.max(-3, Math.min(3, contents.getZoomLevel() + delta));
    contents.setZoomLevel(next);
  }

  zoomIn() {
    this.changeZoom(0.5);
  }

  zoomOut() {
    this.changeZoom(-0.5);
  }

  async shutdown() {
    await this.destroyMainWindow();
    if (this.ipcRegistered) {
      for (const channel of APP_CONTROLLER_IPC_CHANNELS) this.ipcMain.removeHandler(channel);
      this.ipcRegistered = false;
    }
    this.mode = "stopped";
  }
}
