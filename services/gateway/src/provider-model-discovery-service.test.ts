import assert from "node:assert/strict";
import test from "node:test";
import { ProviderModelDiscoveryService } from "./provider-model-discovery-service.js";
import { modelOptionsFromMetadata, readBoundedModelsJson, discoverCodexModelOptions, discoverHttpModelOptions } from "./provider-model-discovery-adapters.js";
import type { StoredProviderConfig } from "./provider-config.js";

function provider(id: string): StoredProviderConfig {
  return {
    id, type: "openai-compatible", providerName: id, displayName: id,
    enabled: true, baseUrl: `https://${id}.invalid/v1`, apiKey: "secret",
    models: ["shared"], modelsSource: "remote", updatedAt: "1", order: 0,
  };
}

test("同协议完整型号统一使用 JSON，而不是各上游的档位声明", async () => {
  const providers = [provider("one"), provider("two")];
  const service = new ProviderModelDiscoveryService({
    getProviders: () => providers, runtimeVersion: "test",
  });
  service.register("openai-compatible", async (config) => modelOptionsFromMetadata([
    { id: "shared", supportedEffortLevels: config.id === "one" ? ["high"] : ["max"] },
  ], "provider-api"));
  assert.equal(await service.supports("codex", "shared", "max", "one"), false);
  assert.equal(await service.supports("codex", "shared", "max", "two"), false);
  assert.equal(await service.supports("codex", "shared", "high", "one"), true);
  assert.equal(await service.supports("codex", "shared", "high", "two"), true);
});

test("Pi 默认档位继承绑定Provider，SDK能力决定支持性且不串用其他Provider", async () => {
  const providers: StoredProviderConfig[] = ["one", "two"].map((id, index) => ({
    ...provider(id), type: "pi-agent", modelProvider: "openai", defaultModel: "shared",
    thinkingLevel: index ? "off" : "max", trustMode: "ask",
  }));
  const service = new ProviderModelDiscoveryService({ getProviders: () => providers, runtimeVersion: "test" });
  service.register("pi-agent", async config => modelOptionsFromMetadata([
    { id: "shared", supportedEffortLevels: config.id === "one" ? ["off", "high", "max"] : ["off"] },
  ], "pi-sdk"));
  assert.equal(service.getDefaultReasoningEffort("pi-agent", "shared", "one"), "max");
  assert.equal(service.getDefaultReasoningEffort("pi-agent", undefined, "two"), "off");
  assert.equal(await service.supports("pi-agent", "shared", "max", "one"), true);
  assert.equal(await service.supports("pi-agent", "shared", "max", "two"), false);
  const raw = await service.getModels(providers[0]!);
  assert.deepEqual(raw[0]!.supportedReasoningEfforts, ["off", "high", "max"]);
  assert.equal(service.cachedModelOptions().get("one")![0]!.reasoning!.defaultEffort, "max");
  assert.equal(service.cachedModelOptions().get("two")![0]!.reasoning!.defaultEffort, "off");
});

test("native Codex without an HTTP endpoint validates its model/list capabilities", async () => {
  const config: StoredProviderConfig = {
    ...provider("__native_codex__"), type: "codex", baseUrl: "", models: [],
  };
  const service = new ProviderModelDiscoveryService({
    getProviders: () => [config], runtimeVersion: "test",
  });
  service.register("codex", async () =>
    modelOptionsFromMetadata([{ id: "native", supportedReasoningEfforts: ["high"] }], "codex"));
  assert.equal(await service.supports("codex", "native", "high"), true);
});

test("unknown runtime-default model cannot borrow the first listed model's efforts", async () => {
  const config: StoredProviderConfig = {
    ...provider("harness"), type: "deepseek-harness", command: "dsh", defaultModel: "",
  };
  const service = new ProviderModelDiscoveryService({
    getProviders: () => [config], runtimeVersion: "test",
  });
  service.register("deepseek-harness", async () => modelOptionsFromMetadata([
    { id: "shared", supportedEffortLevels: ["high"] },
  ], "harness"));
  assert.equal(await service.supports("deepseek-harness", undefined, "high", config.id), false);
  assert.equal(await service.supports("deepseek-harness", "shared", "high", config.id), true);
});

