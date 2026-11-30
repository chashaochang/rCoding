import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { AppController } from "../src/app-controller.js";
import { gatewayConsoleUrl } from "../src/gateway-url.js";
import { IPC_CHANNELS } from "../src/ipc-channels.js";

class FakeContents extends EventEmitter {
  constructor(options = {}) {
    super();
    this.currentUrl = "";
    this.destroyed = false;
    this.failOrigins = options.failOrigins || new Set();
    this.failUrls = options.failUrls || new Set();
    this.reloadCalls = 0;
    this.forceReloadCalls = 0;
    this.zoomLevel = 0;
    this.sent = [];
    this.executeJavaScriptResult = options.executeJavaScriptResult ?? true;
  }

  isDestroyed() {
    return this.destroyed;
  }

  getURL() {
    return this.currentUrl;
  }

  async loadURL(url) {
    const origin = new URL(url).origin;
    if (this.failOrigins.has(origin) || this.failUrls.has(url)) {
      throw new Error(`load failed: ${url}`);
    }
    this.currentUrl = url;
  }

  async loadFile(file) {
    this.loadedFile = file;
  }

  reload() {
    this.reloadCalls += 1;
  }

  reloadIgnoringCache() {
    this.forceReloadCalls += 1;
  }

  setZoomLevel(value) {
    this.zoomLevel = value;
  }

  getZoomLevel() {
    return this.zoomLevel;
  }

  setWindowOpenHandler() {}

  async executeJavaScript() {
    return this.executeJavaScriptResult;
  }

  send(...values) {
    this.sent.push(values);
  }

  close() {
    this.destroyed = true;
  }
}

class FakeWindow extends EventEmitter {
  constructor() {
    super();
    this.destroyed = false;
    this.focused = false;
    this.maximized = false;
    this.bounds = { x: 30, y: 40, width: 1280, height: 760 };
    this.webContents = new FakeContents();
    this.consoleView = null;
    this.consoleWebContents = null;
    this.spaceModalView = null;
    this.urls = [];
    this.shellLoadPromise = Promise.resolve();
    this.loadPromise = this.shellLoadPromise;
  }

  isDestroyed() {
    return this.destroyed;
  }

  destroy() {
    this.destroyed = true;
    this.emit("closed");
  }

  focus() {
    this.focused = true;
  }

  restore() {
    this.maximized = false;
  }

  isMinimized() {
    return false;
  }

  isMaximized() {
    return this.maximized;
  }

  getBounds() {
    return this.bounds;
  }

  getNormalBounds() {
    return this.bounds;
  }
}

const defaultWindow = {
  bounds: { x: 0, y: 0, width: 1440, height: 900 },
  maximized: false,
};

function emptyConfig() {
  return { version: 2, gateways: [], activeGatewayId: null, window: defaultWindow };
}

function configWithGateways(activeGatewayId = "office") {
  return {
    version: 2,
    gateways: [
      {
        id: "office",
        name: "Office",
        origin: "https://office.example.com",
        lastUsedAt: 20,
      },
      {
        id: "home",
        name: "Home",
        origin: "https://home.example.com",
        lastUsedAt: 10,
      },
    ],
    activeGatewayId,
    window: defaultWindow,
  };
}

function configWithRelayGateways(activeGatewayId = "relay-a") {
  return {
    version: 2,
    gateways: [
      {
        id: "relay-a",
        name: "Relay A",
        origin: "https://relay.rcodex.org/gw-1234567890abcdef",
        lastUsedAt: 20,
      },
      {
        id: "relay-b",
        name: "Relay B",
        origin: "https://relay.rcodex.org/gw-fedcba0987654321",
        lastUsedAt: 10,
      },
    ],
    activeGatewayId,
    window: defaultWindow,
  };
}

