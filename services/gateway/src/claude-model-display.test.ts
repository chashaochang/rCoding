import assert from "node:assert/strict";
import test from "node:test";
import type { GatewayConfig } from "./config.js";
import type { ClaudeCodeProviderConfig, StoredProviderConfig } from "./provider-config.js";
import { modelOptionsFromMetadata } from "./provider-model-discovery-adapters.js";
import { ProviderModelDiscoveryService } from "./provider-model-discovery-service.js";
import { resolveProviderModelOptions } from "./provider-model-options.js";
import { buildRuntimeModelCatalogFromProviders, type RuntimeModelOption } from "./runtime-models.js";

const opus = "claude-opus-5-5";
const configuredModels = ["claude-haiku-4-5", "claude-opus-4-6", "claude-sonnet-4-6", opus];
const defaultAlias = { value: "default", resolvedModel: opus, displayName: "Default (recommended)" };
const opusAlias = { value: "opus", resolvedModel: opus, displayName: "Opus" };

function provider(overrides: Partial<ClaudeCodeProviderConfig> = {}): ClaudeCodeProviderConfig {
  return {
    id: "claude-display", type: "claude-code", displayName: "Claude", enabled: true,
    baseUrl: "https://provider.example.invalid", command: "claude", homePath: "",
    models: [...configuredModels], defaultModel: opus, modelsSource: "manual",
    permissionMode: "auto", autoApprove: false, updatedAt: "test", order: 0,
    ...overrides,
  };
}

function names(models: RuntimeModelOption[]) {
  return models.map(({ id, label }) => ({ id, label }));
}

test("Claude SDK default 与 opus 指向同一型号时只显示明确型号，顺序不影响名称", () => {
  for (const metadata of [[defaultAlias, opusAlias], [opusAlias, defaultAlias]]) {
    const before = structuredClone(metadata);
    assert.deepEqual(names(modelOptionsFromMetadata(metadata, "claude-sdk")), [{ id: opus, label: opus }]);
    assert.deepEqual(metadata, before);
  }
});

test("Claude SDK 的具体型号不继承默认推荐或系列别名名称", () => {
  const models = modelOptionsFromMetadata([
    { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet" },
    { value: opus, displayName: "Default (recommended)" },
    { value: "opus[1m]", resolvedModel: `${opus}[1m]`, displayName: "Opus 1M" },
  ], "claude-sdk");
  assert.deepEqual(names(models), ["claude-sonnet-5-5", opus, `${opus}[1m]`].map((id) => ({ id, label: id })));
});

test("无法解析到具体型号的 default 不进入 Claude SDK 目录", () => {
  assert.deepEqual(modelOptionsFromMetadata([
    "default", " DEFAULT ", { value: "default", displayName: "Default (recommended)" },
    { value: "default", resolvedModel: "" }, { value: "default", resolvedModel: "  " },
    { value: "default", resolvedModel: "default" },
  ], "claude-sdk"), []);
});

test("第三方 Claude 只展示自己的四个明确型号，真实 SDK 默认名称不再覆盖 Opus 5.5", () => {
  const config = provider();
  const raw = modelOptionsFromMetadata([
    defaultAlias, opusAlias,
    { value: "fable", resolvedModel: "claude-fable-5-1", displayName: "Fable" },
    { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet" },
  ], "claude-sdk");
  const catalog = buildRuntimeModelCatalogFromProviders([config], {
    codexAvailableModels: [], claudeAvailableModels: [], claudeDefaultModel: "",
  } as unknown as GatewayConfig, { providerModelOptions: new Map([[config.id, raw]]) });
  const models = catalog.providers.find((item) => item.providerConfigId === config.id)!.models;
  assert.deepEqual(new Set(models.map(({ id }) => id)), new Set(configuredModels));
  assert.ok(models.every(({ id, label }) => label === id));
  const selected = models.find(({ id }) => id === opus)!;
  assert.deepEqual(selected.supportedReasoningEfforts, ["low", "medium", "high", "xhigh", "max"]);
});

test("Claude 配置与旧缓存中的 default 被过滤，具体型号的旧标签被纠正且不修改输入", () => {
  for (const baseUrl of ["", "https://provider.example.invalid"]) {
    const config = provider({ baseUrl, models: ["default", " DEFAULT ", opus], defaultModel: "default" });
    const raw: RuntimeModelOption[] = [
      { id: "default", label: "Default (recommended)", source: "config" },
      { id: opus, label: "Default (recommended)", source: "config" },
    ];
    const original = structuredClone({ config, raw });
    const result = resolveProviderModelOptions(config, raw);
    assert.deepEqual(names(result), [{ id: opus, label: opus }]);
    assert.deepEqual({ config, raw }, original);
    assert.deepEqual(resolveProviderModelOptions(config, result), result);
  }
});

test("Claude 发现、缓存和强制刷新始终返回相同的明确名称", async () => {
  const config = provider({ models: [opus] });
  const service = new ProviderModelDiscoveryService({ getProviders: () => [config], runtimeVersion: "test" });
  let calls = 0;
  service.register("claude-code", async () => {
    calls++;
    return [{ id: opus, label: "Default (recommended)", source: "config" }];
  });
  const expected = [{ id: opus, label: opus }];
  assert.deepEqual(names(await service.getModels(config)), expected);
  assert.deepEqual(names(service.cachedModelOptions().get(config.id)!), expected);
  assert.deepEqual(names(await service.getModels(config)), expected);
  assert.equal(calls, 1);
  assert.deepEqual(names(await service.getModels(config, true)), expected);
  assert.equal(calls, 2);
});

test("Claude 目录变更不影响其他 Provider 自定义模型 ID 与展示名称", () => {
  const raw = modelOptionsFromMetadata([
    { id: "default", displayName: "自定义路由", resolvedModel: opus },
    { id: "vendor-model", displayName: "上游展示名称" },
  ], "provider-api");
  const config = { ...provider(), type: "openai-compatible", providerName: "custom", models: [], defaultModel: "" } as StoredProviderConfig;
  assert.deepEqual(names(resolveProviderModelOptions(config, raw)), [
    { id: "default", label: "自定义路由" }, { id: "vendor-model", label: "上游展示名称" },
  ]);
});

test("Claude 默认别名与重复项不占用具体型号目录的 256 项容量", () => {
  const metadata = Array.from({ length: 256 }, (_, index) => ({
    value: `alias-${index}`, resolvedModel: `concrete-${index}`, displayName: `Family ${index}`,
  }));
  const models = modelOptionsFromMetadata(["default", ...metadata, ...metadata], "claude-sdk");
  assert.deepEqual(names(models), metadata.map(({ resolvedModel: id }) => ({ id, label: id })));
});
