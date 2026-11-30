import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import { PiAgentRuntimeClient } from "./pi-agent-runtime-client.js";
import type { PiAgentSdkInstaller } from "./pi-agent-sdk-installer.js";
import type { PiAgentProviderConfig } from "./provider-config.js";

const root = mkdtempSync(path.join(os.tmpdir(), "pi-runtime-unit-"));
after(() => rmSync(root, { recursive: true, force: true }));
const gatewayConfig = { dataDir: root } as ConstructorParameters<typeof PiAgentRuntimeClient>[0];
// 使用持久化/资源加载的最小契约替身；真实 SDK 另有回环集成测试。
function lifecycleSdk<T extends { createAgentSession: (...args: any[]) => Promise<any> }>(sdk: T) {
  return { ...sdk,
    SessionManager: {
      inMemory: () => ({}),
      create: (_cwd: string, directory: string) => ({ getSessionFile: () => path.join(directory, "session.jsonl") }),
      open: () => ({}),
    },
    DefaultResourceLoader: class { async reload() {} },
    createAgentSession: async (...args: any[]) => {
      const result = await sdk.createAgentSession(...args);
      return { ...result, session: { abort: async () => {}, ...result.session } };
    },
  };
}

test('Pi 分支锁阻止并发续聊，SDK加载失败后释放且不安装', async () => {
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const client = new PiAgentRuntimeClient(gatewayConfig, () => piProvider('one'), { sdkInstaller: {
    loadInstalled: async () => { await gate; return undefined; },
    load: async () => { throw new Error('must not install'); },
  } as unknown as PiAgentSdkInstaller });
  const input = { sourceSessionId: 'source', providerSessionId: 'invalid', targetSessionId: 'target', providerId: 'one', workspacePath: root };
  const first = client.branchSession(input);
  const failed = assert.rejects(first, /未安装/);
  await assert.rejects(client.startTurn({ sessionId: 'source', workspacePath: root, prompt: 'late' }), /正在分支/);
  await assert.rejects(client.branchSession(input), /空闲/);
  release(); await failed;
  await assert.rejects(client.branchSession(input), /未安装/);
});

test('PI 会话配置校验只用离线SDK，不安装、不刷新或创建执行会话', async () => {
  let installs = 0;
  const sdk = { ModelRuntime: { create: async () => ({ registerProvider: () => {}, setRuntimeApiKey: async () => {}, getModel: (_provider: string, id: string) => id === 'valid' ? { id } : undefined }) },
    getSupportedThinkingLevels: () => ['off', 'high'] };
  const client = new PiAgentRuntimeClient(gatewayConfig, undefined, { sdkInstaller: {
    loadInstalled: async () => sdk, load: async () => { installs++; throw new Error('network'); },
  } as unknown as PiAgentSdkInstaller });
  await client.validateSessionConfig(piProvider('one'), 'valid', 'high');
  await assert.rejects(client.validateSessionConfig(piProvider('one'), 'missing', 'high'), /模型不可用/);
  await assert.rejects(client.validateSessionConfig(piProvider('one'), 'valid', 'NativeDeep'), /推理档位/);
  assert.equal(installs, 0);
});

test("PI 元数据发现只读取已安装 SDK，未安装时不调用安装入口", async () => {
  let loads = 0;
  const client = new PiAgentRuntimeClient(gatewayConfig, undefined, {
    sdkInstaller: {
      loadInstalled: async () => undefined,
      load: async () => { loads++; throw new Error("must not install"); },
    } as unknown as PiAgentSdkInstaller,
  });
  await assert.rejects(client.discoverModels(piProvider("one"), new AbortController().signal),
    /pi_agent_not_installed/);
  assert.equal(loads, 0);
});