function createHarness(initialConfig, options = {}) {
  let config = structuredClone(initialConfig);
  const calls = [];
  const saved = [];
  const consoleWindows = [];
  const consoleViews = [];
  const spaceModalViews = [];
  const ipcHandlers = new Map();
  const sessionSecurityOptions = new Map();
  const consoleSessions = new Map();
  let webSecurityOptions;

  const controller = new AppController({
    appVersion: "0.3.0",
    configStore: {
      load: async () => structuredClone(config),
      save: async (value) => {
        saved.push(structuredClone(value));
        config = structuredClone(value);
        return structuredClone(value);
      },
    },
    probe: options.probe || (async (origin) => ({ origin, gatewayName: "Gateway" })),
    displays: () => [{
      primary: true,
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    }],
    ipcMain: {
      handle(channel, handler) {
        ipcHandlers.set(channel, handler);
      },
      removeHandler(channel) {
        ipcHandlers.delete(channel);
      },
    },
    getConsoleSession: (partition) => {
      if (!consoleSessions.has(partition)) {
        consoleSessions.set(partition, {
          partition,
          clearCache: async () => calls.push(["clear-cache", partition]),
        });
      }
      return consoleSessions.get(partition);
    },
    createConsoleWindow: (windowOptions) => {
      const window = new FakeWindow();
      window.factoryOptions = windowOptions;
      consoleWindows.push(window);
      calls.push(["main-window"]);
      return window;
    },
    attachConsoleView: (window, viewOptions) => {
      const contents = new FakeContents({
        failOrigins: options.failOrigins,
        failUrls: options.failUrls,
      });
      const view = { webContents: contents, factoryOptions: viewOptions };
      window.consoleView = view;
      window.consoleWebContents = contents;
      window.loadConsoleURL = async (url) => {
        window.urls.push(url);
        await contents.loadURL(url);
      };
      view.loadPromise = window.loadConsoleURL(gatewayConsoleUrl(viewOptions.gatewayOrigin));
      window.consoleLoadPromise = view.loadPromise;
      consoleViews.push(view);
      calls.push(["attach-console", viewOptions.gatewayOrigin]);
      return view;
    },
    detachConsoleView: (window) => {
      if (!window.consoleView) return;
      calls.push(["detach-console"]);
      window.consoleView.webContents.close();
      window.consoleView = null;
      window.consoleWebContents = null;
      window.loadConsoleURL = null;
    },
    createSpaceModalView: (viewOptions) => {
      const view = {
        webContents: new FakeContents(),
        factoryOptions: viewOptions,
        loadPromise: Promise.resolve(),
      };
      viewOptions.parentWindow.spaceModalView = view;
      spaceModalViews.push(view);
      calls.push(["space-modal"]);
      return view;
    },
    destroySpaceModalView: (window, view) => {
      calls.push(["destroy-space-modal"]);
      if (window?.spaceModalView === view) window.spaceModalView = null;
      view.webContents.close();
    },
    installWebContentsSecurity: (webContents, securityOptions) => {
      webSecurityOptions = securityOptions;
      calls.push(["web-security", webContents]);
    },
    installConsoleSessionSecurity: (consoleSession, securityOptions) => {
      sessionSecurityOptions.set(consoleSession.partition, securityOptions);
      calls.push(["session-security", consoleSession.partition]);
    },
    installContextMenu: (webContents) => {
      calls.push(["context-menu", webContents]);
      return () => calls.push(["context-menu-cleanup", webContents]);
    },
    clearConsoleOriginStorage: async (consoleSession, origin) => {
      calls.push(["clear", origin, consoleSession.partition]);
    },
    waitForConsoleReady: options.waitForConsoleReady || (async () => true),
    openExternal: async () => {},
  });

  return {
    calls,
    consoleViews,
    consoleWindows,
    controller,
    getConfig: () => structuredClone(config),
    getConsoleSessions: () => new Map(consoleSessions),
    getSessionSecurityOptions: (partition = "persist:rcodex-console") => (
      sessionSecurityOptions.get(partition)
    ),
    getWebSecurityOptions: () => webSecurityOptions,
    ipcHandlers,
    saved,
    spaceModalViews,
  };
}

