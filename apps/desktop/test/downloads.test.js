import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { installDownloadFailureHandler } from "../src/downloads.js";

test("下载成功不提示，失败或取消只返回非敏感信息", async () => {
  const session = new EventEmitter();
  const messages = [];
  installDownloadFailureHandler(session, {
    notifyFailure: async (message) => messages.push(message),
  });

  const completed = new EventEmitter();
  session.emit("will-download", {}, completed, {});
  completed.emit("done", {}, "completed");

  const failed = new EventEmitter();
  failed.getURL = () => "https://gateway.example.com/export?token=secret";
  session.emit("will-download", {}, failed, {});
  failed.emit("done", {}, "interrupted");

  const cancelled = new EventEmitter();
  session.emit("will-download", {}, cancelled, {});
  cancelled.emit("done", {}, "cancelled");
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(messages, ["下载失败，请重试。", "下载已取消。"]);
  assert.equal(messages.join(" ").includes("gateway.example.com"), false);
  assert.equal(messages.join(" ").includes("secret"), false);
});