test("PI SDK 元数据返回原生档位且实际会话使用用户覆盖", async () => {
  let thinking: unknown;
  let credentialsReady = false;
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => { finish = resolve; });
  const model = { id: "one-model" };
  const sdk = {
    ModelRuntime: { create: async () => ({
      registerProvider: () => {},
      setRuntimeApiKey: async (_provider: string, apiKey: string) => {
        assert.equal(apiKey, "one-key");
        credentialsReady = true;
      },
      getModel: () => model,
      getModels: () => [model],
      refresh: async () => { assert.equal(credentialsReady, true); },
    }) },
    getSupportedThinkingLevels: () => ["off", "high", "NativeDeep"],
    SessionManager: { inMemory: () => ({}) },
    createAgentSession: async (options: Record<string, unknown>) => {
      thinking = options.thinkingLevel;
      return { session: {
        subscribe: () => () => {},
        prompt: async () => {},
        getAvailableThinkingLevels: () => ["off", "high", "NativeDeep"],
      } };
    },
  };
  const client = new PiAgentRuntimeClient(gatewayConfig, undefined, {
    sdkLoader: async () => lifecycleSdk(sdk),
    sdkInstaller: { loadInstalled: async () => sdk } as unknown as PiAgentSdkInstaller,
  });
  const models = await client.discoverModels(piProvider("one"), new AbortController().signal);
  assert.deepEqual(models[0]?.supportedReasoningEfforts, ["off", "high", "NativeDeep"]);
  client.onEvent((event) => { if (event.type === "finished") finish(); });
  await client.startTurn({
    sessionId: "one", workspacePath: "/tmp", prompt: "hello",
    reasoningEffort: "NativeDeep", providerConfig: piProvider("one"),
  });
  await finished;
  assert.equal(thinking, "NativeDeep");
});

test("PI 显式模型名单过滤 SDK 内置目录并保留模型定义", async () => {
  let runtimeModels: Array<Record<string, unknown>> = [
    { id: "one-model", name: "One" },
    { id: "sdk-extra", name: "SDK Extra" },
  ];
  const runtime = {
    registerProvider: (_providerId: string, config: Record<string, unknown>) => {
      if (Array.isArray(config.models)) {
        runtimeModels = config.models as Array<Record<string, unknown>>;
      }
    },
    setRuntimeApiKey: async () => {},
    getModel: (_providerId: string, id: string) =>
      runtimeModels.find((model) => model.id === id),
    getModels: () => runtimeModels,
    refresh: async () => {},
  };
  const sdk = {
    ModelRuntime: { create: async () => runtime },
    getSupportedThinkingLevels: () => ["high"],
  };
  const client = new PiAgentRuntimeClient(gatewayConfig, undefined, {
    sdkInstaller: { loadInstalled: async () => sdk } as unknown as PiAgentSdkInstaller,
  });

  const models = await client.discoverModels(
    piProvider("catalog-filter", {
      models: ["one-model"],
      defaultModel: "one-model",
      modelDefinitions: [{ id: "custom-model", name: "Custom" }],
    }),
    new AbortController().signal,
  );

  assert.deepEqual(models.map((model) => model.id), ["one-model", "custom-model"]);
  assert.equal(models.some((model) => model.id === "sdk-extra"), false);
});

test("PI 未配置显式模型名单时保留 SDK 目录兼容回退", async () => {
  const sdkModels = [
    { id: "sdk-one", name: "SDK One" },
    { id: "sdk-two", name: "SDK Two" },
  ];
  const sdk = {
    ModelRuntime: {
      create: async () => ({
        registerProvider: () => {},
        setRuntimeApiKey: async () => {},
        getModel: (_provider: string, id: string) => sdkModels.find((model) => model.id === id),
        getModels: () => sdkModels,
        refresh: async () => {},
      }),
    },
    getSupportedThinkingLevels: () => ["high"],
  };
  const client = new PiAgentRuntimeClient(gatewayConfig, undefined, {
    sdkInstaller: { loadInstalled: async () => sdk } as unknown as PiAgentSdkInstaller,
  });

  const models = await client.discoverModels(
    piProvider("catalog-fallback", { models: [], defaultModel: "" }),
    new AbortController().signal,
  );

  assert.deepEqual(models.map((model) => model.id), ["sdk-one", "sdk-two"]);
});

