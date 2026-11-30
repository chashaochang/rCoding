import test from "node:test";
import assert from "node:assert/strict";
import { ClaudeContextUsageObserver, extractClaudeContextWindow } from "./claude-context-usage.js";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("Claude 窗口按当前主模型读取，不取子模型或固定 200K", () => {
  const message = { modelUsage: {
    "claude-small": { contextWindow: 200_000 },
    "provider/opus": { canonicalModel: "claude-opus", contextWindow: 1_000_000 },
  } };
  assert.equal(extractClaudeContextWindow(message, "provider/opus"), 1_000_000);
  assert.equal(extractClaudeContextWindow(message, "claude-opus"), 1_000_000);
  assert.equal(extractClaudeContextWindow(message, "unknown"), undefined);
  assert.equal(extractClaudeContextWindow({ modelUsage: { contextWindow: 200_000 } }), undefined);
});

test("Claude 当前上下文使用 SDK summary，忽略整轮累计与缓存字段", async () => {
  const calls: unknown[] = [], updates: unknown[] = [];
  const observer = new ClaudeContextUsageObserver(async (options) => {
    calls.push(options);
    return { totalTokens: 45_834, rawMaxTokens: 1_000_000, maxTokens: 980_000 };
  }, (usage) => updates.push(usage), 0);
  observer.observe({ type: "assistant", message: { id: "api-1", usage: {
    input_tokens: 3_606_563, cache_read_input_tokens: 3_590_685, output_tokens: 6_016,
  } } }, "turn-1");
  await tick();
  assert.deepEqual(calls, [{ detail: "summary" }]);
  assert.deepEqual(updates, [{ usedTokens: 45_834, modelContextWindow: 1_000_000 }]);
  observer.dispose();
});

test("Claude 同一 API 的多个内容块与子 Agent 不重复触发查询", async () => {
  let calls = 0;
  const observer = new ClaudeContextUsageObserver(async () => {
    calls++; return { totalTokens: 500, rawMaxTokens: 200_000 };
  }, () => {}, 0);
  observer.observe({ type: "assistant", agent_id: "child", message: { id: "child" } }, "turn-1");
  observer.observe({ type: "assistant", parent_tool_use_id: "task", message: { id: "child2" } }, "turn-1");
  observer.observe({ type: "assistant", message: { id: "api-1" } }, "turn-1");
  await tick();
  observer.observe({ type: "assistant", message: { id: "api-1" } }, "turn-1");
  await tick();
  assert.equal(calls, 1);
  observer.dispose();
});

test("Claude 压缩立即使用 post_tokens，随后用原生快照校准", async () => {
  const updates: number[] = [];
  let used = 160_000;
  const observer = new ClaudeContextUsageObserver(async () => ({ totalTokens: used, rawMaxTokens: 200_000 }),
    (usage) => updates.push(usage.usedTokens), 0);
  observer.observe({ type: "assistant", message: { id: "api-1" } }, "turn-1");
  await tick();
  used = 18_219;
  observer.observe({ type: "system", subtype: "compact_boundary", compact_metadata: { post_tokens: 18_219 } }, "turn-1");
  assert.deepEqual(updates, [160_000, 18_219]);
  await tick();
  assert.equal(observer.latest?.usedTokens, 18_219);
  observer.dispose();
});

test("Claude 查询至多一个在途，换轮和销毁后丢弃迟到结果", async () => {
  let resolve!: (value: unknown) => void;
  let calls = 0;
  const updates: unknown[] = [];
  const observer = new ClaudeContextUsageObserver(() => {
    calls++; return new Promise((done) => { resolve = done; });
  }, (usage) => updates.push(usage), 0);
  observer.observe({ type: "assistant", message: { id: "api-1" } }, "turn-1");
  await tick();
  for (let i = 2; i < 100; i++) observer.observe({ type: "assistant", message: { id: `api-${i}` } }, "turn-1");
  assert.equal(calls, 1);
  observer.resetTurn();
  resolve({ totalTokens: 999, rawMaxTokens: 200_000 });
  await tick();
  assert.deepEqual(updates, []);
  observer.observe({ type: "assistant", message: { id: "new-api" } }, "turn-2");
  await tick();
  observer.dispose();
  resolve({ totalTokens: 888, rawMaxTokens: 200_000 });
  await tick();
  assert.deepEqual(updates, []);
});

test("压缩前已发出的查询不能覆盖压缩后的占用", async () => {
  let resolve!: (value: unknown) => void;
  let calls = 0;
  const values: number[] = [];
  const observer = new ClaudeContextUsageObserver(() => {
    calls++;
    return calls === 1 ? new Promise((done) => { resolve = done; })
      : Promise.resolve({ totalTokens: 18_219, rawMaxTokens: 1_000_000 });
  }, (value) => values.push(value.usedTokens), 0);
  observer.observe({ type: "assistant", message: { id: "before-compact" } }, "turn");
  await tick();
  observer.observe({ type: "system", subtype: "compact_boundary", compact_metadata: { post_tokens: 18_219 } }, "turn");
  resolve({ totalTokens: 968_805, rawMaxTokens: 1_000_000 });
  await tick();
  assert.deepEqual(values, [18_219, 18_219]);
  observer.dispose();
});

test("Claude 无查询能力或无效快照时不编造上下文", async () => {
  const updates: unknown[] = [];
  const observer = new ClaudeContextUsageObserver(async () => ({ totalTokens: NaN, rawMaxTokens: 200_000 }),
    (usage) => updates.push(usage), 0);
  observer.observe({ type: "result", usage: { input_tokens: 9_999_999 } }, "turn-1");
  await tick();
  assert.equal(observer.latest, undefined);
  assert.deepEqual(updates, []);
  observer.dispose();
  const unavailable = new ClaudeContextUsageObserver(undefined, () => assert.fail("应保持未知"));
  unavailable.observe({ type: "assistant", message: { id: "api" } }, "turn-1");
  unavailable.dispose();
});
