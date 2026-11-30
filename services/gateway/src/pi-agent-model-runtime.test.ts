import assert from "node:assert/strict";
import test from "node:test";
import { createPiModelRuntime } from "./pi-agent-model-runtime.js";
import { normalizePiModelSettings } from "./pi-agent-model-config.js";
import { PI_CONNECTION_PROBE_TOOL } from "./pi-agent-model-runtime.js";
import { resolvePiAiEntry } from "./pi-agent-sdk-installer.js";
import type { PiAgentProviderConfig } from "./provider-config.js";
import type { PiAgentSdkModule } from "./pi-agent-sdk-installer.js";

const native = { id: "known", name: "Known", api: "openai-responses", baseUrl: "https://api.openai.com/v1",
  reasoning: true, input: ["text", "image"], contextWindow: 256000, maxTokens: 64000,
  cost: { input: 5, output: 15, cacheRead: 1, cacheWrite: 6 },
  compat: { supportsStrictMode: true, supportsAdditionalTools: true } };
function config(extra: Partial<PiAgentProviderConfig> = {}): PiAgentProviderConfig {
  return { id: "pi", type: "pi-agent", displayName: "Pi", enabled: true,
    modelProvider: "openai", models: ["known", "custom"], defaultModel: "custom", thinkingLevel: "high",
    modelsSource: "manual", updatedAt: "", order: 0, trustMode: "ask", ...extra };
}
function fixture() {
  let registration: Record<string, any> = {};
  let createOptions: Record<string, any> = {};
  const sdk = { InMemoryCredentialStore: class {}, ModelRuntime: { create: async (options: Record<string, any>) => {
    createOptions = options;
    return { getModel: (_provider: string, id: string) => id === native.id ? native : undefined,
      getModels: () => [native], registerProvider: (_id: string, value: Record<string, any>) => { registration = value; } };
  } } } as unknown as PiAgentSdkModule;
  return { sdk, registration: () => registration, options: () => createOptions };
}

test("Pi 兼容端点注册未知模型，重建工具能力且保留已知模型规格", async () => {
  const f = fixture();
  await createPiModelRuntime(f.sdk, config({ baseUrl: "https://gateway.invalid/v1" }));
  assert.equal(f.registration().api, "openai-completions");
  assert.equal(f.registration().compat.supportsStrictMode, false);
  assert.deepEqual(f.registration().models.map((m: any) => m.id), ["known", "custom"]);
  assert.deepEqual(f.registration().models[0].compat, { supportsStrictMode: false });
  assert.equal(f.registration().models[0].contextWindow, native.contextWindow);
  assert.equal(f.registration().models[1].reasoning, true);
  assert.equal(f.options().modelsPath, null);
  assert.equal(f.options().allowModelNetwork, false);
});

test("Pi 官方端点保留内置协议及能力，单模型切换协议清除原生工具能力", async () => {
  const f = fixture();
  await createPiModelRuntime(f.sdk, config({ defaultModel: "known", baseUrl: "https://api.openai.com/v1/" }));
  assert.equal(f.registration().api, undefined);
  assert.deepEqual(f.registration().models[0].compat, native.compat);
  await createPiModelRuntime(f.sdk, config({ defaultModel: "known", modelDefinitions: [{ id: "known", api: "anthropic-messages" }] }));
  assert.deepEqual(f.registration().models[0].compat, { supportsStrictTools: false });
});

test("Pi 模型兼容配置覆盖 Provider，嵌套参数不回写用户输入", async () => {
  const f = fixture();
  const source = config({ baseUrl: "https://gateway.invalid/v1", modelApi: "openai-responses",
    modelCompat: { supportsStrictMode: false }, modelDefinitions: [{ id: "known",
      compat: { supportsStrictMode: true }, thinkingLevelMap: { max: "max" }, input: ["text"], cost: { input: 2 } }] });
  await createPiModelRuntime(f.sdk, source);
  assert.equal(f.registration().models[0].compat.supportsStrictMode, true);
  assert.deepEqual(f.registration().models[0].cost, { ...native.cost, input: 2 });
  f.registration().models[0].thinkingLevelMap.max = "changed";
  assert.equal(source.modelDefinitions![0]!.thinkingLevelMap!.max, "max");
});