test("single-flight, TTL and snapshot clones prevent repeated fetches and mutation", async () => {
  const config = provider("one");
  let calls = 0;
  let now = 0;
  const service = new ProviderModelDiscoveryService({
    getProviders: () => [config], runtimeVersion: "test", now: () => now, ttlMs: 100,
  });
  service.register("openai-compatible", async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return modelOptionsFromMetadata([{ id: "new-model", supportedEffortLevels: ["high"] }], "provider-api");
  });
  const [first] = await Promise.all(Array.from({ length: 12 }, () => service.getModels(config)));
  assert.equal(calls, 1);
  first![0]!.supportedReasoningEfforts!.push("bad");
  assert.deepEqual((await service.getModels(config))[0]?.supportedReasoningEfforts, ["low", "medium", "high"]);
  now = 101;
  assert.equal((await service.getModels(config))[0]?.id, "new-model");
  await service.getModels(config, true);
  assert.equal(calls, 2);
});

test("outage keeps last valid same-config result and backs off", async () => {
  const config = provider("one");
  let now = 0;
  let calls = 0;
  const service = new ProviderModelDiscoveryService({
    getProviders: () => [config], runtimeVersion: "test", now: () => now,
  });
  service.register("openai-compatible", async () => {
    if (++calls > 1) throw new Error("offline");
    return modelOptionsFromMetadata([{ id: "shared", supportedEffortLevels: ["high"] }], "provider-api");
  });
  await service.getModels(config);
  now = 30 * 60 * 1000 + 1;
  await service.getModels(config, true);
  assert.equal(await service.supports("codex", "shared", "high", config.id), true);
  assert.equal(calls, 2);
  config.apiKey = "new-secret";
  const changed = await service.getModels(config);
  assert.equal(changed[0]?.reasoning?.source, "model-fallback");
  assert.equal(changed[0]?.reasoning?.reported, undefined);
  assert.equal(calls, 3);
});

test("changed config cannot accept an older in-flight response", async () => {
  const config = provider("one");
  let complete!: () => void;
  const service = new ProviderModelDiscoveryService({
    getProviders: () => [config], runtimeVersion: "test",
  });
  service.register("openai-compatible", async () => {
    await new Promise<void>((resolve) => { complete = resolve; });
    return modelOptionsFromMetadata([{ id: "old" }], "provider-api");
  });
  const query = service.getModels(config);
  await new Promise((resolve) => setTimeout(resolve, 0));
  config.baseUrl = "https://changed.invalid/v1";
  complete();
  assert.deepEqual(await query, []);
});

test("all Providers have a total deadline including concurrency queue and at most 3 run", async () => {
  const providers = Array.from({ length: 12 }, (_, i) => provider(`p${i}`));
  let active = 0;
  let peak = 0;
  const service = new ProviderModelDiscoveryService({
    getProviders: () => providers, runtimeVersion: "test", timeoutMs: 25,
  });
  service.register("openai-compatible", async (_provider, signal) => {
    peak = Math.max(peak, ++active);
    try {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      return [];
    } finally { active--; }
  });
  await service.modelOptions();
  assert.equal(peak, 3);
  assert.equal(active, 0);
});

