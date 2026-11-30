import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const preloadSource = await readFile(
  new URL("../src/console-theme-preload.cjs", import.meta.url),
  "utf8",
);

function runPreload(options = {}) {
  const sends = [];
  const listeners = new Map();
  const root = {
    dataset: {
      themeMode: "system",
      resolvedTheme: "light",
      ...options.dataset,
    },
  };
  let observer = null;

  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.disconnected = false;
      observer = this;
    }

    observe(target, observerOptions) {
      this.target = target;
      this.options = observerOptions;
    }

    disconnect() {
      this.disconnected = true;
    }
  }

  const context = {
    document: {
      readyState: options.readyState || "complete",
      documentElement: root,
    },
    process: { isMainFrame: options.isMainFrame !== false },
    MutationObserver: FakeMutationObserver,
    require(name) {
      assert.equal(name, "electron");
      return {
        ipcRenderer: {
          send(channel, value) {
            sends.push({ channel, value });
          },
        },
      };
    },
    addEventListener(name, handler) {
      listeners.set(name, handler);
    },
  };
  vm.runInNewContext(preloadSource, context, {
    filename: "console-theme-preload.cjs",
  });
  return { sends, listeners, observer, root };
}

test("Console 主题 preload 初始上报并只观察两个根属性", () => {
  const runtime = runPreload({
    dataset: { themeMode: "dark", resolvedTheme: "dark" },
  });

  assert.deepEqual(JSON.parse(JSON.stringify(runtime.sends)), [{
    channel: "desktop:console-theme-changed",
    value: { mode: "dark", resolvedMode: "dark" },
  }]);
  assert.equal(runtime.observer.target, runtime.root);
  assert.deepEqual(JSON.parse(JSON.stringify(runtime.observer.options)), {
    attributes: true,
    attributeFilter: ["data-theme-mode", "data-resolved-theme"],
  });
});

test("Console 主题 preload 对变更去重并忽略非法状态", () => {
  const runtime = runPreload();
  runtime.observer.callback();
  assert.equal(runtime.sends.length, 1);

  runtime.root.dataset.themeMode = "dark";
  runtime.root.dataset.resolvedTheme = "dark";
  runtime.observer.callback();
  assert.deepEqual(JSON.parse(JSON.stringify(runtime.sends.at(-1)?.value)), {
    mode: "dark",
    resolvedMode: "dark",
  });

  runtime.root.dataset.themeMode = "dark";
  runtime.root.dataset.resolvedTheme = "light";
  runtime.observer.callback();
  assert.equal(runtime.sends.length, 2);

  runtime.listeners.get("pagehide")?.();
  assert.equal(runtime.observer.disconnected, true);
});

test("Console 主题 preload 不在子 frame 运行且不暴露页面 API", () => {
  const runtime = runPreload({ isMainFrame: false });
  assert.equal(runtime.observer, null);
  assert.deepEqual(runtime.sends, []);
  assert.doesNotMatch(preloadSource, /contextBridge|exposeInMainWorld/);
  assert.doesNotMatch(preloadSource, /window\.[A-Za-z_$][\w$]*\s*=/);
  assert.doesNotMatch(preloadSource, /node:fs|child_process|process\.env/);
});
