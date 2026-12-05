import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AssistantSessionRuntime } from "./assistant-session-runtime.js";
import { resolveSessionImageFile } from "./session-image.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { ApprovalStore } from "./approval-store.js";
import { InputRequestStore } from "./input-request-store.js";
import { SessionStore } from "./session-store.js";
import { SessionHistoryStore } from "./session-history.js";
import type { RemoteSession } from "./session.js";
import type { CodexThreadOptions, JsonRpcNotification } from "./codex-app-server-client.js";

function fixture(options: { failFork?: boolean; active?: boolean; missingThread?: boolean; assistantRoot?: string } = {}) {
  const source: RemoteSession = {
    id: "source", provider: "codex", providerSessionId: "native-source", title: "原任务", prompt: "需求一",
    workspacePath: "/tmp", status: options.active ? "running" : "completed", activeTurnId: options.active ? "turn-2" : undefined,
    command: "codex", args: [], canResume: true, modelOverride: "model-a", reasoningEffort: "high", serviceTier: "fast", permissionMode: "auto",
    createdAt: "2026-10-14T00:00:00Z", lastUpdatedAt: "2026-10-14T00:01:00Z",
    ...(options.assistantRoot ? { sessionType: "assistant", workspacePath: "" } : {}),
  };
  const sessions = new SessionStore([source]);
  const history = new SessionHistoryStore();
  history.append(source.id, { type: "session-user-input", sessionId: source.id, timestamp: source.createdAt,
    payload: { sessionId: source.id, prompt: "需求一" } });
  history.append(source.id, { type: "session-output", sessionId: source.id, timestamp: source.lastUpdatedAt,
    payload: { sessionId: source.id, stream: "event", eventType: "turn/completed", jsonPayload: { turn: { id: "turn-1", status: "completed" } } } });
  const calls: Array<{ method: string; input?: unknown }> = [];
  let notify!: (notification: JsonRpcNotification) => void;
  const client = {
    onNotification: (listener: typeof notify) => { notify = listener; }, onServerRequest: () => {},
    listThreads: async () => [{ id: "native-source" }, { id: "native-branch" }],
    readLatestCompletedTurnId: async () => "turn-1",
    forkThread: async (_id: string, input: CodexThreadOptions) => {
      calls.push({ method: "fork", input });
      if (options.failFork) throw new Error("native failed");
      return { thread: options.missingThread ? undefined : { id: "native-branch" }, activePermissionProfile: { id: input.permissions } };
    },
    startThread: async () => { throw new Error("must not start empty thread"); },
    startTurn: async (input: unknown) => { calls.push({ method: "startTurn", input }); return "new-turn"; },
    resumeThread: async (id: string, input: CodexThreadOptions) => {
      calls.push({ method: "resume", input: { threadId: id, ...input } });
      return { thread: { id }, activePermissionProfile: { id: input.permissions } };
    },
    readConfig: async () => ({ config: { model_provider: "openai" } }),
    listSkills: async () => ({ data: [] }),
    setThreadMemoryMode: async () => {}, updateThreadSettings: async () => {},
    request: async () => ({}),
  };
  const manager = new CodexSessionManager(loadGatewayConfig({}), sessions, new ApprovalStore(), new InputRequestStore(), history, client as never,
    undefined, undefined, undefined,
    { captureArchiveCursorByThreadId: async () => undefined, loadMetadataByThreadId: async () => undefined } as never,
    undefined, undefined,
    { snapshot: () => ({ files: new Set(), capturedAtMs: Date.now() }), collectNewImages: () => [] },
    undefined, undefined, undefined, undefined,
    { supportsServiceTier: async () => true },
    options.assistantRoot ? { runtime: new AssistantSessionRuntime(options.assistantRoot), capability: { supported: true, reason: null } } : {});
  return { source, sessions, history, calls, client, manager, notify: (event: JsonRpcNotification) => notify(event) };
}

