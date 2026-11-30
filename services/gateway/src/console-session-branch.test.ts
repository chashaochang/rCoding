import assert from "node:assert/strict";
import test from "node:test";
import {
  canBranchConsoleSession,
  consoleBranchMessageTargets,
  consoleBranchSource,
  createConsoleSessionBranchController,
  SESSION_BRANCH_REQUEST_LIMIT,
} from "./console-assets/console-session-branch.js";
import { createSessionTabsState, openSessionTab } from "./console-assets/console-session-tabs.js";
import { createConsoleBranchTranslator } from "./console-assets/console-session-branch-view.js";

const source = { id: "source", provider: "codex", status: "completed", lastCompletedTurnId: "turn-2" };
const capabilities = { actions: { fork: true } };
const branch = { id: "branch", forkedFromSessionId: "source", forkedFromTurnId: "turn-2" };
const final = (turnId = "turn-2", extra = {}) => ({ id: `reply-${turnId}`, kind: "assistant", turnId, assistantPhase: "final_answer", sessionId: "source", ...extra });
function deferred<T = any>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function harness(request = async (..._args: any[]) => ({ session: branch }), options = {}) {
  let connection = "gateway-a";
  let navigation = "source";
  let id = 0;
  const calls: any[] = [], created: any[] = [], opened: any[] = [];
  const controller = createConsoleSessionBranchController({
    requestJson: (...args: any[]) => { calls.push(args); return request(...args); },
    getConnectionKey: () => connection,
    getNavigationKey: () => navigation,
    getCapabilities: () => capabilities,
    createRequestId: () => `branch-request-${++id}`,
    onCreated: (session: any, context: any) => { created.push([session, context]); return context.canNavigate; },
    onOpenSession: (session: any, context: any) => { opened.push([session, context]); return true; },
    ...options,
  });
  return { controller, calls, created, opened,
    navigate: (value: string) => { navigation = value; },
    connect: (value: string) => { connection = value; },
  };
}

test("Console 仅为支持 fork 的 Codex 会话提供分支", () => {
  assert.equal(canBranchConsoleSession(source, capabilities), true);
  assert.equal(canBranchConsoleSession({ ...source, provider: "claude-code" }, capabilities), false);
  assert.equal(canBranchConsoleSession(source, { actions: { fork: false } }), false);
  assert.equal(canBranchConsoleSession(null, capabilities), false);
});

test("Console 分支只落在完成的主助手最终回复，排除用户/过程/子 Agent/运行中", () => {
  const views = [final("turn-1"), final(), final("turn-3"), final("turn-4", { streaming: true }),
    final("turn-5", { assistantPhase: "commentary" }), final("turn-6", { kind: "user" }),
    final("turn-7", { sessionId: "child" }), final("turn-8", { agentId: "child" }),
    { kind: "stage", assistant: final("turn-9") }];
  const targets = consoleBranchMessageTargets([], views, { ...source, status: "running", activeTurnId: "turn-3" });
  assert.deepEqual([...targets], ["reply-turn-1", "reply-turn-2"]);
  assert.equal(consoleBranchMessageTargets([], [final()], { ...source, status: "running", activeTurnId: "", lastCompletedTurnId: "" }).size, 0);
  assert.equal(consoleBranchMessageTargets([], [final()], { ...source, status: "running", activeTurnId: "turn-2" }).size, 0);
  assert.equal(consoleBranchMessageTargets([], [final()], { ...source, activeTurnId: "turn-2" }).size, 1);
});

test("Console 兼容无 phase 的历史完成回复，但没有轮次或完成证据时隐藏", () => {
  const views = [final("old", { id: "early", assistantPhase: "" }), final("old", { assistantPhase: "" }), final("", { assistantPhase: "" })];
  const events = [{ message: { type: "session-output", sessionId: "source", payload: { eventType: "item/completed", jsonPayload: { turnId: "old" } } } },
    { message: { type: "session-output", sessionId: "source", payload: { eventType: "turn/completed", jsonPayload: {} } } }];
  assert.deepEqual([...consoleBranchMessageTargets(events, views, { ...source, status: "running", activeTurnId: "new" })], ["reply-old"]);
  assert.equal(consoleBranchMessageTargets([], [final("old", { assistantPhase: "" })], { ...source, lastCompletedTurnId: "" }).size, 0);
});

test("Console 来源信息只识别带截止轮次的上下文分支", () => {
  assert.equal(consoleBranchSource({ forkedFromSessionId: "source" }), null);
  assert.equal(consoleBranchSource({ ...branch, forkedFromSessionId: "branch" }), null);
  assert.deepEqual(consoleBranchSource({ ...branch, forkedFromTitle: "原聊天", sessionType: "assistant" }), { id: "source", title: "原聊天", sharedWorkspace: false });
});

