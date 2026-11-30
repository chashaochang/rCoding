import assert from "node:assert/strict";
import test from "node:test";
import { PiAgentConfigTester } from "./pi-agent-config-test.js";
import type { PiAgentSdkModule } from "./pi-agent-sdk-installer.js";
import type { PiAgentProviderConfig } from "./provider-config.js";

const provider = (): PiAgentProviderConfig => ({
  id: "draft", type: "pi-agent", displayName: "Pi", enabled: false,
  baseUrl: "https://draft.invalid/v1", apiKey: "draft-secret", modelProvider: "openai",
  models: ["draft-model"], defaultModel: "draft-model", modelsSource: "manual",
  thinkingLevel: "off", trustMode: "ask", order: 0, updatedAt: "",
});

function sdkFixture(complete?: (options: Record<string, unknown>) => Promise<unknown>) {
  const calls: Record<string, unknown> = {};
  const model = { id: "draft-model" };
  const sdk = {
    InMemoryCredentialStore: class {},
    createAgentSession: () => { throw new Error("连接测试不能创建 Agent 会话"); },
    ModelRuntime: { create: async (options: Record<string, unknown>) => {
      calls.create = options;
      return {
        registerProvider: (id: string, config: unknown) => { calls.register = [id, config]; },
        setRuntimeApiKey: async (id: string, key: string) => { calls.key = [id, key]; },
        getModel: (id: string, name: string) => { calls.model = [id, name]; return name === model.id ? model : undefined; },
        getModels: () => [model],
        completeSimple: async (selected: unknown, context: unknown, options: Record<string, unknown>) => {
          calls.selected = selected; calls.context = context; calls.options = options;
          return complete ? complete(options) : { stopReason: "stop", content: [{ type: "text", text: "OK" }] };
        },
      };
    } },
  } as unknown as PiAgentSdkModule;
  return { sdk, calls };
}

test("Pi 停用配置用草稿 SDK 请求测试，不启用、不创建会话且不读取其他配置", async () => {
  const { sdk, calls } = sdkFixture();
  const config = provider();
  const tester = new PiAgentConfigTester(async () => {
    config.apiKey = "later-secret";
    config.defaultModel = "later-model";
    return sdk;
  });
  const result = await tester.test(config);
  assert.equal(result.ok, true);
  assert.match(result.message!, /模型已响应/);
  assert.deepEqual(result.models, ["draft-model"]);
  const [registeredProvider, registration] = calls.register as [string, Record<string, any>];
  assert.equal(registeredProvider, "openai");
  assert.equal(registration.baseUrl, "https://draft.invalid/v1");
  assert.equal(registration.api, "openai-completions");
  assert.equal(registration.models[0].id, "draft-model");
  assert.deepEqual(calls.key, ["openai", "draft-secret"]);
  assert.deepEqual(calls.model, ["openai", "draft-model"]);
  assert.equal(config.enabled, false);
  const options = calls.options as Record<string, unknown>;
  assert.equal(options.maxTokens, 32);
  assert.equal(options.maxRetries, 0);
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal((calls.create as Record<string, unknown>).modelsPath, null);
  assert.ok((calls.create as Record<string, unknown>).credentials);
  assert.ok(!JSON.stringify(calls.context).includes("secret"));
  assert.ok(!JSON.stringify(result).includes("secret"));
});

test("Pi 模型缺失或目录存在但没有模型回复时不能报连接成功", async () => {
  const { sdk } = sdkFixture(async () => ({ stopReason: "stop", content: [] }));
  const tester = new PiAgentConfigTester(async () => sdk);
  const missing = await tester.test({ ...provider(), defaultModel: "missing" });
  assert.equal(missing.ok, false);
  assert.match(missing.message!, /模型不可用/);
  const empty = await tester.test(provider());
  assert.equal(empty.ok, false);
  assert.match(empty.message!, /未返回内容/);
});