test("原生分支继承配置和截止点，但不创建任何模型轮次", async () => {
  const f = fixture({ active: true });
  const result = await f.manager.branchSession({ sessionId: "source", requestId: "test-branch-request-1" });
  assert.ok(result);
  assert.equal(result.status, "completed");
  assert.equal(result.activeTurnId, undefined);
  assert.equal(result.canResume, true);
  assert.equal(result.forkedFromSessionId, "source");
  assert.equal(result.forkedFromTurnId, "turn-1");
  assert.equal(result.forkedFromTitle, "原任务");
  assert.deepEqual(result.pastProviderSessionIds, []);
  assert.equal(result.reasoningEffort, "high");
  assert.equal(result.serviceTier, "fast");
  assert.equal(result.permissionMode, "auto");
  assert.equal((f.calls[0]!.input as CodexThreadOptions).lastTurnId, "turn-1");
  assert.equal(f.calls.length, 1);
  assert.equal(f.sessions.getSessionById("source")?.activeTurnId, "turn-2");
  assert.equal(f.history.listRecentEntries(result.id, 100).filter((item) => item.message.type === "session-user-input").length, 1);
});

test("原生失败和无线程结果不会退化为新任务，也不留下半成品", async () => {
  for (const options of [{ failFork: true }, { missingThread: true }]) {
    const f = fixture(options);
    await assert.rejects(f.manager.branchSession({ sessionId: "source", requestId: "test-branch-request-2" }));
    assert.equal(f.sessions.listSessions().length, 1);
    assert.equal(f.calls.length, 1);
  }
});

test("分支管理器补齐重启漏收的原生输出后再 fork，原会话和活动轮次保持", async () => {
  const f = fixture({ active: true });
  f.history.delete("source");
  f.history.append("source", { type: "session-user-input", sessionId: "source", timestamp: f.source.createdAt,
    payload: { sessionId: "source", prompt: "需求一" } });
  f.history.append("source", { type: "session-output", sessionId: "source", timestamp: f.source.createdAt,
    payload: { sessionId: "source", stream: "event", eventType: "turn/started", jsonPayload: { turn: { id: "turn-1" } } } });
  const readCalls: string[] = [];
  (f.client as any).request = async (method: string, params: any) => {
    readCalls.push(method);
    assert.equal(params.threadId, "native-source");
    if (method === "thread/turns/list") return { data: [{ id: "turn-1", status: "completed", completedAt: Date.parse(f.source.lastUpdatedAt) / 1000 }] };
    assert.equal(method, "thread/items/list");
    assert.equal(params.turnId, "turn-1");
    return { data: [{ turnId: "turn-1", item: { id: "lost-final", type: "agentMessage", phase: "final_answer", text: "恢复的最终回复" }, completedAtMs: Date.parse(f.source.lastUpdatedAt) }] };
  };
  const branch = (await f.manager.branchSession({ sessionId: "source", requestId: "test-branch-recover-native" }))!;
  assert.deepEqual(readCalls, ["thread/turns/list", "thread/items/list"]);
  assert.match(JSON.stringify(f.history.listRecentEntries(branch.id, 100)), /恢复的最终回复/);
  assert.equal(branch.forkedFromTurnId, "turn-1");
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]!.method, "fork");
  assert.equal(f.history.listRecentEntries("source", 100).length, 2);
  assert.equal(f.sessions.getSessionById("source")!.activeTurnId, "turn-2");
});

test("不允许从正在执行的轮次或不支持原生分支的 Provider 分支", async () => {
  const f = fixture({ active: true });
  await assert.rejects(f.manager.branchSession({ sessionId: "source", requestId: "test-branch-request-3", lastTurnId: "turn-2" }), /尚未完成/);
  f.sessions.saveSession({ ...f.source, provider: "claude-code" });
  await assert.rejects(f.manager.branchSession({ sessionId: "source", requestId: "test-branch-request-4" }), /原生分叉/);
  assert.equal(f.calls.length, 0);
});

test("恢复后原线程的新输出仍属于原聊天，分支历史保持独立", async () => {
  const f = fixture();
  const branch = await f.manager.branchSession({ sessionId: "source", requestId: "test-branch-request-5" });
  assert.ok(branch);
  await f.manager.restorePersistedSessions();
  const before = f.history.listRecentEntries(branch.id, 100).length;
  f.notify({ method: "item/completed", params: { threadId: "native-source", turnId: "later-turn", item: { id: "later-item", type: "agentMessage", text: "原会话后续输出", phase: "final_answer" } } });
  assert.equal(f.history.listRecentEntries(branch.id, 100).length, before);
  assert.ok(JSON.stringify(f.history.listRecentEntries("source", 100)).includes("原会话后续输出"));
  f.manager.deleteSession("source");
  assert.ok(f.sessions.getSessionById(branch.id));
  assert.ok(f.history.listRecentEntries(branch.id, 100).length > 0);
});

