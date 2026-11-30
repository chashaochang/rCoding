import assert from "node:assert/strict";
import test from "node:test";

import {
  ConsoleReadinessError,
  waitForConsoleReady,
} from "../src/console-readiness.js";

test("Console 就绪检测等待主模块写入 DOM 标记", async () => {
  const values = [false, false, true];
  let now = 0;
  const webContents = {
    isDestroyed: () => false,
    executeJavaScript: async () => values.shift(),
  };

  const result = await waitForConsoleReady(webContents, {
    timeoutMs: 100,
    pollIntervalMs: 10,
    now: () => now,
    delay: async (milliseconds) => { now += milliseconds; },
  });

  assert.equal(result, true);
  assert.equal(now, 20);
});

test("Console 就绪标记超时后返回稳定错误", async () => {
  let now = 0;
  const webContents = {
    isDestroyed: () => false,
    executeJavaScript: async () => false,
  };

  await assert.rejects(
    () => waitForConsoleReady(webContents, {
      timeoutMs: 20,
      pollIntervalMs: 10,
      now: () => now,
      delay: async (milliseconds) => { now += milliseconds; },
    }),
    (error) => error instanceof ConsoleReadinessError
      && error.code === "console_not_ready",
  );
});
