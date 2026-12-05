import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { type TestContext } from "node:test";
import { AgentContentStore } from "./agent-content-store.js";
import { ApprovalStore } from "./approval-store.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { DevecoCodeRuntimeClient } from "./deveco-code-runtime-client.js";
import { InputRequestStore } from "./input-request-store.js";
import { GatewayPersistence } from "./persistence.js";
import type { ServerMessage } from "./protocol.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionProviderResolver } from "./session-provider-resolver.js";
import { SessionStore } from "./session-store.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";
import { resolveConsoleProviderCapabilities } from "./console-assets/console-provider-capabilities.js";
import { sessionMessageViews } from "./console-assets/console-utils.js";

const fixture = fileURLToPath(new URL("../test-fixtures/deveco-acp.mjs", import.meta.url));

function waitForExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => child.once("exit", () => resolve()));
}

function nextEvent<K extends ServerMessage["type"]>(manager: CodexSessionManager, type: K) {
  return new Promise<Extract<ServerMessage, { type: K }>>((resolve) => {
    const unsubscribe = manager.onSessionEvent((event) => {
      if (event.type !== type) return;
      unsubscribe();
      resolve(event as Extract<ServerMessage, { type: K }>);
    });
  });
}

async function createHarness(t: TestContext, mode = "resume") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-deveco-int-"));

  const cwd = await fs.realpath(await fs.mkdtemp(path.join(root, "workspace-")));
  const dataDir = path.join(root, "data");
  const config = {
    ...loadGatewayConfig({ HOME: root, USERPROFILE: root, GATEWAY_CODEX_RUNTIME_DIR: path.join(root, "codex") }),
    dataDir,
    allowedFilesystemRoots: [path.dirname(cwd)],
  };
  const disk = new GatewayPersistence(dataDir);
  const sessions = new SessionStore(disk.loadSessions(), (list) => disk.saveSessions(list));
  const approvals = new ApprovalStore(
    disk.loadApprovals(),
    disk.loadApprovalRules(),
    (id, requests) => disk.saveApprovalsBySession(id, requests),
  );
  const history = new SessionHistoryStore({
    loadSessionHistorySnapshot: (id, limit, cursor) => disk.loadSessionHistorySnapshot(id, limit, cursor),
    flushSessionHistory: (id) => disk.flushSessionHistory(id),
    deleteSessionHistory: (id) => disk.deleteSessionHistory(id),
  }, (id, entry) => disk.appendSessionHistory(id, entry));
  const providers = new UnifiedProviderConfigService(disk);
  const children: ChildProcess[] = [];
  const runtime = new DevecoCodeRuntimeClient({
    cwd,
    spawn: (_command, args, options) => {
      const child = spawn(process.execPath, [fixture, ...args, mode], options);
      children.push(child);
      return child;
    },
  });
  providers.registerRuntimeTester("deveco-code", () => runtime.testConfig());
  const manager = new CodexSessionManager(
    config,
    sessions,
    approvals,
    new InputRequestStore(),
    history,
    {
      onNotification() {},
      onServerRequest() {},
      listThreads: async () => assert.fail("DevEco Code 不得回退到 Codex"),
    } as never,
    undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    {
      devecoCodeClient: runtime,
      providerResolver: new SessionProviderResolver(providers),
      contentStore: new AgentContentStore(path.join(dataDir, "agent-content")),
      flushDevecoCodeBinding: () => disk.flushSessions(),
    },
  );

  t.after(async () => {
    const exits = children.map((child) => waitForExit(child));
    await runtime.shutdown();
    await Promise.all(exits);
    await Promise.all([manager.flushAgentPersistence(), disk.flushSessions(), disk.flushSessionHistory()]);
    await fs.rm(root, { recursive: true, force: true });
  });

  return {
    cwd,
    manager,
    providers,
    trace: async () => (await fs.readFile(path.join(cwd, "acp-trace.jsonl"), "utf8")).trim().split("\n").map(JSON.parse),
  };
}

test("CodexSessionManager 贯通 DevEco Code 初始、续聊与运行中权限模式变更", { timeout: 10_000 }, async (t) => {
  const h = await createHarness(t);
  const provider = h.providers.create({ type: "deveco-code", displayName: "DevEco Code" });

  // 1. 新建会话传入 permissionMode=full，首轮应直接自动使用 global-allow 放行且持久化为 full。
  let finished = nextEvent(h.manager, "session-finished");
  const started = await h.manager.startSession({
    prompt: "approval-allow",
    workspacePath: h.cwd,
    provider: "deveco-code",
    providerConfig: provider,
    runtimeConfig: { permissionMode: "full" },
  });
  await finished;
  assert.equal(h.manager.getSessionById(started.id)?.permissionMode, "full");
  let permissionResults = (await h.trace()).filter((entry) => entry.method === "permission-result");
  assert.equal(permissionResults.at(-1)?.params.outcome.optionId, "global-allow");

  // 2. 续聊传入 permissionMode=auto，应自动单次放行且将 auto 持久化到会话。
  finished = nextEvent(h.manager, "session-finished");
  await h.manager.continueSession({
    sessionId: started.id,
    prompt: "approval-allow",
    runtimeConfig: { permissionMode: "auto" },
  });
  await finished;
  assert.equal(h.manager.getSessionById(started.id)?.permissionMode, "auto");
  permissionResults = (await h.trace()).filter((entry) => entry.method === "permission-result");
  assert.equal(permissionResults.at(-1)?.params.outcome.optionId, "local-allow");

  // 3. 发起两段审批轮次（初始 ask），在首段人工审批时通过 manager 运行中切到 auto，第二段应自动放行。
  await h.manager.updateSessionRuntimeConfig(started.id, { permissionMode: "ask" });
  assert.equal(h.manager.getSessionById(started.id)?.permissionMode, "ask");
  const approvalRequested = nextEvent(h.manager, "approval-requested");
  finished = nextEvent(h.manager, "session-finished");
  await h.manager.continueSession({
    sessionId: started.id,
    prompt: "approval-two-step",
  });
  const firstApproval = await approvalRequested;
  await h.manager.updateSessionRuntimeConfig(started.id, { permissionMode: "auto" });
  const resolved = await h.manager.resolveApproval(started.id, firstApproval.payload.approval.id, "approved");
  assert.equal(resolved?.status, "approved");
  const done = await finished;
  assert.equal(done.payload.session.status, "completed");
  assert.equal(h.manager.getSessionById(started.id)?.permissionMode, "auto");
  permissionResults = (await h.trace()).filter((entry) => entry.method === "permission-result");
  assert.equal(permissionResults.length, 4);
  assert.equal(permissionResults.at(-1)?.params.outcome.optionId, "local-allow");
});

test("Console 前端对 DevEco Code 权限能力与 deveco-code/notice 渲染保持一致", () => {
  const caps = resolveConsoleProviderCapabilities({ providerType: "deveco-code" });
  assert.deepEqual(caps.runtimeConfig.permissionModes, ["ask", "auto", "full"]);

  const views = sessionMessageViews([
    {
      type: "session-output",
      sessionId: "sess-dc",
      timestamp: "2026-11-27T11:30:00.000Z",
      payload: {
        sessionId: "sess-dc",
        stream: "event",
        eventType: "deveco-code/notice",
        chunk: "",
        jsonPayload: {
          sourceProvider: "deveco-code",
          turnId: "turn-1",
          message: "模型目录已刷新",
        },
      },
    },
  ]);
  assert.equal(views.length, 1);
  assert.equal(views[0]?.label, "提示");
  assert.equal(views[0]?.text, "模型目录已刷新");
});
