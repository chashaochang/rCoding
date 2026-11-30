import assert from "node:assert/strict";
import test from "node:test";
import { createConsoleApi } from "./console-assets/console-api.js";
import { createConsoleI18n } from "./console-assets/console-i18n.js";
import { createConsoleNotice } from "./console-assets/console-notice.js";

function createNoticeFixture(options: { durationMs?: number; riskDurationMs?: number } = {}) {
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let nextTimerId = 1;
  const listeners = new Map<string, Array<() => void>>();
  const docListeners = new Map<string, Array<() => void>>();
  const classes = new Set<string>(["hidden"]);

  const notice = {
    classList: {
      add: (name: string) => classes.add(name),
      remove: (name: string) => classes.delete(name),
      contains: (name: string) => classes.has(name),
      toggle: (name: string, force?: boolean) => {
        if (force === undefined) {
          if (classes.has(name)) classes.delete(name);
          else classes.add(name);
        } else if (force) classes.add(name);
        else classes.delete(name);
      },
    },
    contains: () => false,
    addEventListener: (event: string, fn: () => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), fn]);
    },
  };
  const message = { textContent: "" };
  const close = {
    addEventListener: (event: string, fn: () => void) => {
      listeners.set(`close:${event}`, [...(listeners.get(`close:${event}`) ?? []), fn]);
    },
  };
  const document = {
    activeElement: null,
    getSelection: () => null,
    addEventListener: (event: string, fn: () => void) => {
      docListeners.set(event, [...(docListeners.get(event) ?? []), fn]);
    },
    defaultView: {
      setTimeout: (fn: () => void, ms: number) => {
        const id = nextTimerId++;
        timers.set(id, { fn, ms });
        return id;
      },
      clearTimeout: (id: number) => {
        timers.delete(id);
      },
    },
  };

  const controller = createConsoleNotice({
    document, notice, message, close, ...options,
  });

  return {
    controller,
    notice,
    message,
    classes,
    timers,
    fire(event: string) {
      for (const fn of listeners.get(event) ?? []) fn();
    },
    flushTimers() {
      const pending = [...timers.entries()];
      timers.clear();
      for (const [, entry] of pending) entry.fn();
    },
  };
}

test("Console 报错通知默认自动消失，悬停时暂停，仅显式 persistent 常驻", () => {
  const fixture = createNoticeFixture({ durationMs: 15_000, riskDurationMs: 8_000 });
  fixture.controller.show("网络连接暂时中断", "risk", { tag: "network-error" });
  assert.equal(fixture.classes.has("hidden"), false);
  assert.equal(fixture.classes.has("risk"), true);
  assert.equal([...fixture.timers.values()][0]?.ms, 8_000);

  fixture.fire("pointerenter");
  assert.equal(fixture.timers.size, 0);
  fixture.fire("pointerleave");
  assert.equal(fixture.timers.size, 1);

  fixture.flushTimers();
  assert.equal(fixture.classes.has("hidden"), true);

  fixture.controller.show("持久错误", "risk", { persistent: true });
  assert.equal(fixture.timers.size, 0);
  assert.equal(fixture.classes.has("hidden"), false);
});

test("Console 通知支持按 tag 精准消掉已恢复的瞬断报错，不误关其他提示", () => {
  const fixture = createNoticeFixture();
  fixture.controller.show("网络连接暂时中断", "risk", { tag: "network-error" });
  fixture.controller.dismissByTag("other-tag");
  assert.equal(fixture.classes.has("hidden"), false);
  fixture.controller.dismissByTag("network-error");
  assert.equal(fixture.classes.has("hidden"), true);
});

test("Console API 将浏览器原始 Failed to fetch 转为友好中文网络错误并打标", async () => {
  const api = createConsoleApi({
    fetchImpl: async () => {
      throw new TypeError("Failed to fetch");
    },
  });

  await assert.rejects(
    () => api.requestJson("/sessions"),
    (error: Error & { isNetworkError?: boolean; code?: string }) => {
      assert.equal(error.message, "网络连接暂时中断，请检查 Gateway 或网络后重试");
      assert.equal(error.isNetworkError, true);
      assert.equal(error.code, "NETWORK_ERROR");
      return true;
    },
  );

  const enI18n = createConsoleI18n();
  enI18n.setLocale("en", { persist: false });
  assert.equal(
    enI18n.t("网络连接暂时中断，请检查 Gateway 或网络后重试"),
    "Network connection interrupted. Please check Gateway or your network and try again",
  );
});