test("Pi 连接测试固定化认证及网络错误，不泄漏上游正文或凭据", async () => {
  for (const response of [
    { stopReason: "error", errorMessage: "401 draft-secret https://private.invalid/path" },
    { stopReason: "error", errorMessage: "upstream draft-secret failed" },
  ]) {
    const { sdk } = sdkFixture(async () => response);
    const result = await new PiAgentConfigTester(async () => sdk).test(provider());
    assert.equal(result.ok, false);
    assert.ok(!JSON.stringify(result).includes("draft-secret"));
    assert.ok(!JSON.stringify(result).includes("private.invalid"));
  }
});

test("Pi 连接测试超时真正取消模型请求并返回可重试提示", async () => {
  let aborted = false;
  const { sdk } = sdkFixture(async ({ signal }) => new Promise((_, reject) => {
    (signal as AbortSignal).addEventListener("abort", () => {
      aborted = true;
      reject(new Error("upstream draft-secret"));
    }, { once: true });
  }));
  const result = await new PiAgentConfigTester(async () => sdk, 5).test(provider());
  assert.equal(result.ok, false);
  assert.match(result.message!, /超时/);
  assert.equal(aborted, true);
});

test("Pi 连接测试最多四个并发且不积压第五个，结束后释放名额", async () => {
  const { sdk } = sdkFixture();
  let release!: () => void;
  const loading = new Promise<void>(resolve => { release = resolve; });
  const tester = new PiAgentConfigTester(async () => { await loading; return sdk; });
  const pending = Array.from({ length: 4 }, () => tester.test(provider()));
  const busy = await tester.test(provider());
  assert.equal(busy.ok, false);
  assert.match(busy.message!, /繁忙/);
  release();
  assert.ok((await Promise.all(pending)).every(result => result.ok));
  assert.equal((await tester.test(provider())).ok, true);
});

test("Pi 缺配置、SDK 安装失败均不伪装为连接通过", async () => {
  const tester = new PiAgentConfigTester(async () => { throw new Error("pi_agent_install_failed secret"); });
  assert.equal((await tester.test(undefined)).ok, false);
  const result = await tester.test(provider());
  assert.equal(result.ok, false);
  assert.ok(!JSON.stringify(result).includes("secret"));
});

test("Pi 将保存的上游自定义模型注册进 SDK，连接测试携带工具但不执行", async () => {
  let registration: Record<string, any> = {};
  let request: Record<string, any> = {};
  const sdk = {
    InMemoryCredentialStore: class {},
    createAgentSession: () => { throw new Error("不得创建执行会话"); },
    ModelRuntime: { create: async () => ({
      registerProvider: (_id: string, config: Record<string, any>) => { registration = config; },
      setRuntimeApiKey: async () => {},
      getModels: () => [],
      getModel: (_provider: string, id: string) => registration.models?.find((m: { id: string }) => m.id === id),
      completeSimple: async (_model: unknown, context: unknown) => {
        request = context as Record<string, any>;
        return { stopReason: "stop", content: [{ type: "text", text: "OK" }] };
      },
    }) },
  } as unknown as PiAgentSdkModule;
  const result = await new PiAgentConfigTester(async () => sdk).test({
    ...provider(), defaultModel: "custom-model", models: ["custom-model"], modelApi: "openai-responses",
  });
  assert.equal(result.ok, true);
  assert.equal(registration.api, "openai-responses");
  assert.equal(registration.compat.supportsStrictMode, false);
  assert.equal(registration.models[0].id, "custom-model");
  assert.equal(request.tools.length, 1);
  assert.equal(request.tools[0].constrainedSampling.strict, "prefer");
  assert.equal(request.tools[0].execute, undefined);
});

test("Pi 显式协议和兼容配置进入 SDK，测试与执行模型采用同一注册约定", async () => {
  const { sdk, calls } = sdkFixture();
  const result = await new PiAgentConfigTester(async () => sdk).test({
    ...provider(), modelApi: "openai-completions", modelCompat: { supportsStrictMode: false },
  });
  assert.equal(result.ok, true);
  const [, registration] = calls.register as [string, Record<string, any>];
  assert.equal(registration.api, "openai-completions");
  assert.equal(registration.compat.supportsStrictMode, false);
});
