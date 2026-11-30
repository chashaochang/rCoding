import assert from "node:assert/strict";
import test from "node:test";
import type { GatewayConfig } from "./config.js";
import type { ClaudeCodeProviderConfig, StoredProviderConfig } from "./provider-config.js";
import { modelOptionsFromMetadata } from "./provider-model-discovery-adapters.js";
import { ProviderModelDiscoveryService } from "./provider-model-discovery-service.js";
import { resolveProviderModelOptions } from "./provider-model-options.js";
import { activateModelReasoningPolicy } from "./model-reasoning-policy.js";
import { compileModelReasoningPolicy } from "./model-reasoning-policy-schema.js";
import { buildRuntimeModelCatalogFromProviders } from "./runtime-models.js";

const CONFIGURED_MODELS = [
  "claude-haiku-4-5", "claude-opus-4-6", "claude-sonnet-4-6", "claude-opus-5-5",
];

function claude(overrides: Partial<ClaudeCodeProviderConfig> = {}): ClaudeCodeProviderConfig {
  return {
    id: "claude-custom", type: "claude-code", displayName: "Claude",
    enabled: true, baseUrl: "https://provider.example.invalid", command: "claude",
    homePath: "", defaultModel: "claude-opus-5-5", permissionMode: "auto",
    autoApprove: false, models: [...CONFIGURED_MODELS], modelsSource: "manual",
    updatedAt: "test", order: 0, ...overrides,
  };
}

function sdkModels() {
  return modelOptionsFromMetadata([
    { value: "default", resolvedModel: "claude-opus-5[1m]", displayName: "Default" },
    { value: "opus[1m]", resolvedModel: "claude-opus-5[1m]", displayName: "Opus 1M" },
    { value: "sonnet", resolvedModel: "claude-sonnet-5", displayName: "Sonnet" },
    { value: "sonnet[1m]", resolvedModel: "claude-sonnet-5[1m]", displayName: "Sonnet 1M" },
    { value: "haiku", resolvedModel: "claude-haiku-4-5-20251001", displayName: "Haiku" },
  ], "claude-sdk");
}

// 目录构建只读取这三个配置字段，不加载真实环境或账号。
function catalogConfig(): GatewayConfig {
  return {
    codexAvailableModels: [], claudeAvailableModels: ["global-claude"],
    claudeDefaultModel: "global-default",
  } as GatewayConfig;
}

test("第三方 Claude 只保留四个配置型号，不把 SDK 别名或变体当作上游支持", () => {
  const config = claude();
  const raw = sdkModels();
  const original = structuredClone(raw);
  assert.equal(raw.length, 4);
  const result = resolveProviderModelOptions(config, raw);
  assert.deepEqual(result.map((model) => model.id), CONFIGURED_MODELS);
  assert.deepEqual(raw, original);
  assert.deepEqual(resolveProviderModelOptions(config, result), result);
  assert.equal(config.defaultModel, "claude-opus-5-5");
});

test("手工和远程名单保留精确 ID 并展示型号，SDK 档位不覆盖全局规则", () => {
  for (const modelsSource of ["manual", "remote"] as const) {
    const config = claude({ models: ["sonnet", "claude-opus-5-5"], modelsSource });
    const raw = modelOptionsFromMetadata([
      { value: "sonnet", resolvedModel: "claude-sonnet-5", displayName: "Sonnet", supportsEffort: false },
      { value: "claude-opus-5-5", displayName: "Opus 5.5", supportedEffortLevels: ["high", "max"] },
    ], "claude-sdk");
    const result = resolveProviderModelOptions(config, raw);
    assert.deepEqual(new Set(result.map((model) => model.id)), new Set(["sonnet", "claude-opus-5-5"]));
    assert.equal(result.find((model) => model.id === "sonnet")?.reasoning?.status, "supported");
    const opus = result.find((model) => model.id === "claude-opus-5-5")!;
    assert.equal(opus.label, "claude-opus-5-5");
    assert.equal(opus.reasoning?.source, "model-policy");
    assert.deepEqual(opus.supportedReasoningEfforts, ["low", "medium", "high", "xhigh", "max"]);
    assert.equal(opus.reasoning?.defaultEffort, "medium");
  }
});

test("第三方列表未包含显式默认时仍保留默认，全局档位不受目录过滤影响", (t) => {
  const config = claude({ models: ["claude-haiku-4-5"] });
  t.after(activateModelReasoningPolicy(compileModelReasoningPolicy({ schemaVersion: 1,
    fallback: { efforts: ["low", "medium", "high"] },
    models: [{ protocol: "claude-code", model: config.defaultModel, efforts: ["high"], defaultEffort: "high" }],
  })));
  const result = resolveProviderModelOptions(config, sdkModels());
  assert.deepEqual(result.map((model) => model.id), ["claude-haiku-4-5", "claude-opus-5-5"]);
  assert.equal(result[1]?.reasoning?.source, "model-policy");
  assert.equal(result[1]?.reasoning?.defaultEffort, "high");
});