test("无空间配置时创建一个主窗口和不可关闭模态", async () => {
  const harness = createHarness(emptyConfig());
  await harness.controller.start();

  assert.equal(harness.consoleWindows.length, 1);
  assert.equal(harness.consoleViews.length, 0);
  assert.equal(harness.spaceModalViews.length, 1);
  assert.equal(harness.controller.mode, "space-modal");
  assert.equal(harness.controller.canCloseSpaceModal(), false);
  assert.deepEqual(harness.spaceModalViews[0].webContents.sent, [
    ["desktop:begin-new-gateway"],
  ]);
  assert.deepEqual(new Set(harness.ipcHandlers.keys()), new Set([
    IPC_CHANNELS.GET_GATEWAY_STATE,
    IPC_CHANNELS.SAVE_GATEWAY,
    IPC_CHANNELS.ACTIVATE_GATEWAY,
    IPC_CHANNELS.REMOVE_GATEWAY,
    IPC_CHANNELS.CLOSE_SPACE_MODAL,
  ]));
});

test("已有健康空间时在同一主窗口挂载受限 Console", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();

  assert.equal(harness.consoleWindows.length, 1);
  assert.equal(harness.consoleViews.length, 1);
  assert.equal(harness.spaceModalViews.length, 0);
  assert.equal(harness.controller.mode, "console");
  assert.equal(harness.getSessionSecurityOptions().getGatewayOrigin(), "https://office.example.com");
  assert.equal(harness.getWebSecurityOptions().getGatewayOrigin(), "https://office.example.com");
});

test("Console 版本一致时复用缓存且不改写 profile", async () => {
  const config = configWithGateways();
  config.gateways[0].consoleVersion = "1.5.1";
  const harness = createHarness(config, {
    probe: async (origin) => ({
      origin,
      gatewayName: "Office",
      gatewayVersion: "1.5.1",
    }),
  });

  await harness.controller.start();

  assert.deepEqual(harness.calls.filter(([name]) => name === "clear-cache"), []);
  assert.equal(harness.getConfig().gateways[0].consoleVersion, "1.5.1");
});

test("首次记录或版本变化时清理当前 HTTP 缓存并保存成功版本", async () => {
  const config = configWithRelayGateways();
  config.gateways[0].consoleVersion = "1.5.0";
  const harness = createHarness(config, {
    probe: async (origin) => ({
      origin,
      gatewayName: "Relay A",
      gatewayVersion: "1.5.1",
    }),
  });

  await harness.controller.start();

  assert.deepEqual(harness.calls.filter(([name]) => name === "clear-cache"), [[
    "clear-cache",
    "persist:rcodex-console-relay-gw-1234567890abcdef",
  ]]);
  assert.equal(harness.getConfig().gateways[0].consoleVersion, "1.5.1");
});

test("Console 未完整就绪时不记录新版本并显示错误模态", async () => {
  const config = configWithGateways();
  config.gateways[0].consoleVersion = "1.5.0";
  const harness = createHarness(config, {
    probe: async (origin) => ({
      origin,
      gatewayName: "Office",
      gatewayVersion: "1.5.1",
    }),
    waitForConsoleReady: async () => {
      throw Object.assign(new Error("Console 页面资源未完整加载，请重试。"), {
        code: "console_not_ready",
      });
    },
  });

  await harness.controller.start();

  assert.equal(harness.getConfig().gateways[0].consoleVersion, "1.5.0");
  assert.equal(harness.controller.mode, "space-modal");
  assert.equal(harness.controller.consoleContents(), null);
});

test("旧 Gateway 未返回版本时保持兼容且不强制要求就绪标记", async () => {
  const harness = createHarness(configWithGateways(), {
    probe: async (origin) => ({ origin, gatewayName: "Office" }),
    waitForConsoleReady: async () => {
      throw new Error("旧 Gateway 不包含就绪标记");
    },
  });

  await harness.controller.start();

  assert.equal(harness.controller.mode, "console");
  assert.equal(harness.spaceModalViews.length, 0);
});