test("Pi 同域不同路径也视为自定义端点，合并后的规格必须有效", async () => {
  const f = fixture();
  await createPiModelRuntime(f.sdk, config({ baseUrl: "https://api.openai.com/proxy/v1" }));
  assert.equal(f.registration().compat.supportsStrictMode, false);
  await createPiModelRuntime(f.sdk, config({ modelDefinitions: [{ id: "known", contextWindow: 8000 }] }));
  assert.equal(f.registration().models[0].maxTokens, 8000);
  await assert.rejects(createPiModelRuntime(f.sdk, config({ modelDefinitions: [{ id: "known", maxTokens: 300000 }] })), /最大输出不能超过/);
});

test("Pi 配置拒绝重复、越界、无效兼容项与命令字段", () => {
  const invalid = [
    { modelApi: "unknown" }, { modelCompat: { supportsStrictMode: "false" } },
    { modelCompat: { shell: "command" } }, { modelDefinitions: [{ id: "a" }, { id: "a" }] },
    { modelDefinitions: [{ id: "a", maxTokens: -1 }] },
    { modelDefinitions: [{ id: "a", maxTokens: 100, contextWindow: 10 }] },
    { modelDefinitions: [{ id: "a", cost: { input: Infinity } }] },
    { modelDefinitions: [{ id: "a", apiKey: "secret" }] },
    { modelDefinitions: [{ id: "a", thinkingLevelMap: { other: "high" } }] },
    { modelDefinitions: Array.from({ length: 257 }, (_, i) => ({ id: String(i) })) },
  ];
  for (const value of invalid) assert.throws(() => normalizePiModelSettings(value));
  assert.deepEqual(normalizePiModelSettings({}), { modelApi: "auto", modelCompat: {}, modelDefinitions: [] });
});

test("真实 Pi SDK 注册及请求：未知模型使用配置协议，工具不携带严格标记", { skip: !process.env.PI_AGENT_CONTRACT_ENTRY }, async () => {
  const entry = process.env.PI_AGENT_CONTRACT_ENTRY!;
  const ai = await import(await resolvePiAiEntry(entry));
  const sdk = { ...await import(entry), InMemoryCredentialStore: ai.InMemoryCredentialStore } as PiAgentSdkModule;
  const previous = globalThis.fetch;
  const captured: Array<{ url: string; body: any }> = [];
  globalThis.fetch = (async (url: any, init: any) => {
    captured.push({ url: String(url), body: JSON.parse(init.body) });
    const chunk = { id: "synthetic", object: "chat.completion.chunk", created: 0, model: "custom", choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  try {
    const source = config({ baseUrl: "https://synthetic.invalid/v1", apiKey: "synthetic", defaultModel: "custom" });
    const { runtime } = await createPiModelRuntime(sdk, source);
    const model = runtime.getModel("openai", "custom") as any;
    assert.equal(model.api, "openai-completions");
    assert.equal(model.contextWindow, 128000);
    assert.equal(model.compat.supportsStrictMode, false);
    const result = await runtime.completeSimple!(model, { messages: [{ role: "user", content: "Reply OK", timestamp: Date.now() }], tools: [PI_CONNECTION_PROBE_TOOL] }, { maxTokens: 32, maxRetries: 0 });
    assert.equal(result.stopReason, "stop", result.errorMessage);
    assert.equal(captured.length, 1);
    assert.match(captured[0]!.url, /\/chat\/completions$/);
    assert.equal(captured[0]!.body.model, "custom");
    assert.equal(captured[0]!.body.tools.length, 1);
    assert.equal(captured[0]!.body.tools[0].function.strict, undefined);
    assert.ok(!ai.getSupportedThinkingLevels(model).includes("max"));
    for (const level of ["max", "xhigh"] as const) {
      const { runtime: mapped } = await createPiModelRuntime(sdk, { ...source,
        modelDefinitions: [{ id: "custom", reasoning: true, thinkingLevelMap: { [level]: level } }] });
      const mappedModel = mapped.getModel("openai", "custom");
      assert.ok(ai.getSupportedThinkingLevels(mappedModel).includes(level));
      const reply = await mapped.completeSimple!(mappedModel,
        { messages: [{ role: "user", content: "Reply OK", timestamp: Date.now() }] },
        { reasoning: level, maxTokens: 32, maxRetries: 0 });
      assert.equal(reply.stopReason, "stop", reply.errorMessage);
      assert.equal(captured.at(-1)!.body.reasoning_effort, level);
    }
    assert.equal(captured.length, 3);
  } finally { globalThis.fetch = previous; }
});
