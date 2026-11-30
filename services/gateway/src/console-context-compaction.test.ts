import assert from "node:assert/strict";
import test from "node:test";
import { sessionMessageViews } from "./console-assets/console-utils.js";
import { agentTimelineItemView } from "./console-assets/console-agent-timeline.js";
import { localizeSessionEventSummary } from "./console-assets/console-session-event-i18n.js";
import { createConsoleI18n } from "./console-assets/console-i18n.js";
import { sessionEventTone } from "./console-assets/console-session-event-tone.js";
import { filterServerMessageForClient } from "./event-payload-filter.js";
import type { ServerMessage } from "./protocol.js";
import { localizeSessionEventDetailBody } from "./console-assets/console-session-event-i18n.js";

const advisory = "Heads up: Long threads and multiple compactions can cause the model to be less accurate. Start a new thread when possible to keep threads small and targeted.";
function output(eventType: string, data: Record<string, unknown>, second = 0) {
  return { type: "session-output", sessionId: "s", timestamp: `2026-10-22T04:00:0${second}Z`,
    payload: { eventType, jsonPayload: { threadId: "th", turnId: "turn", ...data } } };
}
const start = output("item/started", { item: { id: "compact", type: "contextCompaction" } });
const done = output("item/completed", { item: { id: "compact", type: "contextCompaction" } }, 2);

test("压缩开始可见，完成原位更新，伴随长警告进入详情且重复开始不倒退", () => {
  const running = sessionMessageViews([start]);
  assert.equal(running[0]?.text, "正在压缩上下文…");
  const views = sessionMessageViews([start, done, output("warning", { message: advisory }, 3),
    { ...start, timestamp: "2026-10-22T04:00:04Z" }]);
  assert.equal(views.length, 1);
  assert.equal(views[0].text, "上下文已压缩");
  assert.equal(views[0].timestamp, start.timestamp);
  assert.ok(views[0].details.some((d: any) => d.body.includes("准确性")));
  assert.equal(views[0].compactionStatus, "completed");
});

test("旧历史只有完成事件也能展示，自动与手动来源不混淆", () => {
  assert.equal(sessionMessageViews([done])[0]?.text, "上下文已压缩");
  for (const [trigger, text] of [["auto", "上下文已自动压缩"], ["manual", "上下文已压缩"]]) {
    const view = agentTimelineItemView({ itemId: "c", kind: "compaction", status: "completed",
      trigger, summary: "上下文已压缩：180000 tokens → 40000 tokens" });
    assert.equal(view?.text, text);
    assert.ok(view?.details.some((d: any) => d.body.includes("180000")));
  }
});

test("独立警告不伪装压缩完成，其他错误原样保留", () => {
  const warning = sessionMessageViews([output("warning", { message: advisory })])[0];
  assert.equal(warning.text, "对话较长，回答准确性可能下降");
  assert.equal(sessionMessageViews([output("error", { message: advisory })])[0].text, advisory);
  assert.equal(sessionMessageViews([output("warning", { message: "rate limit" })])[0].text, "rate limit");
});

test("未收到完成的压缩在轮次结束时中断，错误只对明确失败标红", () => {
  const views = sessionMessageViews([start, output("turn/completed", { turn: { id: "turn", status: "failed" } }, 3)]);
  assert.equal(views[0].text, "上下文压缩已中断");
  assert.notEqual(views[0].tone, "danger");
  const failed = agentTimelineItemView({ itemId: "c", kind: "compaction", status: "failed", error: "upstream timeout", summary: "failure" });
  assert.equal(failed?.text, "上下文压缩失败");
  assert.equal(failed?.tone, "danger");
  assert.equal(sessionEventTone(failed, "event"), "error");
  assert.ok(failed?.details.some((d: any) => d.body === "upstream timeout"));
});

test("英文压缩摘要只翻译产品状态", () => {
  const view = agentTimelineItemView({ itemId: "c", kind: "compaction", status: "completed", trigger: "auto", summary: "" });
  const i18n = createConsoleI18n({ location: { origin: "https://example.test" }, localStorage: { getItem: () => "en", setItem() {} } });
  assert.equal(localizeSessionEventSummary(view, i18n), "Context automatically compacted");
  assert.match(localizeSessionEventDetailBody(view.details[0], i18n), /^Long conversations/);
});

test("客户端精简协议保留压缩失败与来源，过滤内部字段", () => {
  const raw = output("item/completed", { item: {
    id: "c", type: "contextCompaction", status: "failed", trigger: "auto", error: "timeout", internal: "secret prompt",
  } });
  const filtered = filterServerMessageForClient(raw as ServerMessage, { includeRaw: false });
  assert.ok(filtered);
  assert.doesNotMatch(JSON.stringify(filtered), /secret prompt/);
  const view = sessionMessageViews([filtered])[0];
  assert.equal(view.text, "上下文压缩失败");
  assert.equal(sessionEventTone(view, "event"), "error");
  assert.ok(view.details.some((d: any) => d.body === "timeout"));
});

test("下一轮不提前中断当前压缩，会话取消与迟到完成可以校正", () => {
  const nextTurn = output("turn/completed", { turnId: "another-turn" }, 1);
  assert.equal(sessionMessageViews([start, nextTurn])[0].text, "正在压缩上下文…");
  const finish = { type: "session-finished", sessionId: "s", timestamp: "2026-10-22T04:00:01Z", payload: { session: { status: "cancelled" } } };
  assert.equal(sessionMessageViews([start, finish])[0].text, "上下文压缩已中断");
  assert.equal(sessionMessageViews([start, finish, done])[0].text, "上下文已压缩");
});