test("Relay空间为独立分区安装Session安全策略", async () => {
  const harness = createHarness(configWithRelayGateways());
  await harness.controller.start();

  const partition = "persist:rcodex-console-relay-gw-1234567890abcdef";
  assert.equal(harness.getConsoleSessions().has(partition), true);
  assert.equal(
    harness.getSessionSecurityOptions(partition).getGatewayOrigin(),
    "https://relay.rcodex.org/gw-1234567890abcdef",
  );
  assert.equal(
    harness.calls.filter(
      ([name, installedPartition]) =>
        name === "session-security" && installedPartition === partition,
    ).length,
    1,
  );
});

test("Relay主框架加载失败时显示连接错误模态", async () => {
  const harness = createHarness(configWithRelayGateways());
  await harness.controller.start();
  const view = harness.consoleViews[0];

  await view.factoryOptions.onLoadFailure({
    errorCode: -105,
    validatedUrl: "https://relay.rcodex.org/gw-1234567890abcdef/console",
  });

  assert.equal(harness.controller.mode, "space-modal");
  const state = await harness.ipcHandlers.get(IPC_CHANNELS.GET_GATEWAY_STATE)({
    sender: harness.spaceModalViews[0].webContents,
  });
  assert.equal(state.errorMessage, "无法加载 Gateway Console，请检查地址和网络。");
});

test("启动探测失败时保留主窗口并显示不可关闭错误模态", async () => {
  const harness = createHarness(configWithGateways(), {
    probe: async () => { throw new Error("Gateway 当前不可用。"); },
  });
  await harness.controller.start();

  assert.equal(harness.consoleWindows.length, 1);
  assert.equal(harness.consoleViews.length, 0);
  assert.equal(harness.spaceModalViews.length, 1);
  assert.equal(harness.controller.mode, "space-modal");
  const state = await harness.ipcHandlers.get(IPC_CHANNELS.GET_GATEWAY_STATE)({
    sender: harness.spaceModalViews[0].webContents,
  });
  assert.equal(state.dismissible, false);
  assert.equal(state.errorMessage, "Gateway 当前不可用。");
});

test("断网启动后重新激活当前空间会原地挂载 Console", async () => {
  let online = false;
  const harness = createHarness(configWithGateways(), {
    probe: async (origin) => {
      if (!online) throw new Error("Gateway 当前不可用。");
      return { origin, gatewayName: "Office" };
    },
  });
  await harness.controller.start();
  const window = harness.consoleWindows[0];

  online = true;
  const result = await harness.controller.activateGateway("office");

  assert.equal(result.ok, true);
  assert.equal(result.dismissible, true);
  assert.equal(harness.controller.consoleWindow, window);
  assert.equal(harness.consoleViews.length, 1);
  assert.equal(harness.controller.spaceModalView, null);
  assert.equal(harness.controller.mode, "console");
  assert.equal(harness.getConfig().activeGatewayId, "office");
  assert.deepEqual(harness.calls.filter(([name]) => name === "clear"), []);
});

test("已有 Console 时空间模态支持关闭且校验发送者", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  await harness.controller.openConnectionSettings();
  const view = harness.spaceModalViews[0];

  const rejected = harness.controller.closeSpaceModal(new FakeContents());
  assert.equal(rejected.ok, false);
  assert.equal(harness.controller.spaceModalView, view);

  const closed = harness.controller.closeSpaceModal(view.webContents);
  assert.equal(closed.ok, true);
  assert.equal(harness.controller.spaceModalView, null);
  assert.equal(harness.controller.mode, "console");
  assert.equal(harness.consoleWindows.length, 1);
});

test("新增空间菜单在当前窗口打开空白模态", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  await harness.controller.openNewGateway();

  assert.equal(harness.consoleWindows.length, 1);
  assert.equal(harness.spaceModalViews.length, 1);
  assert.deepEqual(harness.spaceModalViews[0].webContents.sent, [
    ["desktop:begin-new-gateway"],
  ]);
});

