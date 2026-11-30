import assert from "node:assert/strict";
import test from "node:test";
import { createMarkdownController } from "./console-assets/console-markdown.js";

test("流水与卷轴同时加载同图仅发一次认证读取，随后命中 Blob 缓存", async () => {
  let calls = 0;
  const controller = createMarkdownController({ state: {}, selectedSession: () => ({ id: "dedupe" }),
    requestBlob: async () => { calls += 1; return new Blob(["image"]); } });
  const [a, b] = await Promise.all([controller.loadSessionImage("dedupe", { path: "a.png" }), controller.loadSessionImage("dedupe", { path: "a.png" })]);
  assert.equal(calls, 1); assert.equal(a, b);
  await controller.loadSessionImage("dedupe", { path: "a.png" });
  assert.equal(calls, 1);
});
test("不同图片共享三个并发槽位，取消一个入口不会取消另一个入口", async () => {
  let active = 0, peak = 0;
  const controller = createMarkdownController({ state: {}, selectedSession: () => ({ id: "queue" }),
    requestBlob: async () => { active += 1; peak = Math.max(active, peak);
      await new Promise((resolve) => setTimeout(resolve, 3)); active -= 1; return new Blob(["image"]); } });
  const abort = new AbortController();
  const cancelled = controller.loadSessionImage("queue", { path: "shared.png" }, abort.signal);
  const retained = controller.loadSessionImage("queue", { path: "shared.png" });
  abort.abort();
  await assert.rejects(cancelled, { name: "AbortError" }); await retained;
  await Promise.all(Array.from({ length: 12 }, (_, i) => controller.loadSessionImage("queue", { path: `${i}.png` })));
  assert.equal(peak, 3);
});
test("会话切换期间旧响应不进入当前会话，未启动的旧请求不继续读取", async () => {
  let current = "old-image", calls = 0;
  const controller = createMarkdownController({ state: {}, selectedSession: () => ({ id: current }),
    requestBlob: async () => { calls += 1; await new Promise((resolve) => setTimeout(resolve, 5)); return new Blob(["old"]); } });
  const tasks = Array.from({ length: 8 }, (_, i) => controller.loadSessionImage("old-image", { path: `old-${i}.png` }));
  current = "new-image";
  const results = await Promise.allSettled(tasks);
  assert.ok(results.every((item) => item.status === "rejected"));
  assert.equal(calls, 0);
});
