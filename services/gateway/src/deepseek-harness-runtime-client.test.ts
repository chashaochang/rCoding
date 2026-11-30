import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { ChildProcess, spawn } from "node:child_process";
import { DeepSeekHarnessRuntimeClient } from "./deepseek-harness-runtime-client.js";
import type { DeepSeekHarnessRemoteRuntimeClient } from "./deepseek-harness-remote-runtime-client.js";
import type { DeepSeekHarnessProviderConfig } from "./provider-config.js";

function fakeProcess() {
  const child = new EventEmitter() as EventEmitter & Partial<ChildProcess> & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    killedCount: number;
  };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = Object.assign(new EventEmitter(), {
    write: () => true,
    end: () => child.emit("exit", 0),
  }) as never;
  child.killedCount = 0;
  child.kill = () => {
    child.killedCount += 1;
    return true;
  };
  return child;
}

const gatewayConfig = {} as ConstructorParameters<typeof DeepSeekHarnessRuntimeClient>[0];

test("DeepSeek Harness 禁用时拒绝启动且权限解析保持有界", async () => {
  const client = new DeepSeekHarnessRuntimeClient(gatewayConfig, () => undefined);
  await assert.rejects(
    client.startTurn({ sessionId: "s", workspacePath: ".", prompt: "hello" }),
    /未启用/,
  );
  await assert.rejects(client.interruptSession("s"), /没有活动任务/);
  assert.equal(client.resolvePermission("missing", "rejected"), false);
});

test("DeepSeek Harness 配置探针使用草稿命令并返回 stderr 错误", async () => {
  const child = fakeProcess();
  let invokedCommand = "";
  const client = new DeepSeekHarnessRuntimeClient(gatewayConfig, undefined, {
    spawnCommand: ((command) => {
      invokedCommand = String(command);
      queueMicrotask(() => {
        child.stderr.emit("data", Buffer.from("not installed\n"));
        child.emit("exit", 127);
      });
      return child as ChildProcess;
    }) as typeof spawn,
    configTestTimeoutMs: 50,
  });

  assert.deepEqual(await client.testConfig("custom-dsh"), {
    ok: false,
    command: "custom-dsh",
    version: undefined,
    message: "not installed",
  });
  assert.equal(invokedCommand, "custom-dsh");
});

function harnessProvider(
  id: string,
  input: Partial<DeepSeekHarnessProviderConfig> = {},
): DeepSeekHarnessProviderConfig {
  return {
    id,
    type: "deepseek-harness",
    displayName: id,
    apiKey: `${id}-key`,
    models: [`${id}-model`],
    modelsSource: "manual",
    updatedAt: "2026-09-08T00:00:00.000Z",
    order: 0,
    enabled: true,
    command: `/opt/${id}/dsh`,
    homePath: `/home/${id}`,
    defaultModel: `${id}-model`,
    ...input,
  };
}

test("DeepSeek Harness 每轮固定使用会话 Provider 且不注入模型密钥", async () => {
  const launches: Array<{
    command: string;
    args: readonly string[];
    options: Record<string, unknown>;
  }> = [];
  let fallbackReads = 0;
  const client = new DeepSeekHarnessRuntimeClient(
    gatewayConfig,
    () => {
      fallbackReads += 1;
      return harnessProvider("fallback");
    },
    {
      spawnCommand: ((command, args, options) => {
        launches.push({
          command: String(command),
          args: args ?? [],
          options: options as Record<string, unknown>,
        });
        return fakeProcess() as ChildProcess;
      }) as typeof spawn,
    },
  );
  const firstProvider = harnessProvider("provider-a");
  const secondProvider = harnessProvider("provider-b");

  await client.startTurn({
    sessionId: "session-a",
    workspacePath: "/workspace/a",
    prompt: "a",
    providerConfig: firstProvider,
  });
  firstProvider.command = "/mutated/dsh";
  firstProvider.apiKey = "mutated-key";
  await client.startTurn({
    sessionId: "session-b",
    workspacePath: "/workspace/b",
    prompt: "b",
    providerConfig: secondProvider,
  });

  assert.equal(fallbackReads, 0);
  assert.equal(launches[0]?.command, "/opt/provider-a/dsh");
  assert.deepEqual(launches[0]?.args, ["--mode", "json", "--model", "provider-a-model"]);
  assert.equal(
    (launches[0]?.options.env as NodeJS.ProcessEnv | undefined)?.DEEPSEEK_API_KEY,
    undefined,
  );
  assert.equal(
    (launches[0]?.options.env as NodeJS.ProcessEnv | undefined)?.DSH_HOME,
    "/home/provider-a",
  );
  assert.equal(launches[1]?.command, "/opt/provider-b/dsh");
});

test("DeepSeek Harness 有 baseUrl 时门面只走远程客户端", async () => {
  const calls: string[] = [];
  const remoteClient = {
    onEvent: () => () => undefined,
    startTurn: async () => {
      calls.push("startTurn");
      return { providerSessionId: "remote-session", activeTurnId: "remote-turn" };
    },
    interruptSession: async () => {
      calls.push("interruptSession");
    },
    hasPendingPermission: () => false,
    resolvePermission: async () => false,
    testConfig: async () => ({ ok: true, version: "remote" }),
    refreshModels: async () => ["remote-model"],
    listAgentPresets: async () => {
      calls.push("listAgentPresets");
      return {
        presets: [{
          id: "cordis",
          name: "创造模式",
          trust: "system",
          isDefault: false,
        }],
        authorable: true,
      };
    },
    listSkills: async (_providerConfig: unknown, sessionId: string) => {
      calls.push(`listSkills:${sessionId}`);
      return { skills: [{ name: "debug" }] };
    },
  } as unknown as DeepSeekHarnessRemoteRuntimeClient;
  let spawned = false;
  const client = new DeepSeekHarnessRuntimeClient(gatewayConfig, undefined, {
    remoteClient,
    spawnCommand: (() => {
      spawned = true;
      return fakeProcess() as ChildProcess;
    }) as typeof spawn,
  });
  const provider = harnessProvider("remote", {
    baseUrl: "http://127.0.0.1:3080",
  });

  assert.deepEqual(
    await client.startTurn({
      sessionId: "remote-session",
      workspacePath: "/workspace/remote",
      prompt: "远程任务",
      providerConfig: provider,
    }),
    { providerSessionId: "remote-session", activeTurnId: "remote-turn" },
  );
  assert.deepEqual(await client.testConfig(provider), {
    ok: true,
    command: "/opt/remote/dsh",
    version: "remote",
  });
  assert.equal((await client.listAgentPresets(provider)).presets[0]?.id, "cordis");
  assert.deepEqual(await client.listSkills(provider, "harness-session"), {
    skills: [{ name: "debug" }],
  });
  await client.interruptSession("remote-session");
  assert.deepEqual(calls, [
    "startTurn",
    "listAgentPresets",
    "listSkills:harness-session",
    "interruptSession",
  ]);
  assert.equal(spawned, false);
});

test("DeepSeek Harness 本地 CLI Provider 不支持 Agent Preset 发现", async () => {
  const client = new DeepSeekHarnessRuntimeClient(gatewayConfig, undefined);
  await assert.rejects(
    client.listAgentPresets(harnessProvider("local")),
    /agent_presets_remote_provider_required/,
  );
});