test("手动选目标：取消不请求，旧 Claude 可交接；摘录只能主动确认并沿用原截止点", async () => {
  const session = { ...source, provider: "claude-code", providerConfigId: "a", lastCompletedTurnId: "" };
  const selected = { targetProviderConfigId: "b", model: "model-b" };
  const targets = ["a","b","disabled"].map(id => ({ providerConfigId: id, enabled: id !== "disabled",
    capabilities: { actions: { handoff: true } }, models: [{ id: "model-b" }] }));
  let choice: typeof selected | null = null;
  const h = harness(async (...args) => {
    if (!JSON.parse(args[1].body).useExcerpt) throw Object.assign(new Error(), { code: "handoff_summary_unavailable", lastTurnId: "locked" });
    return { session: branch };
  }, {
    getCapabilities: () => ({ actions: { fork: false, handoff: true } }), getTargets: () => targets,
    pickTarget: async (options: any) => { assert.equal(options.native, false); assert.deepEqual(options.targets, [targets[1]]); return choice; },
  });
  await h.controller.choose(session); assert.equal(h.calls.length, 0);
  choice = selected;
  await h.controller.choose(session); assert.equal(h.calls.length, 1);
  await h.controller.retry(); assert.equal(h.calls.length, 1);
  await h.controller.useExcerpt(); assert.equal(h.calls.length, 2);
  assert.deepEqual(JSON.parse(h.calls[1][1].body), { requestId: "branch-request-2", lastTurnId: "locked", ...selected, useExcerpt: true });
  const legacy = [{ type: "session-output", sessionId: session.id, payload: { eventType: "item/completed", jsonPayload: { turnId: "locked" } } },
    { type: "session-finished", sessionId: session.id, payload: { status: "completed" } }];
  assert.deepEqual([...consoleBranchMessageTargets(legacy, [final("locked", { assistantPhase: "" })], session)], ["reply-locked"]);
});

test("选择中离开原会话不发出跨 Provider 请求", async () => {
  const picked = deferred(), h = harness(undefined, {
    getCapabilities: () => ({ actions: { fork: true, handoff: true } }),
    getTargets: () => [{ providerConfigId: "b", models: [{id: "m"}], capabilities: {actions: {handoff: true}} }],
    pickTarget: () => picked.promise,
  });
  const task = h.controller.choose(source); h.navigate("other");
  picked.resolve({targetProviderConfigId: "b", model: "m"}); await task;
  assert.equal(h.calls.length, 0);
});

test("Console 分支请求字段精确，重复点击合并且不发送消息", async () => {
  const pending = deferred(); const h = harness(() => pending.promise);
  const a = h.controller.branch(source, "turn-1");
  const b = h.controller.branch(source, "turn-1");
  assert.equal(a, b);
  assert.equal(h.controller.snapshot().status, "creating");
  await h.controller.branch({ ...source, id: "other" });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0][0], "/sessions/source/branch");
  assert.deepEqual(JSON.parse(h.calls[0][1].body), { requestId: "branch-request-1", lastTurnId: "turn-1" });
  pending.resolve({ session: branch }); await a;
  assert.equal(h.created.length, 1);
  assert.equal(h.created[0][1].canNavigate, true);
});

test("Console 最新轮次分支省略 lastTurnId，失败重试保留 requestId", async () => {
  let attempts = 0;
  const h = harness(async () => { if (++attempts === 1) throw new TypeError("Failed to fetch"); return { session: branch }; });
  await h.controller.branch(source);
  assert.equal(h.controller.snapshot().status, "error");
  await h.controller.retry();
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[0][1].body, h.calls[1][1].body);
  assert.deepEqual(Object.keys(JSON.parse(h.calls[1][1].body)), ["requestId"]);
  await h.controller.branch(source);
  assert.notEqual(h.calls[1][1].body, h.calls[2][1].body);
});

test("Console 超时主动结束等待并保留幂等键，迟到成功不污染结果", async () => {
  const pending = deferred(); const h = harness(() => pending.promise, { timeoutMs: 10 });
  await h.controller.branch(source);
  assert.equal(h.calls[0][1].signal.aborted, true);
  assert.equal(h.controller.snapshot().error, "创建分支超时，请重试。");
  const retry = h.controller.retry(); pending.resolve({ session: branch }); await retry;
  assert.equal(h.created.length, 1);
  assert.equal(h.calls[0][1].body, h.calls[1][1].body);
});

test("Console 切换会话后只更新分支列表，不抢导航", async () => {
  const pending = deferred(); const h = harness(() => pending.promise);
  const task = h.controller.branch(source); h.navigate("other");
  pending.resolve({ session: branch }); await task;
  assert.equal(h.created[0][1].canNavigate, false);
  assert.equal(h.controller.snapshot().opened, false);
  await h.controller.openCreated(); assert.equal(h.opened[0][0].id, branch.id);
});

