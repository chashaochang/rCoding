import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadGatewayConfig } from "./config.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { SessionStore } from "./session-store.js";
import { ApprovalStore } from "./approval-store.js";
import { InputRequestStore } from "./input-request-store.js";
import { SessionHistoryStore } from "./session-history.js";
import { GatewayPersistence } from "./persistence.js";
import type { RemoteSession } from "./session.js";
import type { HandoffSummarizer } from "./session-handoff-model.js";

async function fixture(t: TestContext, from: "codex" | "claude-code", fail = false, rejectStartup = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-handoff-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const to = from === "codex" ? "claude-code" : "codex";
  const config = { ...loadGatewayConfig({}), dataDir: root, allowedFilesystemRoots: [root] };
  const source: RemoteSession = { id: "original", provider: from, providerConfigId: "a", providerSessionId: "original-thread",
    workspacePath: root, status: "completed", lastCompletedTurnId: "round-a", title: "任务", prompt: "修复",
    command: from, args: [], createdAt: "2026-11-19", lastUpdatedAt: "2026-11-19", permissionMode: "full" };
  let sessions = new SessionStore([source]);
  const history = new SessionHistoryStore();
  const sent: Record<string, any>[] = [];
  const record = (input: Record<string, any>) => {
    if (rejectStartup) { rejectStartup = false; throw new Error("模拟目标启动前拒绝"); }
    sent.push(input);
  };
  const resolve = (id: string) => {
    const type = id === "a" ? from : to;
    return { sessionProvider: type, displayName: id, config: { id, type, enabled: true, displayName: id, command: type,
      models: ["model-a", "model-b"], defaultModel: "model-b", providerName: "openai", updatedAt: "v1" } };
  };
  const codex = { onNotification() {}, onServerRequest() {}, listThreads: async () => [{ id: "original-thread" }, { id: "new-thread" }],
    startThread: async () => ({ thread: { id: "new-thread" } }), resumeThread: async (id: string) => {
      assert.notEqual(id, "original-thread"); return { thread: { id } };
    }, startTurn: async (input: Record<string, any>) => { record(input); return "new-turn"; },
    setThreadMemoryMode: async () => {}, updateThreadSettings: async () => {}, request: async () => ({}) };
  const claude = { onEvent() {}, startTurn: async (input: Record<string, any>) => {
    record(input); return { activeTurnId: "new-turn", providerSessionId: "new-thread" };
  } };
  let calls = 0;
  const summarize: HandoffSummarizer = async (_, cfg, snapshot) => {
    calls++; assert.equal(cfg.id, "a"); assert.match(snapshot.text, /已通过/);
    if (fail) throw new Error("没有额度");
    return "已验证重连，真机待测";
  };
  const create = () => new CodexSessionManager(config, sessions, new ApprovalStore(), new InputRequestStore(), history,
    codex as never, claude as never, undefined, undefined, { captureArchiveCursorByThreadId: async () => undefined,
      loadMetadataByThreadId: async () => undefined } as never,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    { handoffSummarizer: summarize, providerResolver: {
      resolveBound: resolve, resolveForExistingSession: ({ providerConfigId }: { providerConfigId: string }) => resolve(providerConfigId),
    } as never });
  history.append(source.id, { type: "session-user-input", timestamp: source.createdAt, sessionId: source.id,
    payload: { sessionId: source.id, prompt: "处理重连" } });
  for (const eventType of ["item/completed", "turn/completed"]) history.append(source.id, { type: "session-output",
    sessionId: source.id, timestamp: source.createdAt, payload: { sessionId: source.id, stream: "event", eventType,
      jsonPayload: { turnId: "round-a", item: { type: "agentMessage", text: "单测已通过" } } } });
  const input = { sessionId: source.id, requestId: "handoff-request-test-01", lastTurnId: "round-a", targetProviderConfigId: "b", model: "model-b" };
  const reload = async () => {
    const disk = new GatewayPersistence(root);
    disk.saveSessions(sessions.listSessions());
    await disk.flushSessions();
    sessions = new SessionStore(new GatewayPersistence(root).loadSessions());
  };
  return { create, get sessions() { return sessions; }, reload, history, input, source, sent, to, root, calls: () => calls };
}

