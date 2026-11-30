import assert from "node:assert/strict";
import test from "node:test";
import { SessionTokenUsageRecovery, SessionTokenUsageRecoveryBusyError } from "./session-token-usage-recovery.js";
import { SessionTokenUsageStore, type SessionTokenUsageSnapshot } from "./session-token-usage.js";
import type { SessionTimelineEntry } from "./session-history.js";

const usage = (total: number): SessionTimelineEntry => ({ message: {
  type: "session-output", sessionId: "s", timestamp: "2026-11-18T00:00:00Z",
  payload: { sessionId: "s", stream: "stdout", eventType: "thread/tokenUsage/updated",
    jsonPayload: { tokenUsage: { total: { totalTokens: total, inputTokens: total, outputTokens: 0 }, last: { totalTokens: total } } } },
} });

test("并发冷恢复只读一次，实时快照优先于迟到的磁盘恢复", async () => {
  const store = new SessionTokenUsageStore();
  let complete!: (entries: SessionTimelineEntry[]) => void;
  let loads = 0, saves = 0;
  const recovery = new SessionTokenUsageRecovery({ store,
    load: () => { loads++; return new Promise((r) => { complete = r; }); },
    onRecovered: () => { saves++; },
  });
  const a = recovery.get("s"), b = recovery.get("s");
  assert.equal(loads, 1);
  store.recordTimelineEntry(usage(500));
  complete([usage(100)]);
  assert.equal((await a)?.totalTokens, 500);
  assert.equal((await b)?.totalTokens, 500);
  assert.equal(saves, 0);
});

test("恢复成功写回缓存；空结果短缓存有上限且实时用量立即可见", async () => {
  const store = new SessionTokenUsageStore();
  let now = 0, loads = 0, saves = 0;
  const recovery = new SessionTokenUsageRecovery({ store,
    load: async (id) => { loads++; return id === "s" ? [usage(100)] : []; },
    onRecovered: () => { saves++; }, now: () => now,
    maxEmptySessions: 2, emptyTtlMs: 5000,
  });
  assert.equal((await recovery.get("s"))?.totalTokens, 100);
  assert.equal((await recovery.get("s"))?.totalTokens, 100);
  assert.equal(loads, 1); assert.equal(saves, 1);
  await recovery.get("a"); await recovery.get("a"); assert.equal(loads, 2);
  await recovery.get("b"); await recovery.get("c"); await recovery.get("a");
  assert.equal(loads, 5, "空结果淘汰最早条目");
  now = 5001; await recovery.get("a"); assert.equal(loads, 6);
  store.upsertSession("a", store.getSession("s") as SessionTokenUsageSnapshot);
  assert.equal((await recovery.get("a"))?.totalTokens, 100); assert.equal(loads, 6);
});

test("读取失败不缓存且允许重试，删除会话后不恢复旧用量", async () => {
  const store = new SessionTokenUsageStore();
  let calls = 0, exists = true;
  const recovery = new SessionTokenUsageRecovery({ store,
    load: async () => { if (++calls === 1) throw new Error("read failed"); exists = false; return [usage(100)]; },
    isSessionPresent: () => exists,
    onRecovered: () => assert.fail("已删除会话不能保存"),
  });
  await assert.rejects(recovery.get("s"), /read failed/);
  assert.equal(await recovery.get("s"), undefined);
  assert.equal(store.getSession("s"), undefined); assert.equal(calls, 2);
});

test("跨会话冷扫描最多四个，忙时不排队，同会话仍可复用", async () => {
  const completions: Array<(entries: SessionTimelineEntry[]) => void> = [];
  const recovery = new SessionTokenUsageRecovery({ store: new SessionTokenUsageStore(),
    load: () => new Promise((resolve) => completions.push(resolve)), onRecovered: () => {},
  });
  const active = ["a", "b", "c", "d"].map((id) => recovery.get(id));
  const reused = recovery.get("a");
  await assert.rejects(recovery.get("e"), SessionTokenUsageRecoveryBusyError);
  assert.equal(completions.length, 4);
  completions.forEach((resolve) => resolve([]));
  await Promise.all([...active, reused]);
  const next = recovery.get("e");
  completions.at(-1)!([]);
  assert.equal(await next, undefined);
});