test("Console 换连接及退出登录后忽略旧分支响应并中止旧请求", async () => {
  for (const reset of [false, true]) {
    const pending = deferred(); const h = harness(() => pending.promise);
    const task = h.controller.branch(source);
    if (reset) h.controller.reset(); else h.connect("gateway-b");
    pending.resolve({ session: branch }); await task;
    assert.equal(h.created.length, 0); assert.equal(h.opened.length, 0);
    assert.equal(h.controller.snapshot().status, "idle");
    if (reset) assert.equal(h.calls[0][1].signal.aborted, true);
  }
});

test("Console 创建成功后本地导航异常仍提供打开入口，不重试创建", async () => {
  const h = harness(undefined, { onCreated: () => { throw new Error("navigation"); } });
  await h.controller.branch(source);
  assert.equal(h.controller.snapshot().status, "created");
  await h.controller.retry(); assert.equal(h.calls.length, 1);
  await h.controller.openCreated(); assert.equal(h.opened.length, 1);
});

test("Console 分支文案随统一语言切换，保留用户标题原文", () => {
  let locale = "zh";
  const copy = createConsoleBranchTranslator(() => locale);
  assert.equal(copy.t("从这里分支"), "从这里分支");
  locale = "en";
  assert.equal(copy.t("从这里分支"), "Branch from here");
  assert.equal(copy.tf("分支自：{title}", { title: "保留中文标题" }), "Branched from: 保留中文标题");
});

test("Console 旧 Gateway、来源删除与未完成轮次给出不同原因", async () => {
  for (const [code, status, text] of [
    ["not_found", 404, "当前 Gateway 不支持分支到新聊天，请升级后重试。"],
    ["session_not_found", 404, "原聊天已删除或不可用。"],
    ["branch_turn_running", 409, "这轮回复尚未完成，请选择之前的回复。"],
  ] as const) {
    const h = harness(async () => { throw Object.assign(new Error("server"), { code, status }); });
    await h.controller.branch(source);
    assert.equal(h.controller.snapshot().error, text);
  }
});

test("Console 来源按需查询，支持分页外及隐藏来源；切换期间不误跳转", async () => {
  const pending = deferred(); const h = harness(() => pending.promise);
  const task = h.controller.openSource(branch);
  assert.equal(h.calls[0][0], "/sessions/source");
  h.navigate("other"); pending.resolve({ session: { ...source, hiddenAt: "2026-10-14" } }); await task;
  assert.equal(h.opened.length, 0);
  await h.controller.openSource(branch);
  assert.equal(h.opened[0][1].allowHidden, true);
});

test("Console 来源删除后保留当前分支，读取请求不重放任何 mutation", async () => {
  const h = harness(async () => { throw Object.assign(new Error("not found"), { status: 404, code: "session_not_found" }); });
  await h.controller.openSource(branch);
  assert.equal(h.controller.snapshot().sourceError, "原聊天已删除或不可用。");
  assert.equal(h.created.length, 0); assert.equal(h.opened.length, 0);
  assert.equal(h.calls[0][1].method, undefined);
});

test("Console 失败重试标识有界，保留最近请求", async () => {
  const h = harness(async () => { throw new Error("offline"); });
  for (let i = 0; i < SESSION_BRANCH_REQUEST_LIMIT + 4; i++) await h.controller.branch({ ...source, id: `s-${i}` });
  assert.equal(h.controller.snapshot().retryCount, SESSION_BRANCH_REQUEST_LIMIT);
  const last = h.calls.at(-1)[1].body; await h.controller.retry();
  assert.equal(h.calls.at(-1)[1].body, last);
});

test("Console 分支导航保留来源与草稿/附件；超过五个仍保留所有标签页", () => {
  const tabs = createSessionTabsState(null);
  for (let i = 0; i < 5; i++) openSessionTab(tabs, { ...source, id: `s-${i}` }, i);
  tabs.byId.get("s-0").draft = "保留草稿";
  tabs.byId.get("s-1").pendingAttachments = [{ path: "image.png" }];
  tabs.byId.get("s-2").pendingWorkspaceFileRefs = [{ path: "a.ts" }];
  tabs.byId.get("s-3").session.status = "running";
  const options = { preserveDrafts: true, protectedSessionIds: ["s-4"] };
  assert.equal(openSessionTab(tabs, branch, 20, options).ok, true);
  assert.equal(tabs.byId.get("s-0").draft, "保留草稿");
  tabs.byId.get("s-3").session.status = "completed";
  const opened = openSessionTab(tabs, branch, 21, options);
  assert.equal(opened.evictedId, ""); assert.equal(opened.tab.draft, "");
  assert.equal(tabs.byId.has("s-4"), true);
});
