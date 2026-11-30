import assert from "node:assert/strict";
import test from "node:test";
import { recoverCodexBranchTurn } from "./session-branch-recovery.js";

const finished = { id: "target", status: "completed", completedAt: 1_800_000_010 };
const item = (id: string, type = "agentMessage", turnId = "target") => ({
  turnId, item: { id, type, text: id }, completedAtMs: 1_800_000_009_999,
});

test("原生补齐按轮次和条目分页、去重，不请求模型或恢复线程", async () => {
  const calls: Array<{ method: string; params: any; timeout: number }> = [];
  const client = { request: async (method: string, params: any, options: any) => {
    calls.push({ method, params, timeout: options.timeoutMs });
    if (method === "thread/turns/list") return params.cursor
      ? { data: [finished] } : { data: [{ id: "later", status: "inProgress" }], nextCursor: "turn-page-2" };
    assert.equal(method, "thread/items/list");
    assert.equal(params.turnId, "target");
    return params.cursor ? { data: [item("missing"), item("last")] }
      : { data: [item("question", "userMessage"), item("existing"), item("missing")], nextCursor: "item-page-2" };
  } };
  const events = await recoverCodexBranchTurn(client as never, "thread", "source", "target", new Set(["existing"]));
  assert.deepEqual(events.map((event) => (event.payload as any).jsonPayload.item?.id), ["missing", "last", undefined]);
  assert.equal((events.at(-1)!.payload as any).jsonPayload.turn.id, "target");
  assert.equal(events.at(-1)!.timestamp, new Date(finished.completedAt * 1000).toISOString());
  assert.ok(events.every((event) => event.sessionId === "source"));
  assert.equal(calls.length, 4);
  assert.ok(calls.every((call) => call.params.limit === 100 && call.timeout > 0 && call.timeout <= 60_000));
  assert.equal(calls[0]!.params.itemsView, "notLoaded");
});

test("原生未结束、轮次不存在和越界条目均不能补齐", async () => {
  for (const scenario of ["running", "missing", "wrong-item"] as const) {
    const client = { request: async (method: string) => method === "thread/turns/list"
      ? { data: scenario === "missing" ? [] : [{ ...finished, status: scenario === "running" ? "inProgress" : "completed" }] }
      : { data: [item("wrong", "agentMessage", "later")] } };
    await assert.rejects(recoverCodexBranchTurn(client as never, "thread", "source", "target", new Set()),
      (error: any) => error.code === (scenario === "running" ? "branch_turn_running" : "branch_history_unavailable"));
  }
});

test("原生补齐严格执行轮次、条目、字节、时间和循环游标边界", async () => {
  const client = { request: async (method: string) => method === "thread/turns/list"
    ? { data: [finished] } : { data: [item("one"), item("two")] } };
  for (const limits of [{ maxTurns: 0 }, { maxItems: 1 }, { maxBytes: 1 }, { timeoutMs: 0 }]) {
    await assert.rejects(recoverCodexBranchTurn(client as never, "thread", "source", "target", new Set(), limits),
      (error: any) => error.code === "branch_history_too_large");
  }
  let requests = 0;
  const loop = { request: async () => { requests++; return { data: [{ id: "other" }], nextCursor: "same" }; } };
  await assert.rejects(recoverCodexBranchTurn(loop as never, "thread", "source", "target", new Set()), /历史/);
  assert.equal(requests, 2);
});
