import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { DesktopUpdateController } from "../src/desktop-update-controller.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

class FakeUpdater extends EventEmitter {
  constructor() {
    super();
    this.checks = [];
    this.pendingCheck = null;
    this.quitCalls = [];
  }

  checkForUpdates() {
    const pending = deferred();
    this.pendingCheck = pending;
    this.checks.push(pending);
    return pending.promise;
  }

  quitAndInstall(...args) {
    this.quitCalls.push(args);
  }
}

function createHarness(options = {}) {
  const updater = new FakeUpdater();
  const messages = [];
  const responses = [...(options.responses || [])];
  const opened = [];
  const prepared = [];
  const warnings = [];
  const timers = [];
  const controller = new DesktopUpdateController({
    autoUpdater: updater,
    dialog: {
      showMessageBox: async (...args) => {
        messages.push(args.at(-1));
        return { response: responses.shift() ?? 1 };
      },
    },
    enabled: options.enabled ?? true,
    getParentWindow: () => ({ id: "parent" }),
    logger: { warn: (...args) => warnings.push(args) },
    openExternal: async (url) => opened.push(url),
    prepareForInstall: async () => prepared.push("prepared"),
    setTimer: (callback, delay) => {
      const timer = { callback, delay, cleared: false, unref() {} };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => { timer.cleared = true; },
    startupDelayMs: 25,
  });
  controller.start();
  return {
    controller,
    messages,
    opened,
    prepared,
    timers,
    updater,
    warnings,
  };
}

test("禁用环境不注册更新监听且不会联网", async () => {
  const harness = createHarness({ enabled: false });

  harness.controller.startAutomaticCheck();
  const result = await harness.controller.checkForUpdates({ manual: true });

  assert.equal(result.reason, "disabled");
  assert.equal(harness.timers.length, 0);
  assert.equal(harness.updater.checks.length, 0);
  assert.equal(harness.updater.listenerCount("update-available"), 0);
});

test("启动检查只调度一次并且不阻塞启动", async () => {
  const harness = createHarness();

  harness.controller.startAutomaticCheck();
  harness.controller.startAutomaticCheck();

  assert.equal(harness.timers.length, 1);
  assert.equal(harness.timers[0].delay, 25);
  harness.timers[0].callback();
  assert.equal(harness.updater.checks.length, 1);

  harness.updater.emit("update-not-available", { version: "0.3.3" });
  harness.updater.pendingCheck.resolve(null);
  await harness.updater.pendingCheck.promise;
  assert.equal(harness.messages.length, 0);
  assert.equal(harness.controller.getState().status, "idle");
});

test("并发检查复用同一任务且手动无新版明确提示", async () => {
  const harness = createHarness();

  const first = harness.controller.checkForUpdates({ manual: true });
  const second = harness.controller.checkForUpdates({ manual: true });
  assert.equal(harness.updater.checks.length, 1);
  assert.equal(harness.controller.getState().status, "checking");

  harness.updater.emit("update-not-available", { version: "0.3.3" });
  harness.updater.pendingCheck.resolve(null);
  await Promise.all([first, second]);

  assert.equal(harness.messages.length, 1);
  assert.match(harness.messages[0].message, /已是最新版本/);
});

test("发现新版后后台下载并节流记录进度", async () => {
  const harness = createHarness();
  const checking = harness.controller.checkForUpdates({ manual: true });

  harness.updater.emit("update-available", { version: "0.3.4" });
  harness.updater.emit("download-progress", { percent: 12.4 });
  harness.updater.emit("download-progress", { percent: 23.8 });
  harness.updater.pendingCheck.resolve(null);
  await checking;

  const state = harness.controller.getState();
  assert.equal(state.status, "downloading");
  assert.equal(state.availableVersion, "0.3.4");
  assert.equal(state.percent, 12);
  assert.equal(harness.updater.autoDownload, true);
  assert.equal(harness.updater.autoInstallOnAppQuit, false);
  assert.equal(harness.updater.allowPrerelease, false);
  assert.equal(harness.updater.allowDowngrade, false);
  assert.match(harness.messages[0].message, /后台下载/);
});

test("下载完成后可稍后处理并由手动检查重新打开安装提示", async () => {
  const harness = createHarness({ responses: [1, 0] });
  harness.updater.emit("update-downloaded", { version: "0.3.4" });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(harness.messages.length, 1);
  assert.equal(harness.controller.getState().status, "downloaded");
  assert.equal(harness.updater.quitCalls.length, 0);

  harness.updater.emit("update-downloaded", { version: "0.3.4" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.messages.length, 1);

  await harness.controller.checkForUpdates({ manual: true });
  assert.equal(harness.messages.length, 2);
  assert.deepEqual(harness.prepared, ["prepared"]);
  assert.deepEqual(harness.updater.quitCalls, [[false, true]]);
});

test("立即安装先等待受控退出准备", async () => {
  const order = [];
  const updater = new FakeUpdater();
  updater.quitAndInstall = () => order.push("install");
  const controller = new DesktopUpdateController({
    autoUpdater: updater,
    dialog: { showMessageBox: async () => ({ response: 0 }) },
    enabled: true,
    prepareForInstall: async () => order.push("prepare"),
  });
  controller.start();

  updater.emit("update-downloaded", { version: "0.3.4" });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(order, ["prepare", "install"]);
});

test("自动错误静默，手动错误可打开稳定下载地址", async () => {
  const automatic = createHarness();
  const automaticCheck = automatic.controller.checkForUpdates();
  automatic.updater.emit("error", new Error("offline"));
  automatic.updater.pendingCheck.reject(new Error("offline"));
  await automaticCheck;
  assert.equal(automatic.messages.length, 0);
  assert.equal(automatic.warnings.length > 0, true);

  const manual = createHarness({ responses: [0] });
  const manualCheck = manual.controller.checkForUpdates({ manual: true });
  manual.updater.emit("error", new Error("offline"));
  manual.updater.pendingCheck.reject(new Error("offline"));
  await manualCheck;
  await new Promise((resolve) => setImmediate(resolve));

  assert.match(manual.messages[0].message, /检查更新失败/);
  assert.deepEqual(manual.opened, [
    "https://dl.rcodex.org/rcodex/desktop/rCodex-windows-x64-setup.exe",
  ]);
});

test("shutdown 清理计时器和全部更新监听", () => {
  const harness = createHarness();
  harness.controller.startAutomaticCheck();
  harness.controller.shutdown();

  assert.equal(harness.timers[0].cleared, true);
  for (const eventName of [
    "update-available",
    "update-not-available",
    "download-progress",
    "update-downloaded",
    "error",
  ]) {
    assert.equal(harness.updater.listenerCount(eventName), 0);
  }
});
