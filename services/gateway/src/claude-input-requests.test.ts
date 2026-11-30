import assert from "node:assert/strict";
import test from "node:test";
import { ClaudeInputRequests, parseClaudeQuestions } from "./claude-input-requests.js";
import { InputRequestStore } from "./input-request-store.js";
import { SessionInputService } from "./session-input-service.js";
import { ClaudeCodeRuntimeClient, type ClaudeRuntimeEvent } from "./claude-code-runtime-client.js";
import { loadGatewayConfig } from "./config.js";
import type { CanUseTool } from "@anthropic-ai/claude-agent-sdk";

const input = { questions: [{ header: "平台", question: "选择平台？", multiSelect: true,
  options: [{ label: "手机", description: "移动端" }, { label: "电脑", description: "桌面端" }] }] };
function harness() {
  const runtime = new ClaudeInputRequests();
  const store = new InputRequestStore();
  const session = { id: "s", threadId: "p", activeTurnId: "t", status: "running" };
  let resumed = 0;
  const service = new SessionInputService(store, {
    getSession: () => session, respond: async () => { assert.fail("不能走 Codex RPC"); },
    respondClaude: (r, a, s, c) => runtime.answer(r.sessionId, r.turnId, String(r.backendRequestId), a, s, c),
    sendAnswer: async () => assert.fail("不能新发一轮"), onChanged: () => {}, onRpcCompleted: () => { resumed++; },
  });
  const abort = new AbortController();
  const promise = runtime.wait("s", "t", input, abort.signal,
    (id, questions) => service.receiveRpc("s", id, { threadId: "p", turnId: "t", questions }, "claude-tool"),
    (id) => service.resolveNative("s", id));
  const request = store.listBySession("s")[0];
  return { runtime, store, session, service, abort, promise, request, resumed: () => resumed };
}

test("Claude 多选经公共服务回传原问题，提交幂等且解除等待", async () => {
  const h = harness();
  const result = await h.service.submit("s", h.request.id, { q1: ["手机", "电脑", "其他设备"] }, { submissionId: "a" });
  assert.equal(result.status, "submitted");
  assert.equal(h.resumed(), 1);
  assert.deepEqual(await h.promise, { behavior: "allow", updatedInput: { ...input, answers: { "选择平台？": ["手机", "电脑", "其他设备"] } } });
  assert.equal((await h.service.submit("s", h.request.id, { q1: ["手机", "电脑", "其他设备"] }, { submissionId: "a" })).status, "submitted");
  assert.equal(h.resumed(), 1);
  await assert.rejects(h.service.submit("s", h.request.id, {}, { cancel: true }));
});

test("Claude 取消不伪造答案，重复取消幂等", async () => {
  const h = harness();
  assert.equal((await h.service.submit("s", h.request.id, {}, { cancel: true })).status, "cancelled");
  assert.equal((await h.promise).behavior, "deny");
  assert.equal((await h.service.submit("s", h.request.id, {}, { cancel: true })).status, "cancelled");
});

test("SDK abort使卡片过期且拒绝迟到答复", async () => {
  const h = harness(); h.abort.abort();
  assert.equal((await h.promise).behavior, "deny");
  assert.equal(h.store.getById(h.request.id)?.status, "expired");
  await assert.rejects(h.service.submit("s", h.request.id, { q1: ["手机"] }));
});

test("回调丢失、轮次结束及重启不能恢复提交", async () => {
  const h = harness(); h.runtime.closeTurn("s", "t");
  assert.equal((await h.promise).behavior, "deny");
  await assert.rejects(h.service.submit("s", h.request.id, { q1: ["手机"] }), /连接已失效/);
  assert.equal(h.store.getById(h.request.id)?.status, "expired");
  const next = harness();
  assert.equal(new InputRequestStore(next.store.listBySession("s")).getById(next.request.id)?.status, "expired");
  next.session.status = "completed"; next.service.closeInactive("s");
  assert.equal(next.store.getById(next.request.id)?.status, "expired");
  next.abort.abort(); await next.promise;
});

test("单选保留原问题字段与正文键，跨轮不能认领，提交后 abort 不回退", async () => {
  const runtime = new ClaudeInputRequests();
  const abort = new AbortController();
  const original = { questions: [{ ...input.questions[0], question: " 原始问题？ ", multiSelect: false,
    options: [{ label: "A,B", description: "含逗号", preview: "预览" }, input.questions[0].options[1]] }] };
  let id = "";
  const promise = runtime.wait("s", "t", original, abort.signal, (value) => { id = value; }, () => assert.fail("提交后不应过期"));
  assert.equal(runtime.answer("s", "old", id, { q1: ["A,B"] }, [], false), false);
  assert.equal(runtime.answer("s", "t", id, { q1: ["A,B"] }, [], false), true);
  abort.abort();
  assert.deepEqual(await promise, { behavior: "allow", updatedInput: { ...original, answers: { " 原始问题？ ": "A,B" } } });
  assert.equal(runtime.answer("s", "t", id, { q1: ["A,B"] }, [], false), false);
});

