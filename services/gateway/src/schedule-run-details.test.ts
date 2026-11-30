import assert from "node:assert/strict";
import test from "node:test";
import { ScheduleRunDetailsService } from "./schedule-run-details.js";
import { ScheduleStore } from "./schedule-store.js";
import type { TimelineItem } from "./agent-runtime-event.js";
import type { RemoteSession } from "./session.js";

const START = "2026-10-20T04:45:00.000Z";
function fixture() {
  const store = new ScheduleStore();
  const run = store.createRun({ scheduleId: "task", plannedAt: START, now: START });
  store.updateRun(run.id, (r) => ({ ...r, status: "running", sessionId: "session", startedAt: START,
    executionTurnId: "turn", sessionStartedAt: START }));
  const items: TimelineItem[] = Array.from({ length: 110 }, (_, index) => ({ itemId: `item-${index}`, sessionId: "session", turnId: "turn",
    createdAt: START, updatedAt: START, firstSequence: index + 1, lastSequence: index + 1,
    kind: "tool-call", name: "web_search", callId: `call-${index}`, status: index === 109 ? "running" : "completed",
    detail: { type: "unknown", input: { query: "AI news", api_key: "must-not-leak" }, output: "长结果".repeat(6000) } }));
  const calls: any[] = [];
  const service = new ScheduleRunDetailsService({ store, now: () => new Date("2026-10-20T04:48:00Z"),
    getSession: () => ({ id: "session", status: "running", activeTurnId: "turn", lastUpdatedAt: START } as RemoteSession),
    listTimeline: (_id, limit, before) => { calls.push({ limit, before }); return items.filter((i) => before === undefined || i.firstSequence < before).slice(-limit); } });
  return { store, run, items, service, calls };
}

test("执行详情按序号分页，展示活动阶段、时间及脱敏的工具输入输出", () => {
  const f = fixture(); const result = f.service.get(f.run.id, { limit: 50 });
  assert.equal(result.phase, "tool_running");
  assert.equal(result.activityAgeSeconds, 180);
  assert.equal(result.entries.length, 50);
  assert.equal(result.hasMore, true);
  assert.ok(result.entries.every((e) => e.detail.length <= 4100));
  assert.doesNotMatch(JSON.stringify(result), /must-not-leak/);
  const unchanged = f.service.get(f.run.id, { limit: 50, knownRevision: result.historyRevision });
  assert.equal(unchanged.historyUnchanged, true);
  assert.equal(unchanged.entries.length, 0);
  assert.ok(JSON.stringify(unchanged).length < 3000);
  const older = f.service.get(f.run.id, { beforeSequence: result.nextBeforeSequence, limit: 1000 });
  assert.ok(older.entries.length <= 100);
  assert.ok(older.entries.every((e) => e.sequence < result.entries[0]!.sequence));
  assert.ok(f.calls.every((c) => c.limit <= 101));
});

test("只返回本轮事件，缺失会话与保留清理明确区分", () => {
  const f = fixture(); f.items.forEach((item) => { item.turnId = "other-turn"; });
  assert.equal(f.service.get(f.run.id).entries.length, 0);
  const service = new ScheduleRunDetailsService({ store: f.store, getSession: () => undefined, listTimeline: () => [] });
  assert.equal(service.get(f.run.id).historyState, "session_missing");
  f.store.updateRun(f.run.id, (r) => ({ ...r, status: "failed", finishedAt: START }));
  assert.equal(service.get(f.run.id).historyState, "session_removed");
});

test("通知重试与分段单独展示，不输出正文和渠道凭据", () => {
  const f = fixture(); f.store.updateRun(f.run.id, (r) => ({ ...r, status: "succeeded", finishedAt: START }));
  f.store.saveChannel({ id: "wx", type: "ilink", name: "微信", enabled: true, status: "connected",
    token: "channel-secret", createdAt: START, updatedAt: START });
  f.store.enqueueNotification({ scheduleRunId: f.run.id, scheduleId: "task", channelId: "wx", title: "通知", summary: "summary", content: "private-body", now: START });
  const out = f.store.listOutbox().items[0]!;
  f.store.updateOutbox(out.id, (r) => ({ ...r, status: "failed", attemptCount: 2, errorCode: "ilink_network_error",
    deliveryProgress: { fingerprint: "private-fingerprint", chunkCount: 4, nextChunk: 2 } }));
  const result = f.service.get(f.run.id);
  assert.equal(result.phase, "notification_retry");
  assert.equal(result.notifications[0]?.attemptCount, 2);
  assert.equal(result.notifications[0]?.completedChunks, 2);
  assert.equal(result.refresh, true);
  assert.doesNotMatch(JSON.stringify(result), /private-body|channel-secret|private-fingerprint/);
});

