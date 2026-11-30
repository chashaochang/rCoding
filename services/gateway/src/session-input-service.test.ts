import assert from "node:assert/strict";
import test from "node:test";
import { InputRequestStore } from "./input-request-store.js";
import { SessionInputService } from "./session-input-service.js";
import { CodexAppServerTransientError } from "./codex-app-server-client.js";

function harness(seed = new InputRequestStore()) {
  const session = { id: "session", threadId: "thread", activeTurnId: "turn", status: "running" };
  const calls: string[] = [];
  const updates: string[] = [];
  const deps = {
    getSession: () => session,
    respond: async () => { calls.push("rpc"); },
    sendAnswer: async (_id: string, prompt: string, followUp: boolean) => { calls.push(followUp ? "continue" : "steer"); assert.match(prompt, /电脑/); },
    onChanged: (request: { status: string }) => { updates.push(request.status); },
    onRpcCompleted: () => {},
  };
  const service = new SessionInputService(seed, deps);
  const receive = () => service.receiveAsync("session", {
    threadId: "thread", turnId: "turn", item: {
      type: "agentMessage", id: "question", delivery: "async",
      questions: [{ title: "使用平台", options: ["电脑", "手机"] }],
    },
  })!;
  return { service, seed, session, calls, updates, deps, receive };
}

test("重复生命周期和缺字段完成事件只有一个问题，不会暂停会话", () => {
  const h = harness();
  const a = h.receive();
  assert.equal(h.receive().id, a.id);
  assert.equal(h.seed.listBySession("session").length, 1);
  assert.equal(h.updates.length, 1);
  assert.equal(a.isBlocking, false);
  assert.equal(a.backendRequestId, undefined);
  assert.equal(h.service.receiveAsync("session", { threadId: "thread", turnId: "turn", item: { type: "agentMessage", id: "question" } })?.id, a.id);
});

test("异步回答走 steer，相同提交重试及并发只发送一次", async () => {
  const h = harness();
  const r = h.receive();
  await Promise.all([1, 2].map(() => h.service.submit("session", r.id, { q1: ["电脑"] }, { submissionId: "attempt" })));
  assert.deepEqual(h.calls, ["steer"]);
  assert.equal(h.seed.getById(r.id)?.status, "submitted");
  await h.service.submit("session", r.id, { q1: ["电脑"] }, { submissionId: "attempt" });
  assert.equal(h.calls.length, 1);
  await assert.rejects(h.service.submit("session", r.id, { q1: ["手机"] }, { submissionId: "different" }));
});

test("轮次结束关闭提醒，继续回答必须显式确认且不回退自动新轮次", async () => {
  const h = harness();
  const r = h.receive();
  h.session.status = "completed";
  h.session.activeTurnId = "";
  h.service.closeInactive("session");
  assert.equal(h.seed.getById(r.id)?.status, "expired");
  await assert.rejects(h.service.submit("session", r.id, { q1: ["电脑"] }, { submissionId: "a" }));
  assert.equal(h.calls.length, 0);
  await h.service.submit("session", r.id, { q1: ["电脑"] }, { submissionId: "b", continueAfterTurn: true });
  assert.deepEqual(h.calls, ["continue"]);
});

test("发送前失败恢复待答，未知投递结果阻止重发，恢复仍保留不确定状态", async () => {
  const h = harness();
  const r = h.receive();
  h.deps.sendAnswer = async () => { throw new CodexAppServerTransientError("disconnected", "未发送", false); };
  await assert.rejects(h.service.submit("session", r.id, { q1: ["电脑"] }, { submissionId: "a" }));
  assert.equal(h.seed.getById(r.id)?.status, "pending");
  h.deps.sendAnswer = async () => { throw new CodexAppServerTransientError("timeout", "未确认", true); };
  await assert.rejects(h.service.submit("session", r.id, { q1: ["电脑"] }, { submissionId: "b" }));
  assert.equal(h.seed.getById(r.id)?.status, "uncertain");
  const restarted = harness(new InputRequestStore(h.seed.listBySession("session")));
  await assert.rejects(restarted.service.submit("session", r.id, { q1: ["电脑"] }, { submissionId: "b" }));
  assert.equal(restarted.calls.length, 0);
});

test("旧非阻塞 RPC 仍使用原请求 ID，收到 resolved 才确认", async () => {
  const h = harness();
  const r = h.service.receiveRpc("session", 7, {
    threadId: "thread", turnId: "turn", itemId: "rpc",
    isBlocking: false, questions: [{ id: "platform", header: "平台", question: "使用平台", options: [{ label: "电脑", description: "" }] }],
  })!;
  await h.service.submit("session", r.id, { platform: ["电脑"] }, { submissionId: "rpc-answer" });
  assert.deepEqual(h.calls, ["rpc"]);
  assert.equal(h.seed.getById(r.id)?.status, "sending");
  h.service.resolveNative("session", 7);
  assert.equal(h.seed.getById(r.id)?.status, "submitted");
});

test("轮次先结束而 RPC 确认晚到，保持待核对直到原生确认", async () => {
  const h = harness();
  const r = h.service.receiveRpc("session", 8, { threadId: "thread", turnId: "turn",
    questions: [{ id: "q", question: "使用平台" }] })!;
  await h.service.submit("session", r.id, { q: ["电脑"] }, { submissionId: "rpc-race" });
  h.session.status = "completed";
  h.service.closeInactive("session");
  assert.equal(h.seed.getById(r.id)?.status, "uncertain");
  await assert.rejects(h.service.submit("session", r.id, { q: ["电脑"] }, { submissionId: "retry" }));
  h.service.resolveNative("session", 8);
  assert.equal(h.seed.getById(r.id)?.status, "submitted");
  assert.equal(h.calls.length, 1);
});

test("异步全跳过发送明确跳过正文，同一提交不重复投递", async () => {
  const h = harness();
  const r = h.receive();
  const prompts: string[] = [];
  h.deps.sendAnswer = async (_id, prompt) => { prompts.push(prompt); };
  const options = { submissionId: "skip-all", skippedQuestionIds: ["q1"] };
  assert.equal((await h.service.submit("session", r.id, {}, options)).status, "submitted");
  assert.equal((await h.service.submit("session", r.id, {}, options)).status, "submitted");
  assert.deepEqual(prompts, ["回答你刚才提出的问题：\n\n1. 使用平台\n暂不回答"]);
  assert.deepEqual(h.seed.getById(r.id)?.skippedQuestionIds, ["q1"]);
});

test("RPC全跳过仍回传原问题的空答案数组，收到原生确认才完成", async () => {
  const h = harness();
  const replies: unknown[] = [];
  const service = new SessionInputService(h.seed, {
    ...h.deps, respond: async (_id, reply) => { replies.push(reply); },
  });
  const r = service.receiveRpc("session", 71, { threadId: "thread", turnId: "turn",
    questions: [{ id: "q1", question: "平台" }] })!;
  assert.equal((await service.submit("session", r.id, {}, {
    submissionId: "rpc-skip", skippedQuestionIds: ["q1"],
  })).status, "sending");
  assert.deepEqual(replies, [{ answers: { q1: { answers: [] } } }]);
  service.resolveNative("session", 71);
  assert.equal(h.seed.getById(r.id)?.status, "submitted");
});
