// 仅合成内存数据；不读取历史归档、不调用 Provider、不写真实会话。
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { sessionMessageViews } from "../src/console-assets/console-utils.js";
import { InputRequestStore } from "../src/input-request-store.ts";
import { SessionInputService } from "../src/session-input-service.ts";
import { parseAsyncQuestions } from "../src/structured-input.ts";

const session = { id: "bench", threadId: "bench-thread", status: "completed" };
const store = new InputRequestStore();
const service = new SessionInputService(store, { getSession: () => session,
  respond: async () => {}, sendAnswer: async () => {}, onChanged: () => {}, onRpcCompleted: () => {} });
const entries = Array.from({ length: 10000 }, (_, i) => ({ message: {
  type: "session-output", timestamp: "2026-10-16T00:00:00Z", sessionId: session.id,
  payload: { eventType: "item/completed", jsonPayload: { threadId: session.threadId, turnId: "turn-" + i,
    item: { type: "agentMessage", id: "message-" + i, text: "合成历史正文 " + i,
      ...(i % 200 === 0 ? { delivery: "async", questions: [{ title: "使用平台", options: ["电脑", "手机"] }] } : {}) } } },
} }));
const start = performance.now();
const pages = [];
for (let i = 0; i < entries.length; i += 200) pages.push(...service.decorateHistory(session.id, entries.slice(i, i + 200)));
const historyMs = performance.now() - start;
const projectionStart = performance.now();
const views = sessionMessageViews(pages);
const projectionMs = performance.now() - projectionStart;
assert.equal(views.length, 10000);
assert.equal(views.filter((v) => v.kind === "input-request").length, 50);
assert.equal(store.listBySession(session.id).length, 50);
service.decorateHistory(session.id, pages.slice(-200));
assert.equal(store.listBySession(session.id).length, 50);
const maxQuestions = { delivery: "async", questions: Array.from({length:32}, (_, i) => ({title:"问题"+i,
  options:Array.from({length:64}, (_, j) => "选项"+j)})) };
assert.equal(parseAsyncQuestions(maxQuestions)?.length, 32);
assert.equal(parseAsyncQuestions({...maxQuestions, questions:[...maxQuestions.questions, {title:"超限"}]}), undefined);
assert.equal(parseAsyncQuestions({delivery:"async",questions:[{title:"x".repeat(128*1024)}]}), undefined);
console.log(JSON.stringify({events:entries.length, pageSize:200, questions:50, views:views.length,
  historyMs:+historyMs.toFixed(2), projectionMs:+projectionMs.toFixed(2), maxQuestionBytes:Buffer.byteLength(JSON.stringify(maxQuestions)),
  rssMiB: +(process.memoryUsage().rss/1024/1024).toFixed(1), duplicateRequests:0}));
