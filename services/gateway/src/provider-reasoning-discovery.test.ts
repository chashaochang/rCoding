import assert from "node:assert/strict";
import test from "node:test";
import type { StoredProviderConfig } from "./provider-config.js";
import { ProviderModelDiscoveryService } from "./provider-model-discovery-service.js";
import { modelOptionsFromMetadata } from "./provider-model-discovery-adapters.js";
import { activateModelReasoningPolicy } from "./model-reasoning-policy.js";
import { compileModelReasoningPolicy } from "./model-reasoning-policy-schema.js";

function provider(id: string): StoredProviderConfig {
  return { id, type: "openai-compatible", providerName: id, displayName: id,
    baseUrl: `https://${id}.invalid`, enabled: true, models: ["shared", "manual"], defaultModel: "shared",
    modelsSource: "manual", updatedAt: "1", order: 0 };
}
const policy = (efforts: string[]) => compileModelReasoningPolicy({ schemaVersion: 1,
  fallback: { efforts: ["low", "medium", "high"] }, models: [
    { protocol: "codex", model: "shared", efforts, ...(efforts.length ? { defaultEffort: efforts[0] } : {}) },
    { protocol: "codex", model: "manual", efforts: [] },
  ] });

test("默认能力只依据固定模型，不用名单或发现缓存首项", async (t) => {
  t.after(activateModelReasoningPolicy(policy(["high"])));
  const config = { ...provider("fixed"), defaultModel: "manual" };
  const service = new ProviderModelDiscoveryService({ getProviders: () => [config], runtimeVersion: "test" });
  let calls = 0;
  service.register("openai-compatible", async () => { calls++; return modelOptionsFromMetadata([{ id: "shared" }], "api"); });
  await service.getModels(config);
  assert.equal(service.getDefaultReasoningEffort("codex", undefined, config.id), undefined);
  assert.equal(await service.supports("codex", undefined, "high", config.id), false);
  config.defaultModel = "";
  assert.equal(service.getDefaultReasoningEffort("codex", undefined, config.id), undefined);
  assert.equal(await service.supportsServiceTier("codex", undefined, "fast", config.id), false);
  assert.ok(calls <= 2);
});

test("全局策略变更即时重解析缓存和校验，同协议型号共用规则且不增加接口请求", async (t) => {
  t.after(activateModelReasoningPolicy(policy(["high"])));
  const one = provider("one"), two = provider("two");
  let calls = 0;
  const service = new ProviderModelDiscoveryService({ getProviders: () => [one, two], runtimeVersion: "test" });
  service.register("openai-compatible", async () => {
    calls++;
    return modelOptionsFromMetadata([{ id: "shared", supportedEffortLevels: ["low"] }], "api");
  });
  await service.modelOptions();
  assert.equal(calls, 2);
  t.after(activateModelReasoningPolicy(policy(["xhigh"])));
  for (const config of [one, two]) {
    assert.deepEqual(service.cachedModelOptions().get(config.id)?.[0]?.supportedReasoningEfforts, ["xhigh"]);
    assert.equal(await service.supports("codex", "shared", "xhigh", config.id), true);
    assert.equal(await service.supports("codex", "shared", "high", config.id), false);
    assert.equal(await service.supports("codex", "manual", "high", config.id), false);
    assert.equal(service.getDefaultReasoningEffort("codex", "shared", config.id), "xhigh");
    assert.equal(service.getDefaultReasoningEffort("codex", undefined, config.id), "xhigh");
  }
  assert.equal(calls, 2);
  assert.equal(Object.hasOwn(one, "reasoningPolicy"), false);
});

test("发现过程中更改全局策略保留名单并应用最新规则", async (t) => {
  t.after(activateModelReasoningPolicy(policy(["high"])));
  const config = provider("one");
  let complete!: () => void;
  let calls = 0;
  const service = new ProviderModelDiscoveryService({ getProviders: () => [config], runtimeVersion: "test" });
  service.register("openai-compatible", async () => {
    calls++;
    await new Promise<void>((resolve) => { complete = resolve; });
    return modelOptionsFromMetadata([{ id: "shared", supportsEffort: false }], "api");
  });
  const pending = service.getModels(config);
  await new Promise((resolve) => setImmediate(resolve));
  t.after(activateModelReasoningPolicy(policy(["low"])));
  complete();
  const result = await pending;
  assert.equal(result[0]?.id, "shared");
  assert.deepEqual(result[0]?.supportedReasoningEfforts, ["low"]);
  assert.equal(result[0]?.reasoning?.reported, undefined);
  t.after(activateModelReasoningPolicy(policy([])));
  assert.deepEqual((await service.getModels(config))[0]?.supportedReasoningEfforts, []);
  assert.equal(calls, 1);
});