test("首个空间保存成功后原地挂载 Console 并关闭模态", async () => {
  const harness = createHarness(emptyConfig());
  await harness.controller.start();
  const result = await harness.controller.runGatewayAction(() => (
    harness.controller.gatewayManager.saveGateway({
      name: "New",
      origin: "https://new.example.com",
    })
  ));

  assert.equal(result.ok, true);
  assert.equal(harness.consoleWindows.length, 1);
  assert.equal(harness.consoleViews.length, 1);
  assert.equal(harness.controller.spaceModalView, null);
  assert.equal(harness.controller.mode, "console");
});

test("首个 Console 加载失败时回滚配置并保留模态", async () => {
  const harness = createHarness(emptyConfig(), {
    failOrigins: new Set(["https://new.example.com"]),
  });
  await harness.controller.start();
  const result = await harness.controller.runGatewayAction(() => (
    harness.controller.gatewayManager.saveGateway({
      name: "New",
      origin: "https://new.example.com",
    })
  ));

  assert.equal(result.ok, false);
  assert.equal(harness.getConfig().gateways.length, 0);
  assert.equal(harness.controller.activeOrigin, "");
  assert.equal(harness.controller.consoleWindow.isDestroyed(), false);
  assert.equal(harness.controller.consoleContents(), null);
  assert.equal(harness.controller.mode, "space-modal");
});

test("切换空间复用同一 Console 视图并关闭模态", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  const window = harness.consoleWindows[0];
  const view = harness.consoleViews[0];
  await harness.controller.openConnectionSettings();

  const result = await harness.controller.activateGateway("home");

  assert.equal(result.ok, true);
  assert.equal(harness.controller.consoleWindow, window);
  assert.equal(harness.controller.consoleWindow.consoleView, view);
  assert.equal(harness.controller.spaceModalView, null);
  assert.deepEqual(window.urls, [
    "https://office.example.com/console",
    "https://home.example.com/console",
  ]);
});

test("切换加载失败时恢复旧 Console 并保留错误模态", async () => {
  const harness = createHarness(configWithGateways(), {
    failOrigins: new Set(["https://home.example.com"]),
  });
  await harness.controller.start();
  const window = harness.consoleWindows[0];
  await harness.controller.openConnectionSettings();

  const result = await harness.controller.activateGateway("home");

  assert.equal(result.ok, false);
  assert.equal(harness.getConfig().activeGatewayId, "office");
  assert.equal(harness.controller.activeOrigin, "https://office.example.com");
  assert.equal(harness.controller.mode, "space-modal");
  assert.deepEqual(window.urls, [
    "https://office.example.com/console",
    "https://home.example.com/console",
    "https://office.example.com/console",
  ]);
});

test("删除非活动空间只清理对应 origin 并保留模态", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  await harness.controller.openConnectionSettings();
  const result = await harness.controller.runGatewayAction(() => (
    harness.controller.gatewayManager.removeGateway("home")
  ));

  assert.equal(result.ok, true);
  assert.equal(harness.controller.mode, "space-modal");
  assert.deepEqual(harness.calls.filter(([name]) => name === "clear"), [
    ["clear", "https://home.example.com", "persist:rcodex-console"],
  ]);
});

test("删除活动空间后在同一 Console 切换到下一项", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  const window = harness.consoleWindows[0];
  await harness.controller.openConnectionSettings();
  const result = await harness.controller.runGatewayAction(() => (
    harness.controller.gatewayManager.removeGateway("office")
  ));

  assert.equal(result.ok, true);
  assert.equal(result.activeGateway.id, "home");
  assert.equal(harness.controller.consoleWindow, window);
  assert.equal(harness.controller.spaceModalView, null);
  assert.deepEqual(window.urls, [
    "https://office.example.com/console",
    "https://home.example.com/console",
  ]);
});

