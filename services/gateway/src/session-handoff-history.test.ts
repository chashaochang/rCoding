import assert from "node:assert/strict";
import test from "node:test";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import { readHandoffHistory } from "./session-handoff-history.js";

const source = { id: "source", provider: "codex" } as RemoteSession;
const entry = (type: string, payload: Record<string, unknown>): SessionTimelineEntry => ({
  message: { type, timestamp: "2026-11-19T00:00:00Z", sessionId: "source", payload: { sessionId: "source", ...payload } },
} as SessionTimelineEntry);
const user = (prompt: string) => entry("session-user-input", { prompt, attachments: [{ absolutePath: "不传附件" }] });
const output = (turnId: string, eventType: string, item: unknown = {}) => entry("session-output", {
  eventType, jsonPayload: { turnId, turn: { id: turnId, status: "completed" }, item },
});
const reply = (id: string, text: string) => output(id, "item/completed", { type: "agentMessage", text });
async function* stream(...events: SessionTimelineEntry[]) { yield* events; }

test("固定历史轮次，下一轮提问提前到达也不越界，凭据/非公开事件不进入交接", async () => {
  const result = await readHandoffHistory(stream(user("保持接口稳定 password=do-not-send"), reply("a", "已检查"),
    output("a", "item/completed", { type: "reasoning", text: "不传推理" }), user("不传下一问"),
    output("a", "turn/completed"), reply("b", "另一个答案")), source, "a");
  assert.equal(result.turnId, "a");
  assert.match(result.text, /保持接口稳定/);
  assert.match(result.text, /已检查/);
  assert.doesNotMatch(result.text, /do-not-send|不传|另一个/);
});

test("旧 Claude 无原生 fork 或 turn/completed：按主回复坐标和成功终态选择最近完成轮次", async () => {
  const result = await readHandoffHistory(stream(user("分析报错"), reply("cc1", "还有真机没测"),
    entry("session-finished", { status: "completed" }), user("还在执行"), reply("cc2", "半截输出")),
  { ...source, provider: "claude-code" });
  assert.equal(result.turnId, "cc1");
  assert.doesNotMatch(result.text, /半截|还在执行/);
  await assert.rejects(readHandoffHistory(stream(user("问题"), reply("cc2", "半截")), source, "cc2"), /完成|历史/);
});

test("千轮万事件只保留有界的可读上下文，留下预算提示和首尾需求", async (t) => {
  async function* many() {
    for (let i = 0; i < 1000; i++) {
      yield user(`需求-${i}`);
      for (let j = 0; j < 7; j++) yield output(`t${i}`, "item/agentMessage/delta");
      yield reply(`t${i}`, `回复-${i} ${"记录".repeat(60)}`);
      yield output(`t${i}`, "turn/completed");
    }
  }
  const start = performance.now();
  const result = await readHandoffHistory(many(), source, "t999");
  assert.match(result.text, /需求-0/);
  assert.match(result.text, /回复-999/);
  assert.match(result.text, /省略/);
  assert.ok(result.text.length <= 24576);
  t.diagnostic(`1000 轮/10000 事件：${Math.round(performance.now() - start)} ms，输入 ${result.text.length} 字符`);
});

test("无坐标 Codex 终态不猜轮次，带匹配轮次的终态快照才足以交接", async () => {
  const events = [user("先核对"), reply("a", "已核对"), entry("session-output", {
    eventType: "turn/completed", jsonPayload: {},
  }), entry("session-finished", { status: "completed", session: { lastCompletedTurnId: "other" } })];
  await assert.rejects(readHandoffHistory(stream(...events), source, "a"), { code: "branch_history_unavailable" });
  const result = await readHandoffHistory(stream(...events, entry("session-finished", {
    status: "completed", session: { lastCompletedTurnId: "a" },
  })), source, "a");
  assert.match(result.text, /已核对/);
});