test("PI Provider默认和显式档位都在创建会话前校验，不让SDK静默降档", async () => {
  for (const explicit of [undefined, "max"]) {
    let sessions = 0, prompts = 0;
    const sdk = lifecycleSdk({
      getSupportedThinkingLevels: () => ["off", "high"],
      ModelRuntime: { create: async () => ({ registerProvider: () => {}, setRuntimeApiKey: async () => {},
        getModel: () => ({ id: "one-model" }) }) },
      createAgentSession: async () => { sessions++; return { session: { subscribe: () => () => {},
        thinkingLevel: "high", getAvailableThinkingLevels: () => ["off", "high"],
        prompt: async () => { prompts++; } } }; },
    });
    const client = new PiAgentRuntimeClient(gatewayConfig, undefined, { sdkLoader: async () => sdk });
    const finished = new Promise<any>(resolve => client.onEvent(event => { if (event.type === "finished") resolve(event); }));
    await client.startTurn({ sessionId: `invalid-${explicit ?? 'default'}`, workspacePath: root,
      prompt: "hello", providerConfig: piProvider("one", { thinkingLevel: "max" }), reasoningEffort: explicit });
    const result = await finished;
    assert.equal(result.exitStatus, "error");
    assert.match(result.errorMessage, /推理档位/);
    assert.equal(sessions, 0);
    assert.equal(prompts, 0);
  }
});

test("PI 复核SDK实际档位，允许显式覆盖Provider默认并拒绝意外降档", async () => {
  for (const input of [{ actual: "max", explicit: undefined, ok: true },
    { actual: "high", explicit: "high", ok: true }, { actual: "high", explicit: undefined, ok: false }]) {
    let prompts = 0;
    const sdk = lifecycleSdk({
      getSupportedThinkingLevels: () => ["off", "high", "max"],
      ModelRuntime: { create: async () => ({ registerProvider: () => {}, setRuntimeApiKey: async () => {},
        getModel: () => ({ id: "one-model" }) }) },
      createAgentSession: async (options: Record<string, unknown>) => {
        assert.equal(options.thinkingLevel, input.explicit ?? "max");
        return { session: { subscribe: () => () => {}, thinkingLevel: input.actual,
          getAvailableThinkingLevels: () => ["off", "high", "max"], prompt: async () => { prompts++; } } };
      },
    });
    const client = new PiAgentRuntimeClient(gatewayConfig, undefined, { sdkLoader: async () => sdk });
    const finished = new Promise<any>(resolve => client.onEvent(event => { if (event.type === "finished") resolve(event); }));
    await client.startTurn({ sessionId: `actual-${input.actual}-${input.explicit ?? 'default'}`, workspacePath: root,
      prompt: "hello", providerConfig: piProvider("one", { thinkingLevel: "max" }), reasoningEffort: input.explicit });
    assert.equal((await finished).exitStatus, input.ok ? "completed" : "error");
    assert.equal(prompts, input.ok ? 1 : 0);
  }
});

test("PI Agent 禁用时拒绝启动且无活动权限请求", async () => {
  const client = new PiAgentRuntimeClient(gatewayConfig, () => undefined);
  await assert.rejects(
    client.startTurn({ sessionId: "s", workspacePath: ".", prompt: "hello" }),
    /未启用/,
  );
  await assert.rejects(client.interruptSession("s"), /没有活动任务/);
  assert.equal(client.resolvePermission("missing", "approved"), false);
});

function piProvider(
  id: string,
  input: Partial<PiAgentProviderConfig> = {},
): PiAgentProviderConfig {
  return {
    id,
    type: "pi-agent",
    displayName: id,
    baseUrl: `https://${id}.example.com/v1`,
    apiKey: `${id}-key`,
    models: [`${id}-model`],
    modelsSource: "manual",
    updatedAt: "2026-09-08T00:00:00.000Z",
    order: 0,
    enabled: true,
    modelProvider: id,
    defaultModel: `${id}-model`,
    thinkingLevel: "high",
    trustMode: "manual",
    approvedTools: ["read", "bash"],
    ...input,
  };
}