test("删除最后一个空间只卸载 Console 并保留主窗口", async () => {
  const config = configWithGateways("office");
  config.gateways = [config.gateways[0]];
  const harness = createHarness(config);
  await harness.controller.start();
  const window = harness.consoleWindows[0];
  await harness.controller.openConnectionSettings();
  const result = await harness.controller.runGatewayAction(() => (
    harness.controller.gatewayManager.removeGateway("office")
  ));

  assert.equal(result.ok, true);
  assert.equal(harness.controller.consoleWindow, window);
  assert.equal(window.isDestroyed(), false);
  assert.equal(harness.controller.consoleContents(), null);
  assert.equal(harness.controller.canCloseSpaceModal(), false);
  assert.equal(harness.controller.mode, "space-modal");
});

test("空间模态异常退出时按 Console 可用性决定关闭或重建", async () => {
  const withConsole = createHarness(configWithGateways());
  await withConsole.controller.start();
  await withConsole.controller.openConnectionSettings();
  const dismissible = withConsole.spaceModalViews[0];
  await dismissible.factoryOptions.onRendererGone({ reason: "crashed" });
  assert.equal(withConsole.spaceModalViews.length, 1);
  assert.equal(withConsole.controller.spaceModalView, null);
  assert.equal(withConsole.controller.mode, "console");

  const withoutConsole = createHarness(emptyConfig());
  await withoutConsole.controller.start();
  const required = withoutConsole.spaceModalViews[0];
  await required.factoryOptions.onRendererGone({ reason: "crashed" });
  assert.equal(withoutConsole.spaceModalViews.length, 2);
  assert.equal(withoutConsole.controller.spaceModalView, withoutConsole.spaceModalViews[1]);
  assert.equal(withoutConsole.controller.mode, "space-modal");
});

test("Console renderer 异常退出后在同一主窗口重建视图", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  const window = harness.consoleWindows[0];
  const first = harness.consoleViews[0];
  await first.factoryOptions.onRendererGone({ reason: "crashed" });

  assert.equal(harness.consoleWindows.length, 1);
  assert.equal(harness.consoleViews.length, 2);
  assert.equal(harness.controller.consoleWindow, window);
  assert.equal(harness.controller.mode, "console");
});

test("刷新缩放和右键菜单只作用于远程 Console", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  const contents = harness.consoleViews[0].webContents;

  harness.controller.reload();
  harness.controller.forceReload();
  harness.controller.zoomIn();
  harness.controller.zoomOut();
  harness.controller.resetZoom();

  assert.equal(contents.reloadCalls, 1);
  assert.equal(contents.forceReloadCalls, 1);
  assert.equal(contents.zoomLevel, 0);
  assert.deepEqual(harness.calls.filter(([name]) => name === "context-menu"), [
    ["context-menu", contents],
  ]);
});

test("空间菜单状态始终包含当前项且最多返回 8 项", async () => {
  const config = configWithGateways();
  config.gateways.push(...Array.from({ length: 9 }, (_, index) => ({
    id: `gateway-${index}`,
    name: `Gateway ${index}`,
    origin: `https://gateway-${index}.example.com`,
    lastUsedAt: 100 + index,
  })));
  const harness = createHarness(config);
  const state = await harness.controller.getGatewayMenuState();

  assert.equal(state.gateways.length, 8);
  assert.equal(state.gateways[0].id, "office");
  assert.equal(state.activeGatewayId, "office");
});

test("关闭主窗口保存状态并注销全部 IPC", async () => {
  const harness = createHarness(configWithGateways());
  await harness.controller.start();
  const window = harness.consoleWindows[0];
  window.bounds = { x: 100, y: 120, width: 1500, height: 920 };

  await harness.controller.shutdown();

  assert.equal(harness.saved.at(-1).activeGatewayId, "office");
  assert.deepEqual(harness.saved.at(-1).window, {
    bounds: { x: 100, y: 120, width: 1500, height: 920 },
    maximized: false,
  });
  assert.equal(harness.ipcHandlers.size, 0);
  assert.equal(harness.controller.mode, "stopped");
});