test("第三方空列表只显示自己的显式默认，默认也为空则不猜测型号", () => {
  for (const defaultModel of ["claude-opus-5-5", ""]) {
    const config = claude({ models: [], defaultModel });
    const expected = defaultModel ? [defaultModel] : [];
    assert.deepEqual(resolveProviderModelOptions(config, sdkModels()).map((model) => model.id), expected);
    for (const scoped of [undefined, sdkModels()]) {
      const catalog = buildRuntimeModelCatalogFromProviders([config], catalogConfig(), {
        ...(scoped ? { providerModelOptions: new Map([[config.id, scoped]]) } : {}),
      });
      const entry = catalog.providers.find((item) => item.providerConfigId === config.id)!;
      assert.deepEqual(entry.models.map((model) => model.id), expected);
      assert.equal(entry.defaultModel, defaultModel || undefined);
    }
  }
});

test("无自定义端点的原生 Claude 保留 SDK 发现和全局回退", () => {
  for (const baseUrl of [undefined, "", "  "]) {
    const config = claude({ baseUrl });
    const result = resolveProviderModelOptions(config, sdkModels());
    assert.equal(result.length, 8);
    assert.equal(result[0]?.id, "claude-opus-5[1m]");
    assert.ok(result.every((model) => model.id !== "default" && model.label === model.id));
    const empty = claude({ baseUrl, models: [], defaultModel: "" });
    const catalog = buildRuntimeModelCatalogFromProviders([empty], catalogConfig());
    assert.deepEqual(catalog.providers.find((item) => item.providerConfigId === empty.id)
      ?.models.map((model) => model.id), ["global-claude", "global-default"]);
  }
});

test("Claude 白名单不扩展为其他 Provider 的目录过滤规则", () => {
  const common = { ...claude(), models: ["manual"], defaultModel: "manual" };
  const others: StoredProviderConfig[] = [
    { ...common, type: "codex", providerName: "codex", baseUrl: "" },
    { ...common, type: "openai-compatible", providerName: "custom", baseUrl: "https://other.invalid/v1" },
    { ...common, type: "pi-agent", modelProvider: "custom", thinkingLevel: "medium", trustMode: "default" },
    { ...common, type: "deepseek-harness" },
  ];
  for (const config of others) {
    assert.equal(resolveProviderModelOptions(config, sdkModels()).length, 5);
  }
});

test("第三方过滤沿用 256 项边界，无关 SDK 项不会耗尽配置目录容量", () => {
  const models = Array.from({ length: 256 }, (_, i) => `custom-${i}`);
  const config = claude({ models, defaultModel: models[0]! });
  const raw = modelOptionsFromMetadata(Array.from({ length: 256 }, (_, i) => `sdk-${i}`), "claude-sdk");
  assert.deepEqual(resolveProviderModelOptions(config, raw).map((model) => model.id), models);
});

test("发现、缓存、强制刷新与推理校验统一过滤，其他 Provider 目录隔离", async () => {
  const custom = claude();
  const native = claude({ id: "claude-native", baseUrl: "" });
  let calls = 0;
  const service = new ProviderModelDiscoveryService({
    getProviders: () => [custom, native], runtimeVersion: "test",
  });
  service.register("claude-code", async () => { calls++; return sdkModels(); });
  const expected = [...CONFIGURED_MODELS];
  assert.deepEqual((await service.getModels(custom)).map((model) => model.id), expected);
  assert.deepEqual(service.cachedModelOptions().get(custom.id)?.map((model) => model.id), expected);
  assert.deepEqual((await service.getModels(custom)).map((model) => model.id), expected);
  assert.equal(calls, 1);
  assert.equal((await service.getModels(native)).length, 8);
  assert.deepEqual((await service.getModels(custom, true)).map((model) => model.id), expected);
  assert.equal(calls, 3);
  assert.equal(await service.supports("claude-code", "sonnet", "high", custom.id), false);
  assert.equal(await service.supports("claude-code", custom.defaultModel, "high", custom.id), true);
  assert.equal(await service.supports("claude-code", "sonnet", "high", native.id), false);
  assert.equal(await service.supports("claude-code", "claude-sonnet-5", "high", native.id), true);
});

test("运行目录统一过滤已有 SDK 快照，默认 5-5 与原生目录保持", () => {
  const custom = claude();
  const native = claude({ id: "claude-native", baseUrl: "" });
  const catalog = buildRuntimeModelCatalogFromProviders([custom, native], catalogConfig(), {
    providerModelOptions: new Map([[custom.id, sdkModels()], [native.id, sdkModels()]]),
  });
  const entry = catalog.providers.find((item) => item.providerConfigId === custom.id)!;
  assert.deepEqual(entry.models.map((model) => model.id), CONFIGURED_MODELS);
  assert.equal(entry.defaultModel, "claude-opus-5-5");
  assert.equal(catalog.providers.find((item) => item.providerConfigId === native.id)?.models.length, 8);
});
