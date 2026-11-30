import { MAX_MENU_GATEWAYS } from "./gateway-profiles.js";
import { IPC_CHANNELS } from "./ipc-channels.js";

const MENU_ACTIONS = new Set([
  "activate",
  "new",
  "manage",
  "reload",
  "forceReload",
  "checkUpdate",
  "resetZoom",
  "zoomIn",
  "zoomOut",
  "quit",
]);

function cleanText(value, maximumLength) {
  return String(value || "").trim().slice(0, maximumLength);
}

function sanitizeGatewayState(rawState) {
  const gateways = [];
  const ids = new Set();
  for (const rawGateway of Array.isArray(rawState?.gateways) ? rawState.gateways : []) {
    if (gateways.length >= MAX_MENU_GATEWAYS) break;
    const gateway = {
      id: cleanText(rawGateway?.id, 120),
      name: cleanText(rawGateway?.name, 60),
      origin: cleanText(rawGateway?.origin, 2048),
    };
    if (!gateway.id || ids.has(gateway.id)) continue;
    ids.add(gateway.id);
    gateways.push(gateway);
  }
  const activeGatewayId = cleanText(rawState?.activeGatewayId, 120);
  return {
    gateways,
    activeGatewayId: ids.has(activeGatewayId) ? activeGatewayId : null,
  };
}

function zoomPercent(contents) {
  const level = Number(contents?.getZoomLevel?.());
  if (!Number.isFinite(level)) return 100;
  return Math.round(100 * (1.2 ** level));
}

export class TitlebarMenuController {
  constructor(options) {
    Object.assign(this, options);
    this.menuWindow = null;
    this.allowedGatewayIds = new Set();
    this.started = false;
    this.toggleListener = (event) => this.toggle(event.sender);
    this.dismissListener = (event) => {
      if (this.isMenuSender(event.sender)) this.closeMenu();
    };
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.ipcMain.on(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU, this.toggleListener);
    this.ipcMain.on(IPC_CHANNELS.DISMISS_TITLEBAR_MENU, this.dismissListener);
    this.ipcMain.handle(IPC_CHANNELS.GET_TITLEBAR_MENU_STATE, (event) => (
      this.getMenuState(event.sender)
    ));
    this.ipcMain.handle(
      IPC_CHANNELS.RUN_TITLEBAR_MENU_ACTION,
      (event, action, gatewayId) => this.runMenuAction(event.sender, action, gatewayId),
    );
  }

  isTitlebarSender(sender) {
    const parent = this.appController.consoleWindow;
    return Boolean(
      parent
      && !parent.isDestroyed?.()
      && sender === parent.webContents,
    );
  }

  isMenuSender(sender) {
    return Boolean(
      this.menuWindow
      && !this.menuWindow.isDestroyed?.()
      && sender === this.menuWindow.webContents,
    );
  }

  toggle(sender) {
    if (!this.isTitlebarSender(sender)) return;
    if (this.menuWindow && !this.menuWindow.isDestroyed?.()) {
      this.closeMenu();
      return;
    }

    const parent = this.appController.consoleWindow;
    let window;
    window = this.createMenuWindow({
      parent,
      onClosed: () => {
        if (this.menuWindow === window) this.menuWindow = null;
      },
    });
    this.allowedGatewayIds = new Set();
    this.menuWindow = window;
  }

  async getMenuState(sender) {
    if (!this.isMenuSender(sender)) throw new Error("无权读取标题栏菜单状态。");
    const state = sanitizeGatewayState(await this.appController.getGatewayMenuState());
    this.allowedGatewayIds = new Set(state.gateways.map((gateway) => gateway.id));
    return {
      ...state,
      zoomPercent: zoomPercent(this.appController.commandWebContents()),
    };
  }

  async runMenuAction(sender, action, gatewayId) {
    if (!this.isMenuSender(sender)) throw new Error("无权执行标题栏菜单操作。");
    if (!MENU_ACTIONS.has(action)) throw new Error("不支持的标题栏菜单操作。");
    if (action === "activate" && !this.allowedGatewayIds.has(gatewayId)) {
      throw new Error("空间不存在或菜单状态已失效。");
    }

    try {
      switch (action) {
        case "activate":
          return await this.appController.activateGateway(gatewayId);
        case "new":
          return await this.appController.openNewGateway();
        case "manage":
          return await this.appController.openConnectionSettings();
        case "reload":
          return this.appController.reload();
        case "forceReload":
          return this.appController.forceReload();
        case "checkUpdate":
          return this.updateController?.checkForUpdates({ manual: true });
        case "resetZoom":
          return this.appController.resetZoom();
        case "zoomIn":
          return this.appController.zoomIn();
        case "zoomOut":
          return this.appController.zoomOut();
        case "quit":
          return this.app.quit();
        default:
          return undefined;
      }
    } finally {
      this.closeMenu();
    }
  }

  closeMenu() {
    const window = this.menuWindow;
    this.menuWindow = null;
    this.allowedGatewayIds = new Set();
    if (window && !window.isDestroyed?.()) window.destroy();
  }

  shutdown() {
    if (!this.started) return;
    this.closeMenu();
    this.ipcMain.removeListener(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU, this.toggleListener);
    this.ipcMain.removeListener(IPC_CHANNELS.DISMISS_TITLEBAR_MENU, this.dismissListener);
    this.ipcMain.removeHandler(IPC_CHANNELS.GET_TITLEBAR_MENU_STATE);
    this.ipcMain.removeHandler(IPC_CHANNELS.RUN_TITLEBAR_MENU_ACTION);
    this.started = false;
  }
}