test("上游同名型号的不同声明不能覆盖规则，认证和名单仍按 Provider 隔离", async (t) => {
  t.after(activateModelReasoningPolicy(policy(["high"])));
  const one = provider("one"), two = provider("two");
  const called: string[] = [];
  const service = new ProviderModelDiscoveryService({ getProviders: () => [one, two], runtimeVersion: "test" });
  service.register("openai-compatible", async (config) => {
    called.push(config.id);
    return modelOptionsFromMetadata([
      { id: "shared", supportedEffortLevels: config.id === one.id ? ["low"] : ["xhigh"] },
      { id: `only-${config.id}`, supportedEffortLevels: ["max"] },
    ], "provider-api");
  });
  const catalogs = await service.modelOptions();
  for (const config of [one, two]) {
    assert.deepEqual(catalogs.get(config.id)?.[0]?.supportedReasoningEfforts, ["high"]);
    assert.equal(catalogs.get(config.id)?.[0]?.reasoning?.defaultEffort, "high");
    assert.equal(await service.supports("codex", "shared", "xhigh", config.id), false);
    assert.equal(await service.supports("codex", `only-${config.id === one.id ? two.id : one.id}`, "high", config.id), false);
  }
  assert.deepEqual(called.sort(), [one.id, two.id]);
});

test("未收录型号只有固定三档，没有上游默认值或伪造的接口确认来源", async (t) => {
  t.after(activateModelReasoningPolicy(compileModelReasoningPolicy({ schemaVersion: 1,
    fallback: { efforts: ["low", "medium", "high"] }, models: [] })));
  const config = provider("one");
  const service = new ProviderModelDiscoveryService({ getProviders: () => [config], runtimeVersion: "test" });
  service.register("openai-compatible", async () => modelOptionsFromMetadata([
    { id: "shared" }, { id: "manual", supportedEffortLevels: ["high"], defaultReasoningEffort: "high" },
  ], "provider-api"));
  for (const model of await service.getModels(config)) {
    assert.deepEqual(model.supportedReasoningEfforts, ["low", "medium", "high"]);
    assert.equal(model.reasoning?.source, "model-fallback");
    assert.equal(model.reasoning?.defaultEffort, undefined);
    assert.equal(model.reasoning?.reported, undefined);
  }
});

test("DSH 只使用运行时声明的档位，未知或不支持的模型不套用通用三档", async () => {
  const config: StoredProviderConfig = {
    ...provider("harness"), type: "deepseek-harness", command: "dsh",
    models: ["plain", "native", "manual"], defaultModel: "plain",
  };
  const service = new ProviderModelDiscoveryService({ getProviders: () => [config], runtimeVersion: "test" });
  let calls = 0;
  service.register("deepseek-harness", async () => {
    calls++;
    return modelOptionsFromMetadata([
      { id: "plain", supportsEffort: false },
      { id: "native", reasoning: { efforts: [{ id: "NativeDeep", name: "深度" }] } },
    ], "harness");
  });
  const models = await service.getModels(config);
  assert.deepEqual(models.map((model) => model.supportedReasoningEfforts), [[], ["NativeDeep"], []]);
  assert.equal(models[0]?.reasoning?.status, "unsupported");
  assert.equal(models[1]?.reasoning?.efforts[0]?.label, "深度");
  assert.equal(await service.supports("deepseek-harness", "plain", "low", config.id), false);
  assert.equal(await service.supports("deepseek-harness", "native", "NativeDeep", config.id), true);
  assert.equal(service.getDefaultReasoningEffort("deepseek-harness", "plain", config.id), undefined);
  assert.deepEqual(service.cachedModelOptions().get(config.id)?.map((model) => model.supportedReasoningEfforts), [[], ["NativeDeep"], []]);
  assert.equal(calls, 1);
});
