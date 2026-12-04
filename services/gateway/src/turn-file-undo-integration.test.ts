import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import { CodexAppServerTransientError } from "./codex-app-server-client.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { SessionStore } from "./session-store.js";
import { SessionHistoryStore } from "./session-history.js";
import { ApprovalStore } from "./approval-store.js";
import { InputRequestStore } from "./input-request-store.js";
import { TurnFileUndoService } from "./turn-file-undo-service.js";
import { UndoWorkspaceAccess } from "./turn-file-undo-files.js";
import { TurnFileUndoStore } from "./turn-file-undo-store.js";
import { TurnFileUndoError } from "./turn-file-undo-types.js";
import type { RemoteSession, SessionProvider } from "./session.js";

async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-undo-manager-"));
  const work = path.join(root, "work"); await fs.mkdir(work);
  const session = { id: "s1", provider: "codex", providerSessionId: "thread-1", workspacePath: work, title: "test",
    status: "completed", canResume: true, resumeStatus: "resumable", command: "fake", args: [], prompt: "fake", createdAt: "2026-10-19T00:00:00.000Z" } as RemoteSession;
  const sessions = new SessionStore([session]);
  const store = new TurnFileUndoStore(path.join(root, "records"));
  const service = new TurnFileUndoService({ store, access: new UndoWorkspaceAccess([root], store.root), getSession: (id) => sessions.getSessionById(id), listSessions: () => sessions.listSessions() });
  let notify!: (event: { method: string; params: Record<string, unknown> }) => void;
  const client = { onNotification: (listener: typeof notify) => { notify = listener; }, onServerRequest: () => {},
    resumeThread: async () => { throw new CodexAppServerTransientError("timeout", "runtime unavailable"); } };
  const manager = new CodexSessionManager(loadGatewayConfig({}), sessions, new ApprovalStore(), new InputRequestStore(), new SessionHistoryStore(), client as never,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { turnFileUndo: service });
  t.after(async () => { await service.flush(); await fs.rm(root, { recursive: true, force: true }); });
  return { manager, service, sessions, store, work, notify: (method: string, params: Record<string, unknown>) => notify({ method, params: { threadId: "thread-1", ...params } }) };
}

test("真实经理入口在展示截断前保存累积 diff，回放和子线程不生成记录", async (t) => {
  const f = await fixture(t);
  const old = "x".repeat(100_000);
  await fs.writeFile(path.join(f.work, "a"), "new\n");
  f.notify("turn/started", { turn: { id: "t1" } });
  f.notify("turn/diff/updated", { turnId: "t1", diff: `diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-${old}\n+new\n` });
  f.notify("turn/completed", { turn: { id: "t1", status: "completed" } });
  await f.service.flush();
  const preview = await f.service.preview("s1", "t1");
  assert.equal(preview.action, "undo", JSON.stringify(preview));
  await f.service.execute({ sessionId: "s1", turnId: "t1", action: "undo", token: preview.token!, requestId: "request-integration-0001" });
  assert.equal(await fs.readFile(path.join(f.work, "a"), "utf8"), old + "\n");
  for (const method of ["turn/started", "turn/diff/updated", "turn/completed"]) {
    (f.manager as any).handleNotification({ method, params: { threadId: "thread-1", turn: { id: "historical" }, turnId: "historical", diff: "irrelevant" } }, { timestamp: "2026-10-18T00:00:00.000Z", skipOutput: true });
    f.notify(method, { threadId: "child-thread", turn: { id: "child" }, turnId: "child", diff: "irrelevant" });
  }
  await f.service.flush();
  assert.equal(await f.store.get("s1", "historical"), undefined);
  assert.equal(await f.store.get("s1", "child"), undefined);
});

test("所有 Provider 新建和续聊均先经过工作区保护，启动失败释放预约", async (t) => {
  const f = await fixture(t);
  const begin = f.service.beginRun.bind(f.service);
  const calls: string[] = [];
  f.service.beginRun = async (workspace) => { calls.push(workspace); throw new TurnFileUndoError("workspace_busy"); };
  for (const provider of ["codex", "claude-code", "pi-agent", "deepseek-harness"] as SessionProvider[]) {
    await assert.rejects(f.manager.startSession({ workspacePath: f.work, prompt: "test", provider }), { code: "workspace_busy" });
    f.sessions.updateSession("s1", (session) => ({ ...session, provider }));
    await assert.rejects(f.manager.continueSession({ sessionId: "s1", prompt: "test" }), { code: "workspace_busy" });
  }
  assert.equal(calls.length, 8);
  assert.equal(f.sessions.getSessionById("s1")!.status, "completed");
  let released = 0;
  f.service.beginRun = async (workspace) => { const release = await begin(workspace); return () => { released++; release(); }; };
  f.sessions.updateSession("s1", (session) => ({ ...session, provider: "codex" }));
  await assert.rejects(f.manager.continueSession({ sessionId: "s1", prompt: "test" }));
  assert.equal(released, 1);
  assert.equal(f.manager.getSessionRuntimeDiagnostics().turnLock.lockedCount, 0);
});