test("PI Agent 每轮使用独立 Provider 快照注入模型、密钥和工具范围", async () => {
  const registered: Array<{ providerId: string; config: Record<string, unknown> }> = [];
  const apiKeys: Array<{ providerId: string; apiKey: string }> = [];
  const created: Array<Record<string, unknown>> = [];
  let fallbackReads = 0;
  let finishedCount = 0;
  let resolveFinished: (() => void) | undefined;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });
  const modelRuntime = {
    registerProvider(providerId: string, config: Record<string, unknown>) {
      registered.push({ providerId, config });
    },
    async setRuntimeApiKey(providerId: string, apiKey: string) {
      apiKeys.push({ providerId, apiKey });
    },
    getModel(providerId: string, modelId: string) {
      return { provider: providerId, id: modelId };
    },
  };
  const sdk = {
    ModelRuntime: { create: async () => modelRuntime },
    SessionManager: { inMemory: () => ({ kind: "memory" }) },
    createAgentSession: async (options: Record<string, unknown>) => {
      created.push(options);
      return {
        session: {
          subscribe: () => () => {},
          prompt: async () => {},
          dispose: () => {},
        },
      };
    },
  };
  const client = new PiAgentRuntimeClient(
    gatewayConfig,
    () => {
      fallbackReads += 1;
      return piProvider("fallback");
    },
    { sdkLoader: async () => lifecycleSdk(sdk) },
  );
  client.onEvent((event) => {
    if (event.type === "finished") {
      finishedCount += 1;
      if (finishedCount === 2) resolveFinished?.();
    }
  });
  const firstProvider = piProvider("provider-a", { modelDefinitions: [{ id: "provider-a-model", compat: { supportsStrictMode: false } }] });
  const secondProvider = piProvider("provider-b", {
    thinkingLevel: "low",
    approvedTools: ["read"],
  });

  await client.startTurn({
    sessionId: "session-a",
    workspacePath: "/workspace/a",
    prompt: "a",
    providerConfig: firstProvider,
  });
  firstProvider.apiKey = "mutated-key";
  firstProvider.approvedTools?.push("write");
  firstProvider.modelDefinitions![0]!.compat!.supportsStrictMode = true;
  await client.startTurn({
    sessionId: "session-b",
    workspacePath: "/workspace/b",
    prompt: "b",
    providerConfig: secondProvider,
  });
  await finished;

  assert.equal(fallbackReads, 0);
  // 会话准备包含异步文件读取，创建完成顺序不能代表 Provider 归属。
  created.sort((a, b) => String((a.model as any)?.provider).localeCompare(String((b.model as any)?.provider)));
  apiKeys.sort((a, b) => a.providerId.localeCompare(b.providerId));
  registered.sort((a, b) => a.providerId.localeCompare(b.providerId));
  assert.equal(created.length, 2);
  assert.deepEqual(apiKeys, [
    { providerId: "provider-a", apiKey: "provider-a-key" },
    { providerId: "provider-b", apiKey: "provider-b-key" },
  ]);
  assert.equal(registered[0]?.providerId, "provider-a");
  assert.equal(registered[0]?.config.baseUrl, "https://provider-a.example.com/v1");
  assert.equal((registered[0]?.config.models as any[])[0]?.compat.supportsStrictMode, false);
  assert.equal(registered[1]?.providerId, "provider-b");
  assert.deepEqual(created[0]?.model, {
    provider: "provider-a",
    id: "provider-a-model",
  });
  assert.deepEqual(created[0]?.tools, ["read", "bash"]);
  assert.equal(created[0]?.thinkingLevel, "high");
  assert.deepEqual(created[1]?.model, {
    provider: "provider-b",
    id: "provider-b-model",
  });
  assert.deepEqual(created[1]?.tools, ["read"]);
  assert.equal(created[1]?.thinkingLevel, "low");
});

test("PI Agent 未配置具体模型时交给 SDK 选择默认模型", async () => {
  let getModelCalls = 0;
  let createdOptions: Record<string, unknown> | undefined;
  const sdk = {
    ModelRuntime: {
      create: async () => ({
        registerProvider: () => {},
        setRuntimeApiKey: async () => {},
        getModel: () => {
          getModelCalls += 1;
          return { id: "unexpected" };
        },
      }),
    },
    SessionManager: { inMemory: () => ({ kind: "memory" }) },
    createAgentSession: async (options: Record<string, unknown>) => {
      createdOptions = options;
      return {
        session: {
          subscribe: () => () => {},
          prompt: async () => {},
          dispose: () => {},
        },
      };
    },
  };
  const client = new PiAgentRuntimeClient(
    gatewayConfig,
    () => piProvider("runtime-default", { defaultModel: "", models: [] }),
    { sdkLoader: async () => lifecycleSdk(sdk) },
  );

  const finished = new Promise<void>(resolve => client.onEvent(e => { if (e.type === "finished") {
    assert.equal(e.exitStatus, "completed"); resolve();
  } }));
  await client.startTurn({
    sessionId: "runtime-default-session",
    workspacePath: "/workspace/runtime-default",
    prompt: "hello",
  });

  await finished;
  assert.equal(getModelCalls, 0);
  assert.equal(createdOptions?.model, undefined);
});

