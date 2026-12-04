import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { applyMacDockIcon } from "../src/mac-dock-icon.js";

test("macOS 启动后使用当前打包资源刷新 Dock 图标", () => {
  const calls = [];
  const app = {
    dock: {
      setIcon: (iconPath) => calls.push(iconPath),
    },
    getAppPath: () => "/Applications/rCoding.app/Contents/Resources/app.asar",
  };

  assert.equal(applyMacDockIcon(app, { platform: "darwin" }), true);
  assert.deepEqual(calls, [path.join(
    app.getAppPath(),
    "assets",
    "rcoding-macos.png",
  )]);
});

test("非 macOS 平台不访问 Dock API", () => {
  let called = false;
  const app = {
    dock: {
      setIcon: () => {
        called = true;
      },
    },
  };

  assert.equal(applyMacDockIcon(app, { platform: "win32" }), false);
  assert.equal(called, false);
});

test("主进程在 ready 后刷新 macOS Dock 图标", async () => {
  const source = await readFile(new URL("../src/main.js", import.meta.url), "utf8");
  const readyIndex = source.indexOf("app.whenReady().then");
  const applyIndex = source.indexOf("const macDockIconApplied = applyMacDockIcon(app)");

  assert.match(source, /import \{ applyMacDockIcon \} from "\.\/mac-dock-icon\.js"/);
  assert.notEqual(readyIndex, -1);
  assert.equal(applyIndex > readyIndex, true);
  assert.match(source, /macDockIconApplied,/);
});