test("通知队列历史清理后仍显示运行记录中的投递结论", () => {
  const f = fixture();
  f.store.updateRun(f.run.id, (r) => ({ ...r, status: "succeeded", finishedAt: START,
    notificationResults: [{ channelId: "retained", status: "delivered", deliveredAt: START }] }));
  const result = f.service.get(f.run.id);
  assert.equal(result.notifications[0]?.status, "delivered");
  assert.equal(result.notifications[0]?.historyOnly, true);
  assert.equal(result.refresh, false);
  assert.equal(result.currentTool, undefined);
});

test("详情独立提供本次完整结果，旧页和无新日志刷新仍保留结果入口", () => {
  const f = fixture();
  f.store.updateRun(f.run.id, (r) => ({ ...r, status: "succeeded", finishedAt: START, resultSummary: "摘要" }));
  const full = "新闻正文\n\n".repeat(900);
  const service = new ScheduleRunDetailsService({ store: f.store, getSession: () => undefined,
    readRunOutput: () => ({ content: full, truncated: false }) });
  const response = service.get(f.run.id, { beforeSequence: 30 });
  assert.equal(response.result.content, full);
  assert.equal(response.result.source, "output");
  assert.equal(response.historyState, "session_removed");
  const unchanged = service.get(f.run.id, { knownResultRevision: response.result.revision });
  assert.equal(unchanged.result.unchanged, true);
  assert.equal(unchanged.result.content, undefined);
  assert.ok(JSON.stringify(unchanged).length < 3000);
});

test("失败诊断独立于历史分页与通知，旧运行读取本轮错误但不猜零次搜索", () => {
  const f = fixture();
  f.store.updateRun(f.run.id, (run) => ({ ...run, status: "failed", errorCode: "schedule_session_failed", finishedAt: START }));
  f.items.splice(109, 1, { itemId: "failure", sessionId: "session", turnId: "turn", createdAt: START, updatedAt: START,
    firstSequence: 110, lastSequence: 110, kind: "error", code: "assistant_empty_response", message: '模型未返回回复内容 {"token":"private-value"}' });
  const older = f.service.get(f.run.id, { beforeSequence: 20, limit: 5 });
  assert.equal(older.failure?.code, "assistant_empty_response");
  assert.match(older.failure!.message, /模型未返回回复内容/);
  assert.doesNotMatch(JSON.stringify(older), /private-value/);
  assert.equal(older.search.state, "observed"); assert.equal(older.search.complete, false);
  f.items.splice(0, 109);
  const zero = f.service.get(f.run.id);
  assert.equal(zero.search.state, "unknown");
  f.items[0]!.turnId = "other";
  assert.equal(f.service.get(f.run.id).failure, undefined);
});

test("新执行保留精确检索计数和具体错误，会话清理及其他轮次不影响", () => {
  const f = fixture();
  const result = { turnId: "turn", searchRequired: true, webAllowed: true, searchCount: 3, searchSuccessCount: 2,
    reusedSearchCount: 0, modelRequests: 4, emptyRetries: 1, searchCorrections: 0,
    error: { code: "assistant_empty_response", message: "模型未返回回复内容，已尝试恢复一次。" } };
  f.store.updateRun(f.run.id, (run) => ({ ...run, status: "failed", assistantResult: result, finishedAt: START }));
  const removed = new ScheduleRunDetailsService({ store: f.store, getSession: () => undefined }).get(f.run.id);
  assert.equal(removed.search.state, "searched"); assert.equal(removed.search.count, 3);
  assert.equal(removed.failure?.code, result.error.code);
  assert.equal("assistantResult" in removed.run, false);
  f.store.updateRun(f.run.id, (run) => ({ ...run, assistantResult: { ...result, turnId: "other" } }));
  const unrelated = new ScheduleRunDetailsService({ store: f.store, getSession: () => undefined }).get(f.run.id);
  assert.equal(unrelated.failure, undefined); assert.equal(unrelated.search.state, "unknown");
  f.store.updateRun(f.run.id, (run) => ({ ...run, status: "succeeded", assistantResult: result }));
  assert.equal(f.service.get(f.run.id).failure, undefined);
});
