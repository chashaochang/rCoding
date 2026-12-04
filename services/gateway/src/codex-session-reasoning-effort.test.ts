import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ApprovalStore } from "./approval-store.js";
import { CodexProviderConfigService } from "./codex-provider-config-service.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { InputRequestStore } from "./input-request-store.js";
import { GatewayPersistence } from "./persistence.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionStore } from "./session-store.js";
import type { RemoteSession, SessionReasoningEffort } from "./session.js";
import { modelOptionsFromMetadata } from "./provider-model-discovery-adapters.js";

const efforts = ["low", "medium", "high", "xhigh", "max", "ultra"] as const;

function harness(defaultEffort?: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "rcoding-session-sol-reasoning-"));
  const config = loadGatewayConfig({
    CODEX_CONFIG_FILE: path.join(dir, "codex", "config.toml"),
  });
  const persistence = new GatewayPersistence(path.join(dir, "data"));
  persistence.saveCodexProviderConfig({
    providerName: "sol_provider",
    displayName: "Sol Provider",
    baseUrl: "https://example.com/v1",
    models: ["gpt-6.1-sol", "gpt-6.1-sol-preview"],
    modelsSource: "manual",
    updatedAt: "2026-09-30T00:00:00.000Z",
  });
  const provider = new CodexProviderConfigService(config, persistence, {
    loadBundledModelCatalog: async () => ({
      models: [{
        slug: "gpt-5.6-sol",
        supported_reasoning_levels: efforts.map((effort) => ({
          effort, description: effort,
        })),
      }],
    }),
  });
  const ready = provider.updateDiscoveredModels(modelOptionsFromMetadata([
    { id: "gpt-6.1-sol", supportedEffortLevels: [...efforts] },
    { id: "gpt-6.1-sol-preview" },
  ], "provider-api"));
  const session: RemoteSession = {
    id: "sol-session",
    provider: "codex",
    providerSessionId: "sol-thread",
    title: "Sol 推理强度测试",
    workspacePath: dir,
    status: "completed",
    canResume: true,
    resumeStatus: "resumable",
    command: "fake",
    args: [],
    prompt: "fake",
    createdAt: "2026-09-30T00:00:00.000Z",
    lastUpdatedAt: "2026-09-30T00:00:00.000Z",
  };
  const store = new SessionStore([session]);
  const threads: Record<string, unknown>[] = [];
  const turns: Record<string, unknown>[] = [];
  const settings: Record<string, unknown>[] = [];
  let threadSettingsCalls = 0;
  const client = {
    onNotification: () => {},
    onServerRequest: () => {},
    startThread: async (input: Record<string, unknown>) => {
      threads.push(input);
      return { thread: { id: "sol-new-thread" } };
    },
    resumeThread: async (_id: string, input: Record<string, unknown>) => {
      threads.push(input);
      return { thread: { id: session.providerSessionId } };
    },
    startTurn: async (input: Record<string, unknown>) => {
      turns.push(input);
      return `sol-turn-${turns.length}`;
    },
    forkThread: async () => ({
      thread: { id: "sol-fork-thread" }, reasoningEffort: "high",
    }),
    updateThreadSettings: async (threadId: string, input: Record<string, unknown>) => {
      threadSettingsCalls += 1;
      settings.push({ threadId, ...input });
    },
  };
  const manager = new CodexSessionManager(
    config, store, new ApprovalStore(), new InputRequestStore(),
    new SessionHistoryStore(), client as never,
    undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined,
    {
      supportsServiceTier: async () => false,
      getDefaultReasoningEffort: async (_provider, model) =>
        model === "gpt-6.1-sol" ? defaultEffort : undefined,
      supportsReasoningEffort: async (sessionProvider, model, effort) =>
        sessionProvider === "codex"
        && await provider.supportsModelReasoningEffort(model, effort),
    },
  );
  return {
    manager, store, session, threads, turns, settings, ready,
    threadSettingsCalls: () => threadSettingsCalls,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("人工默认档位参与新建与继续执行，显式档位优先", async () => {
  const h = harness("high");
  try {
    await h.ready;
    const created = await h.manager.startSession({ workspacePath: h.session.workspacePath,
      prompt: "默认推理测试", runtimeConfig: { model: "gpt-6.1-sol" } });
    assert.equal(created.reasoningEffort, "high");
    assert.equal(h.turns[0]?.reasoningEffort, "high");
    const explicit = await h.manager.startSession({ workspacePath: h.session.workspacePath,
      prompt: "显式推理测试", runtimeConfig: { model: "gpt-6.1-sol", reasoningEffort: "low" } });
    assert.equal(explicit.reasoningEffort, "low");
    await h.manager.updateSessionRuntimeConfig(h.session.id, { model: "gpt-6.1-sol", reasoningEffort: null });
    const continued = await h.manager.continueSession({ sessionId: h.session.id, prompt: "继续" });
    assert.equal(continued?.reasoningEffort, "high");
    assert.equal(h.turns[2]?.reasoningEffort, "high");
  } finally { h.cleanup(); }
});

test("人工默认档位也必须经过支持性校验，不能静默忽略", async () => {
  const h = harness("not-supported");
  try {
    await h.ready;
    await assert.rejects(h.manager.startSession({ workspacePath: h.session.workspacePath,
      prompt: "无效默认档位", runtimeConfig: { model: "gpt-6.1-sol" } }), /不支持/);
    assert.equal(h.turns.length, 0);
  } finally { h.cleanup(); }
});

for (const effort of [undefined, ...efforts]) {
  test(`GPT-6.1 Sol 新建会话原样传递 ${effort ?? "默认"} 推理配置`, async () => {
    const h = harness();
    try {
      await h.ready;
      const created = await h.manager.startSession({
        workspacePath: h.session.workspacePath,
        prompt: "测试新建轮次",
        runtimeConfig: { model: "gpt-6.1-sol", reasoningEffort: effort },
      });
      assert.equal(created.modelOverride, "gpt-6.1-sol");
      assert.equal(created.reasoningEffort, effort);
      assert.equal(h.threads[0]?.model, "gpt-6.1-sol");
      assert.equal(h.turns[0]?.model, "gpt-6.1-sol");
      assert.equal(h.turns[0]?.reasoningEffort, effort);
    } finally {
      h.cleanup();
    }
  });

  test(`GPT-6.1 Sol 保存 ${effort ?? "默认"} 后继续轮次不丢失配置`, async () => {
    const h = harness();
    try {
      await h.ready;
      const updated = await h.manager.updateSessionRuntimeConfig(h.session.id, {
        model: "gpt-6.1-sol", reasoningEffort: effort,
      });
      assert.equal(updated?.modelOverride, "gpt-6.1-sol");
      assert.equal(updated?.reasoningEffort, effort);
      assert.equal(h.threadSettingsCalls(), 0);
      const continued = await h.manager.continueSession({
        sessionId: h.session.id,
        prompt: "测试继续轮次",
      });
      assert.equal(continued?.reasoningEffort, effort);
      assert.equal(h.store.getSessionById(h.session.id)?.reasoningEffort, effort);
      assert.equal(h.threads[0]?.model, "gpt-6.1-sol");
      assert.equal(h.turns[0]?.model, "gpt-6.1-sol");
      assert.equal(h.turns[0]?.reasoningEffort, effort);
    } finally {
      h.cleanup();
    }
  });
}

test("未知相似型号拒绝扩展档位，已收录 Sol 仍拒绝 none/minimal", async () => {
  const h = harness();
  try {
    await h.ready;
    for (const effort of efforts.filter((value) => !["low", "medium", "high"].includes(value))) {
      await assert.rejects(
        h.manager.updateSessionRuntimeConfig(h.session.id, {
          model: "gpt-6.1-sol-preview", reasoningEffort: effort,
        }),
        new RegExp(`不支持 ${effort} 推理强度`),
      );
    }
    for (const effort of ["none", "minimal"] as SessionReasoningEffort[]) {
      await assert.rejects(
        h.manager.updateSessionRuntimeConfig(h.session.id, {
          model: "gpt-6.1-sol", reasoningEffort: effort,
        }),
        new RegExp(`不支持 ${effort} 推理强度`),
      );
    }
    assert.equal(h.turns.length, 0);
    assert.equal(h.store.getSessionById(h.session.id)?.reasoningEffort, undefined);
  } finally {
    h.cleanup();
  }
});

test("选择默认显式清除历史 effort，并在继续轮次时不重新继承", async () => {
  const h = harness();
  try {
    await h.ready;
    await h.manager.updateSessionRuntimeConfig(h.session.id, {
      model: "gpt-6.1-sol", reasoningEffort: "high",
    });
    const continued = await h.manager.continueSession({
      sessionId: h.session.id, prompt: "恢复默认",
      runtimeConfig: { reasoningEffort: null },
    });
    assert.equal(continued?.reasoningEffort, undefined);
    assert.equal(h.turns[0]?.reasoningEffort, undefined);
    assert.deepEqual(h.settings, [{ threadId: "sol-thread", reasoningEffort: null }]);
  } finally { h.cleanup(); }
});

test("分叉选择默认同时清除源会话覆盖及底层继承档位", async () => {
  const h = harness();
  try {
    await h.ready;
    await h.manager.updateSessionRuntimeConfig(h.session.id, {
      model: "gpt-6.1-sol", reasoningEffort: "high",
    });
    const forked = await h.manager.forkSession({
      sessionId: h.session.id, prompt: "分叉使用默认档位",
      runtimeConfig: { reasoningEffort: null },
    });
    assert.equal(forked?.providerSessionId, "sol-fork-thread");
    assert.equal(forked?.reasoningEffort, undefined);
    assert.equal(h.turns[0]?.reasoningEffort, undefined);
    assert.deepEqual(h.settings, [{ threadId: "sol-fork-thread", reasoningEffort: null }]);
    assert.equal(h.store.getSessionById(h.session.id)?.reasoningEffort, "high");
  } finally { h.cleanup(); }
});
