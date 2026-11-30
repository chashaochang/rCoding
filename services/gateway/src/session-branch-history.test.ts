import assert from "node:assert/strict";
import test from "node:test";
import { SessionHistoryStore } from "./session-history.js";
import type { ServerMessage } from "./protocol.js";
import { copyBranchHistory } from "./session-branch-history.js";

const output = (turnId: string, eventType: string, text = "内容"): ServerMessage => ({
  type: "session-output", sessionId: "source", timestamp: "2026-10-14T00:00:01.000Z",
  payload: { sessionId: "source", stream: "event", eventType,
    jsonPayload: { turnId, turn: { id: turnId, status: "completed" }, item: { type: "agentMessage", text } } },
});

test("历史快照精确截止轮次，保留附件且不复制审批和用量", async () => {
  const history = new SessionHistoryStore();
  history.append("source", { type: "session-user-input", sessionId: "source", timestamp: "2026-10-14T00:00:00Z",
    payload: { sessionId: "source", prompt: "第一问", attachments: [{ originalName: "a.png", relativePath: ".rcodex/attachments/a.png" }] as never } });
  history.append("source", output("turn-1", "item/completed"));
  history.append("source", output("turn-1", "thread/tokenUsage/updated"));
  history.append("source", output("turn-1", "turn/completed"));
  history.append("source", output("turn-2", "item/completed", "不能继承"));
  const result = await copyBranchHistory(history, "source", "branch", "turn-1");
  const events = history.listRecentEntries("branch", 100).map((entry) => entry.message);
  assert.equal(result.latestPrompt, "第一问");
  assert.equal(events.length, 3);
  assert.ok(events.every((event) => event.sessionId === "branch"));
  assert.equal((events[0]!.payload as { attachments: unknown[] }).attachments.length, 1);
  assert.ok(!JSON.stringify(events).includes("不能继承"));
  history.delete("source");
  assert.equal(history.listRecentEntries("branch", 100).length, 3);
});

test("找不到完整截止轮次时失败并清理历史，不允许部分上下文冒充成功", async () => {
  const history = new SessionHistoryStore();
  history.append("source", output("running", "item/completed"));
  await assert.rejects(copyBranchHistory(history, "source", "branch", "running"), /历史/);
  assert.equal(history.listRecentEntries("branch", 100).length, 0);
});

test("历史扫描上限明确失败，不静默截断", async () => {
  const history = new SessionHistoryStore();
  history.append("source", output("one", "item/completed"));
  history.append("source", output("one", "turn/completed"));
  await assert.rejects(copyBranchHistory(history, "source", "branch", "one", { maxEntries: 1 }), /过大/);
  assert.equal(history.listRecentEntries("branch", 100).length, 0);
});

test("重启丢失最终输出及完成通知时，从原生轮次补齐且不混入后续提问", async () => {
  const history = new SessionHistoryStore();
  const question: ServerMessage = { type: "session-user-input", sessionId: "source", timestamp: "2026-10-14T00:00:00.000Z",
    payload: { sessionId: "source", prompt: "原问题", attachments: [{ originalName: "a.png" }] as never } };
  history.append("source", question);
  const existing = output("turn-1", "item/completed", "过程消息");
  (existing.payload as any).jsonPayload.item.id = "existing";
  history.append("source", existing);
  history.append("source", { ...question, timestamp: "2026-10-14T00:00:03.000Z", payload: { sessionId: "source", prompt: "后续问题不能继承" } });
  history.append("source", { ...output("turn-2", "item/completed", "后续回复不能继承"), timestamp: "2026-10-14T00:00:04.000Z" });
  let recoveries = 0;
  const result = await copyBranchHistory(history, "source", "branch", "turn-1", {
    recoverTurn: async (completedItemIds: ReadonlySet<string>) => {
      recoveries++;
      assert.deepEqual([...completedItemIds], ["existing"]);
      return [
        { ...output("turn-1", "item/completed", "丢失的最终回复"), timestamp: "2026-10-14T00:00:02.000Z" },
        { ...output("turn-1", "turn/completed"), timestamp: "2026-10-14T00:00:03.000Z" },
      ];
    },
  });
  const entries = history.listRecentEntries("branch", 100);
  assert.equal(recoveries, 1);
  assert.equal(result.latestPrompt, "原问题");
  assert.equal(entries.length, 4);
  assert.match(JSON.stringify(entries), /丢失的最终回复/);
  assert.match(JSON.stringify(entries), /a.png/);
  assert.doesNotMatch(JSON.stringify(entries), /不能继承/);
  assert.equal(history.listRecentEntries("source", 100).length, 4);
});

test("完整历史不请求原生补齐，超限和未知轮次不尝试绕过校验", async () => {
  const history = new SessionHistoryStore();
  history.append("source", output("turn-1", "turn/completed"));
  let calls = 0;
  const options = { recoverTurn: async () => { calls++; return []; } };
  await copyBranchHistory(history, "source", "branch", "turn-1", options);
  await assert.rejects(copyBranchHistory(history, "source", "missing", "unknown", options));
  await assert.rejects(copyBranchHistory(history, "source", "large", "turn-1", { ...options, maxBytes: 1 }));
  assert.equal(calls, 0);
});

test("补齐失败或仍无完成记录时清理副本，原聊天不受影响", async () => {
  const history = new SessionHistoryStore();
  history.append("source", output("turn-1", "item/completed"));
  for (const recoverTurn of [async () => { throw new Error("原生读取失败"); }, async () => []]) {
    await assert.rejects(copyBranchHistory(history, "source", "branch", "turn-1", { recoverTurn }));
    assert.equal(history.listRecentEntries("branch", 100).length, 0);
    assert.equal(history.listRecentEntries("source", 100).length, 1);
  }
});