for (const from of ["claude-code", "codex"] as const) test(`${from} 手动交接：重启、路由独立、首条注入一次`, async t => {
  const f = await fixture(t, from);
  const manager = f.create();
  const original = structuredClone(f.source);
  const branch = (await manager.branchSession(f.input))!;
  assert.equal(branch.provider, f.to); assert.equal(branch.providerConfigId, "b"); assert.equal(branch.modelOverride, "model-b");
  assert.equal(branch.status, "completed"); assert.equal(branch.providerSessionId, undefined); assert.equal(f.sent.length, 0);
  assert.notEqual(branch.permissionMode, "full");
  assert.equal((await fs.stat(path.join(f.root, "session-handoffs", `${branch.id}.txt`))).mode & 0o777, 0o600);
  await f.reload();
  const recovered = f.create(); await recovered.restorePersistedSessions();
  assert.equal((await recovered.branchSession(f.input))!.id, branch.id); assert.equal(f.calls(), 1);
  await assert.rejects(recovered.branchSession({ ...f.input, model: "model-a" }), /请求/);
  await recovered.continueSession({ sessionId: branch.id, prompt: "现在只做复核" });
  assert.match(f.sent[0]!.prompt, /已验证重连，真机待测/); assert.match(f.sent[0]!.prompt, /现在只做复核/);
  assert.equal(f.sent[0]!.model, "model-b"); assert.notEqual(f.sent[0]!.providerSessionId ?? f.sent[0]!.threadId, "original-thread");
  assert.equal(f.sessions.getSessionById(branch.id)?.handoffPending, false);
  f.sessions.updateSession(branch.id, s => ({ ...s, status: "completed", activeTurnId: undefined }));
  await recovered.continueSession({ sessionId: branch.id, prompt: "第二问" });
  assert.equal(f.sent[1]!.prompt, "第二问");
  const users = f.history.listRecentEntries(branch.id, 50).map(e => e.message).filter(e => e.type === "session-user-input");
  assert.deepEqual(users.map(e => e.payload.prompt), ["现在只做复核", "第二问"]);
  assert.equal(f.sessions.getSessionById(original.id)?.providerSessionId, original.providerSessionId);
  assert.equal(f.sessions.getSessionById(original.id)?.providerConfigId, original.providerConfigId);
});

test("整理失败不建空聊天；明确同意摘录后不再调用任何整理模型", async t => {
  const f = await fixture(t, "codex", true), manager = f.create();
  await assert.rejects(manager.branchSession({ ...f.input, lastTurnId: undefined }), { code: "handoff_summary_unavailable", lastTurnId: "round-a" });
  assert.equal(f.sessions.listSessions().length, 1);
  const branch = (await manager.branchSession({ ...f.input, useExcerpt: true }))!;
  assert.equal(branch.handoffKind, "excerpt"); assert.equal(f.calls(), 1);
  f.sessions.deleteSession(f.source.id);
  await manager.continueSession({ sessionId: branch.id, prompt: "检查" });
  assert.match(f.sent[0]!.prompt, /单测已通过/);
});

for (const from of ["codex", "claude-code"] as const) test(`${from} 交接后目标首轮未送达，重试仍带摘要`, async t => {
  const f = await fixture(t, from, false, true), manager = f.create();
  const branch = (await manager.branchSession(f.input))!;
  await assert.rejects(manager.branchSession({ ...f.input, sessionId: branch.id }), { code: "branch_no_completed_turn" });
  await assert.rejects(manager.continueSession({ sessionId: branch.id, prompt: "重试检查" }), /模拟目标启动前拒绝/);
  assert.equal(f.sessions.getSessionById(branch.id)?.handoffPending, true);
  await manager.continueSession({ sessionId: branch.id, prompt: "重试检查" });
  assert.equal(f.sent.length, 1); assert.match(f.sent[0]!.prompt, /真机待测/);
  assert.equal(f.sessions.getSessionById(branch.id)?.handoffPending, false);
});
