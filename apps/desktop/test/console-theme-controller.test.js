import assert from "node:assert/strict";
import test from "node:test";

import {
  ConsoleThemeController,
  normalizeConsoleThemeState,
} from "../src/console-theme-controller.js";
import { IPC_CHANNELS } from "../src/ipc-channels.js";

class FakeIpcMain {
  constructor() {
    this.listeners = new Map();
  }

  on(channel, listener) {
    this.listeners.set(channel, listener);
  }

  removeListener(channel, listener) {
    if (this.listeners.get(channel) === listener) {
      this.listeners.delete(channel);
    }
  }

  emit(channel, event, value) {
    this.listeners.get(channel)?.(event, value);
  }
}

function createNativeTheme(initial = "system") {
  let source = initial;
  const writes = [];
  return {
    get themeSource() {
      return source;
    },
    set themeSource(value) {
      source = value;
      writes.push(value);
    },
    writes,
  };
}

test("Console 主题载荷只接受一致的固定枚举", () => {
  assert.deepEqual(normalizeConsoleThemeState({ mode: "system", resolvedMode: "dark" }), {
    mode: "system",
    resolvedMode: "dark",
  });
  assert.deepEqual(normalizeConsoleThemeState({ mode: "light", resolvedMode: "light" }), {
    mode: "light",
    resolvedMode: "light",
  });
  assert.deepEqual(normalizeConsoleThemeState({ mode: "dark", resolvedMode: "dark" }), {
    mode: "dark",
    resolvedMode: "dark",
  });
  assert.equal(normalizeConsoleThemeState({ mode: "dark", resolvedMode: "light" }), null);
  assert.equal(normalizeConsoleThemeState({ mode: "night", resolvedMode: "dark" }), null);
  assert.equal(normalizeConsoleThemeState({ mode: "dark", resolvedMode: "blue" }), null);
  assert.equal(normalizeConsoleThemeState("dark"), null);
  assert.equal(normalizeConsoleThemeState(null), null);
});

test("Desktop 只接受当前 Console 主 frame 的主题并去重", () => {
  const ipcMain = new FakeIpcMain();
  const nativeTheme = createNativeTheme("system");
  const mainFrame = {};
  const consoleContents = { mainFrame };
  const controller = new ConsoleThemeController({
    ipcMain,
    nativeTheme,
    getConsoleContents: () => consoleContents,
  });

  controller.start();
  assert.equal(ipcMain.listeners.has(IPC_CHANNELS.CONSOLE_THEME_CHANGED), true);

  ipcMain.emit(IPC_CHANNELS.CONSOLE_THEME_CHANGED, {
    sender: {},
    senderFrame: mainFrame,
  }, { mode: "dark", resolvedMode: "dark" });
  ipcMain.emit(IPC_CHANNELS.CONSOLE_THEME_CHANGED, {
    sender: consoleContents,
    senderFrame: {},
  }, { mode: "dark", resolvedMode: "dark" });
  ipcMain.emit(IPC_CHANNELS.CONSOLE_THEME_CHANGED, {
    sender: consoleContents,
    senderFrame: mainFrame,
  }, { mode: "dark", resolvedMode: "light" });
  assert.deepEqual(nativeTheme.writes, []);

  ipcMain.emit(IPC_CHANNELS.CONSOLE_THEME_CHANGED, {
    sender: consoleContents,
    senderFrame: mainFrame,
  }, { mode: "dark", resolvedMode: "dark" });
  ipcMain.emit(IPC_CHANNELS.CONSOLE_THEME_CHANGED, {
    sender: consoleContents,
    senderFrame: mainFrame,
  }, { mode: "dark", resolvedMode: "dark" });
  assert.deepEqual(nativeTheme.writes, ["dark"]);

  ipcMain.emit(IPC_CHANNELS.CONSOLE_THEME_CHANGED, {
    sender: consoleContents,
    senderFrame: mainFrame,
  }, { mode: "system", resolvedMode: "light" });
  assert.deepEqual(nativeTheme.writes, ["dark", "system"]);

  controller.shutdown();
  assert.equal(ipcMain.listeners.has(IPC_CHANNELS.CONSOLE_THEME_CHANGED), false);
});

test("Desktop 主题控制器重复启动和关闭保持幂等", () => {
  const ipcMain = new FakeIpcMain();
  const controller = new ConsoleThemeController({
    ipcMain,
    nativeTheme: createNativeTheme(),
    getConsoleContents: () => null,
  });

  controller.start();
  const listener = ipcMain.listeners.get(IPC_CHANNELS.CONSOLE_THEME_CHANGED);
  controller.start();
  assert.equal(ipcMain.listeners.get(IPC_CHANNELS.CONSOLE_THEME_CHANGED), listener);
  controller.shutdown();
  controller.shutdown();
  assert.equal(ipcMain.listeners.size, 0);
});