test("PI Agent 实际会话通过隔离安装器按需加载 SDK", async () => {
  let loadCount = 0;
  let resolveFinished: (() => void) | undefined;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });
  const sdk = {
    ModelRuntime: {
      create: async () => ({
        registerProvider: () => {},
        setRuntimeApiKey: async () => {},
        getModel: () => ({ id: "model" }),
      }),
    },
    SessionManager: { inMemory: () => ({}) },
    createAgentSession: async () => ({
      session: {
        subscribe: () => () => {},
        prompt: async () => {},
        dispose: () => {},
      },
    }),
  };
  const installer = {
    isInstalled: async () => false,
    load: async () => {
      loadCount += 1;
      return lifecycleSdk(sdk);
    },
  } as unknown as PiAgentSdkInstaller;
  const client = new PiAgentRuntimeClient(
    gatewayConfig,
    () => piProvider("on-demand"),
    { sdkInstaller: installer },
  );
  client.onEvent((event) => {
    if (event.type === "finished") {
      resolveFinished?.();
    }
  });

  await client.startTurn({
    sessionId: "on-demand-session",
    workspacePath: "/workspace/on-demand",
    prompt: "hello",
  });
  await finished;

  assert.equal(loadCount, 1);
});

test("PI 准备阶段取消不加载 SDK，同会话互斥及 16 会话上限", { timeout: 5000 }, async () => {
  let loads = 0;
  const client = new PiAgentRuntimeClient(gatewayConfig, () => piProvider("limits"), {
    sdkLoader: async () => { loads++; throw new Error("must not load"); },
  });
  const terminal: string[] = [];
  let complete!: () => void;
  const done = new Promise<void>(resolve => { complete = resolve; });
  client.onEvent(event => {
    if (event.type !== "finished") return;
    assert.equal(event.exitStatus, "cancelled");
    terminal.push(event.sessionId);
    if (terminal.length === 16) complete();
  });
  const input = { workspacePath: root, prompt: "synthetic" };
  await assert.rejects(client.startTurn({ ...input, sessionId: "too-long", prompt: "x".repeat(1_048_577) }), /输入过长/);
  for (let i = 0; i < 16; i++) await client.startTurn({ ...input, sessionId: `limit-${i}` });
  await assert.rejects(client.startTurn({ ...input, sessionId: "limit-0" }), /已有活动任务/);
  await assert.rejects(client.startTurn({ ...input, sessionId: "overflow" }), /上限/);
  for (let i = 0; i < 16; i++) await client.interruptSession(`limit-${i}`);
  await done;
  assert.equal(loads, 0);
  assert.equal(new Set(terminal).size, 16);
  await assert.rejects(client.interruptSession("limit-0"), /没有活动任务/);
});

test("PI Agent 按需安装失败时只向用户返回固定提示", async () => {
  let resolveFinished: (() => void) | undefined;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });
  const events: Array<{ type: string; errorMessage?: string }> = [];
  const installer = {
    isInstalled: async () => false,
    load: async () => {
      throw new Error("pi_agent_install_failed");
    },
  } as unknown as PiAgentSdkInstaller;
  const client = new PiAgentRuntimeClient(
    gatewayConfig,
    () => piProvider("failed-install"),
    { sdkInstaller: installer },
  );
  client.onEvent((event) => {
    events.push({
      type: event.type,
      ...(event.type === "finished" ? { errorMessage: event.errorMessage } : {}),
    });
    if (event.type === "finished") resolveFinished?.();
  });

  await client.startTurn({
    sessionId: "failed-install-session",
    workspacePath: "/workspace/failed-install",
    prompt: "hello",
  });
  await finished;

  const failed = events.find((event) => event.type === "finished");
  assert.equal(
    failed?.errorMessage,
    "PI Agent 组件安装失败，请检查网络连接或 Gateway 运行权限后重试。",
  );
  assert.doesNotMatch(
    failed?.errorMessage ?? "",
    /npm|node_modules|\/tmp|EACCES|pi_agent_install_failed/,
  );
});