test("slow Providers cannot permanently starve later configurations on periodic refresh", async () => {
  const providers = Array.from({ length: 6 }, (_, i) => provider(`p${i}`));
  let now = 0;
  const service = new ProviderModelDiscoveryService({
    getProviders: () => providers, runtimeVersion: "test", timeoutMs: 20, now: () => now,
  });
  service.register("openai-compatible", async (config, signal) => {
    if (["p0", "p1", "p2"].includes(config.id)) {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    } else {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    signal.throwIfAborted();
    return modelOptionsFromMetadata([{ id: "shared", displayName: "远端已发现", supportedEffortLevels: ["high"] }], "provider-api");
  });
  const first = await service.modelOptions();
  assert.equal(first.get("p3")?.[0]?.label, "shared");
  now = 31_000;
  const second = await service.modelOptions(true);
  assert.equal(second.get("p3")?.[0]?.label, "远端已发现");
  assert.equal(second.get("p5")?.[0]?.label, "远端已发现");
});

test("model response size is bounded before JSON decoding", async () => {
  await assert.rejects(readBoundedModelsJson(new Response("{}", {
    headers: { "content-length": String(3 * 1024 * 1024) },
  })), /models_response_too_large/);
  assert.deepEqual(await readBoundedModelsJson(new Response('{"data":[]}')), { data: [] });
  await assert.rejects(readBoundedModelsJson(new Response("x".repeat(2 * 1024 * 1024 + 1))),
    /models_response_too_large/);
});

test("Compatible uses upstream extensions and enforces only the Codex wire boundary", async () => {
  const config = provider("one");
  const signal = new AbortController().signal;
  const models = await discoverHttpModelOptions(config, signal, (async (url, options) => {
    assert.equal(String(url), `${config.baseUrl}/models`);
    assert.equal((options?.headers as Record<string, string>).Authorization, "Bearer secret");
    assert.equal(options?.redirect, "error");
    assert.equal(options?.signal, signal);
    return new Response(JSON.stringify({ data: [{
      id: "future",
      reasoning: {
        efforts: [{ id: "high", name: "深度" }, { id: "NativeDeep" }],
        defaultEffort: "high",
      },
    }] }));
  }) as typeof fetch);
  assert.deepEqual(models[0]?.supportedReasoningEfforts, ["high"]);
  assert.equal(models[0]?.reasoning?.efforts[0]?.label, "深度");
  assert.equal(models[0]?.reasoning?.defaultEffort, "high");
});

test("invalid HTTP model payload fails refresh rather than erasing a valid snapshot", async () => {
  await assert.rejects(discoverHttpModelOptions(provider("one"), new AbortController().signal,
    (async () => new Response('{"error":"not a catalog"}')) as typeof fetch),
  /models_response_invalid/);
});

test("Codex model/list discovers new native efforts with bounded pagination", async () => {
  const calls: unknown[] = [];
  const signal = new AbortController().signal;
  const client = {
    async request(_method: string, params: unknown, options: { signal?: AbortSignal }) {
      assert.equal(options.signal, signal);
      calls.push(params);
      return calls.length === 1
        ? { data: [{ id: "future", supportedReasoningEfforts: [{ reasoningEffort: "NativeHigh" }] }], nextCursor: "next" }
        : { data: [{ id: "other", supportedReasoningEfforts: [] }], nextCursor: null };
    },
  };
  const models = await discoverCodexModelOptions(client as never, signal);
  assert.equal(calls.length, 2);
  assert.deepEqual(models[0]?.supportedReasoningEfforts, ["NativeHigh"]);
});

test("官方模型发现每一页都保留指定 Provider ID", async () => {
  const calls: Record<string, unknown>[] = [];
  const client = { async request(_method: string, params: Record<string, unknown>) {
    calls.push(params);
    return { data: [{ id: `model-${calls.length}` }], nextCursor: calls.length === 1 ? "next" : null };
  } };
  await discoverCodexModelOptions(client as never, new AbortController().signal, "official_second");
  assert.equal(calls.length, 2);
  assert.equal(calls.every((params) => params.providerConfigId === "official_second"), true);
});

test("catalog side-effect failure never discards successful discovery or rejects callers", async () => {
  for (const callback of [
    () => { throw new Error("sync failed"); },
    async () => { throw new Error("async failed"); },
  ]) {
    const config = provider("one");
    const service = new ProviderModelDiscoveryService({
      getProviders: () => [config], runtimeVersion: "test", onRefresh: callback,
    });
    service.register("openai-compatible", async () =>
      modelOptionsFromMetadata([{ id: "shared", supportedEffortLevels: ["high"] }], "provider-api"));
    assert.equal((await service.getModels(config))[0]?.id, "shared");
    assert.equal(await service.supports("codex", "shared", "high", config.id), true);
    await new Promise((resolve) => setImmediate(resolve));
  }
});