test("卡片回调失败释放等待，投递异常标记不确定且不能重发", async () => {
  const runtime = new ClaudeInputRequests();
  let id = "";
  assert.equal((await runtime.wait("s", "t", input, new AbortController().signal,
    (value) => { id = value; throw new Error("投递失败"); }, () => {})).behavior, "deny");
  assert.equal(runtime.answer("s", "t", id, { q1: ["手机"] }, [], false), false);
  const store = new InputRequestStore();
  const service = new SessionInputService(store, {
    getSession: () => ({ id: "s", threadId: "p", activeTurnId: "t", status: "running" }),
    respond: async () => assert.fail("不能走 Codex"), sendAnswer: async () => {},
    respondClaude: () => { throw new Error("认领异常"); }, onChanged: () => {}, onRpcCompleted: () => {},
  });
  const request = service.receiveRpc("s", "native", { threadId: "p", turnId: "t", questions: parseClaudeQuestions(input) }, "claude-tool")!;
  await assert.rejects(service.submit("s", request.id, { q1: ["手机"] }), /可能已发送/);
  assert.equal(store.getById(request.id)?.status, "uncertain");
  await assert.rejects(service.submit("s", request.id, { q1: ["手机"] }), /尚未确认/);
});

test("超限、重复正文、空选项拒绝，不静默裁剪", () => {
  assert.equal(parseClaudeQuestions({ questions: [{ ...input.questions[0], multiSelect: "true" }] }), undefined);
  assert.equal(parseClaudeQuestions({ questions: [{ ...input.questions[0], options: [input.questions[0].options[0], input.questions[0].options[0]] }] }), undefined);
  assert.equal(parseClaudeQuestions({ questions: [...input.questions, ...input.questions] }), undefined);
  assert.equal(parseClaudeQuestions({ questions: [{ ...input.questions[0], options: [] }] }), undefined);
  assert.equal(parseClaudeQuestions({ ...input, extra: "x".repeat(128 * 1024) }), undefined);
  assert.equal(parseClaudeQuestions(input)?.[0].multiSelect, true);
});

for (const autoApprove of [true, false]) {
  test(`AskUserQuestion 在自动授权分支之前等待答案 autoApprove=${autoApprove}`, async () => {
    let callback!: CanUseTool;
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    async function* messages() {
      yield { type: "system", subtype: "init", session_id: "p" };
      await hold;
      yield { type: "result", subtype: "success", session_id: "p", result: "完成", is_error: false };
    }
    const client = new ClaudeCodeRuntimeClient(loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true", CLAUDE_CODE_AUTO_APPROVE: String(autoApprove) }),
      ((args: { options: { canUseTool: CanUseTool } }) => { callback = args.options.canUseTool; return Object.assign(messages(), { close() {}, interrupt: async () => {} }) as never; }) as never,
      () => ({ enabled: true, command: "claude", homePath: "", baseUrl: "", apiKey: "", defaultModel: "", models: [], permissionMode: "default", autoApprove }));
    const events: ClaudeRuntimeEvent[] = [];
    client.onEvent((e) => events.push(e));
    const turn = await client.startTurn({ sessionId: "s", workspacePath: "/tmp", prompt: "提问测试" });
    const response = callback("AskUserQuestion", input, { signal: new AbortController().signal, toolUseID: "tool-1" });
    const event = events.find((e) => e.type === "input-requested");
    assert.equal(event?.type, "input-requested");
    assert.equal(events.some((e) => e.type === "approval-requested"), false);
    if (event?.type === "input-requested") {
      assert.equal(client.resolveInput("other", turn.activeTurnId, event.backendRequestId, { q1: ["手机"] }, []), false);
      assert.equal(client.resolveInput("s", turn.activeTurnId, event.backendRequestId, { q1: ["手机"] }, []), true);
    }
    assert.equal((await response)?.behavior, "allow");
    release();
  });
}

test("Claude全跳过解除等待但不冒充取消或伪造答案", async () => {
  const h = harness();
  const result = await h.service.submit("s", h.request.id, {}, {
    submissionId: "skip-all", skippedQuestionIds: ["q1"],
  });
  assert.equal(result.status, "submitted");
  assert.deepEqual(result.skippedQuestionIds, ["q1"]);
  assert.deepEqual(await h.promise, { behavior: "allow", updatedInput: {
    ...input, answers: { "选择平台？": [] },
  } });
});