test("用户首次续问只在分支原生线程启动，模型强度和 Fast 均沿用", async () => {
  const f = fixture();
  const branch = (await f.manager.branchSession({ sessionId: "source", requestId: "test-branch-continue" }))!;
  assert.equal(f.calls.filter((call) => call.method === "startTurn").length, 0);
  const running = await f.manager.continueSession({ sessionId: branch.id, prompt: "沿着另一种方向继续" });
  assert.equal(running?.providerSessionId, "native-branch");
  assert.equal(running?.status, "running");
  const start = f.calls.find((call) => call.method === "startTurn")?.input as Record<string, unknown>;
  assert.equal(start.threadId, "native-branch");
  assert.equal(start.prompt, "沿着另一种方向继续");
  assert.equal(start.model, "model-a");
  assert.equal(start.reasoningEffort, "high");
  assert.equal(start.serviceTier, "fast");
  assert.equal(f.sessions.getSessionById("source")?.status, "completed");
});

for (const attachmentRoot of [".rcoding", ".rcodex"]) {
  test(`助手分支保留独立附件和原生权限，删除源目录后可继续 (${attachmentRoot})`, async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-assistant-branch-"));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const runtime = new AssistantSessionRuntime(root);
    const sourceDir = path.join(runtime.workspacePath("source"), attachmentRoot, "attachments", "source");
    await fs.mkdir(sourceDir, { recursive: true });
    await fs.writeFile(path.join(sourceDir, "picture.png"), "附件内容");
    const f = fixture({ assistantRoot: root });
    // 用真实附件事件重新准备历史，确保副本中的绝对路径落在新工作目录。
    f.history.delete("source");
    f.history.append("source", { type: "session-user-input", sessionId: "source", timestamp: f.source.createdAt,
      payload: { sessionId: "source", prompt: "看图片", attachments: [{ absolutePath: path.join(sourceDir, "picture.png"), relativePath: `${attachmentRoot}/attachments/source/picture.png` }] as never } });
    f.history.append("source", { type: "session-output", sessionId: "source", timestamp: f.source.lastUpdatedAt,
      payload: { sessionId: "source", stream: "event", eventType: "turn/completed", jsonPayload: { turn: { id: "turn-1", status: "completed" } } } });
    const branch = (await f.manager.branchSession({ sessionId: "source", requestId: "test-assistant-branch" }))!;
    assert.equal(branch.sessionType, "assistant");
    assert.equal(branch.workspacePath, "");
    const fork = f.calls[0]!.input as CodexThreadOptions;
    assert.equal(fork.cwd, runtime.workspacePath(branch.id));
    assert.equal(fork.permissions, "rcoding-assistant-web");
    assert.deepEqual(fork.environments, []);
    const copiedInput = f.history.listRecentEntries(branch.id, 100).find((entry) => entry.message.type === "session-user-input")!;
    const copiedPath = (copiedInput.message.payload as { attachments: Array<{ absolutePath: string }> }).attachments[0]!.absolutePath;
    assert.ok(copiedPath.startsWith(runtime.workspacePath(branch.id) + path.sep));
    f.manager.deleteSession("source");
    await runtime.removeWorkspace("source");
    assert.equal(await fs.readFile(copiedPath, "utf8"), "附件内容");
    const image = await resolveSessionImageFile({ session: branch, relativePath: `${attachmentRoot}/attachments/source/picture.png`,
      allowedFilesystemRoots: [], assistantRuntime: runtime });
    assert.equal(image.absolutePath, copiedPath);
    await assert.rejects(resolveSessionImageFile({ session: branch, relativePath: "../outside.png",
      allowedFilesystemRoots: [], assistantRuntime: runtime }), /image_path_escape/);
    await assert.rejects(resolveSessionImageFile({ session: branch, relativePath: `${attachmentRoot}/attachments/source/picture.png`,
      allowedFilesystemRoots: [process.cwd()] }), /workspace_not_allowed/);
    const running = await f.manager.continueSession({ sessionId: branch.id, prompt: "继续分析图片" });
    assert.equal(running?.providerSessionId, "native-branch");
    assert.equal(f.calls.filter((call) => call.method === "startTurn").length, 1);
  });
}
