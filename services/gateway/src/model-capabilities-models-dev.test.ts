import assert from "node:assert/strict";
import test from "node:test";
import { compileModelReasoningPolicy } from "./model-reasoning-policy-schema.js";
import { activateModelReasoningPolicy } from "./model-reasoning-policy.js";
import { applyModelReasoning } from "./provider-model-options.js";
import { buildCodexModelCatalog } from "./codex-model-catalog.js";
import { PiModelCatalogService } from "./pi-agent-model-catalog.js";
import { handleModelCapabilitiesModelsDevRoute } from "./model-capabilities-models-dev-route.js";
import { mergeModelReasoningPolicyUpgrade, updateModelReasoningPolicyState } from "./model-reasoning-policy-upgrade.js";

const SAMPLE_CATALOG = {
  openai: {
    name: "OpenAI",
    api: "https://api.openai.com/v1",
    models: {
      "gpt-5.4": {
        id: "gpt-5.4",
        name: "GPT-5.4",
        reasoning: true,
        modalities: { input: ["text", "image"] },
        limit: { context: 400000, output: 128000 },
        cost: { input: 2.5, output: 10, cache_read: 0.25 },
      },
      "gpt-4o-mini": {
        id: "gpt-4o-mini",
        name: "GPT-4o mini",
        reasoning: false,
        modalities: { input: ["text", "image"] },
        limit: { context: 128000, output: 16384 },
        cost: { input: 0.15, output: 0.6 },
      },
    },
  },
  anthropic: {
    name: "Anthropic",
    api: "https://api.anthropic.com",
    models: {
      "claude-sonnet-4-6": {
        id: "claude-sonnet-4-6",
        name: "Claude Sonnet 4.6",
        reasoning: true,
        modalities: { input: ["text", "image"] },
        limit: { context: 200000, output: 64000 },
        cost: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
      },
    },
  },
};

function makeCatalogService(payload: unknown = SAMPLE_CATALOG) {
  let fetches = 0;
  const service = new PiModelCatalogService({
    fetcher: (async () => {
      fetches += 1;
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch,
  });
  return { service, fetchCount: () => fetches };
}

test("模型能力 Schema 支持两层作用域、全能力元数据与严格边界校验", () => {
  const index = compileModelReasoningPolicy({
    schemaVersion: 1,
    fallback: { efforts: ["low", "medium", "high"], serviceTiers: ["standard"] },
    models: [
      {
        protocol: "codex",
        model: "gpt-5.4",
        efforts: ["low", "medium", "high"],
        defaultEffort: "medium",
        serviceTiers: ["standard"],
        contextWindow: 400000,
        maxTokens: 128000,
        input: ["text", "image"],
        cost: { input: 2.5, output: 10 },
        source: "models.dev",
      },
      {
        protocol: "codex",
        providerConfigId: "provider-relay-1",
        model: "gpt-5.4",
        efforts: ["low", "high", "xhigh"],
        defaultEffort: "high",
        serviceTiers: ["standard", "fast"],
        displayName: "Relay GPT-5.4",
        contextWindow: 256000,
        maxTokens: 64000,
        source: "manual",
      },
      {
        protocol: "antigravity",
        providerConfigId: "ag-local",
        model: "gemini-3-pro",
        efforts: ["low", "medium", "high"],
        defaultEffort: "high",
        contextWindow: 1000000,
        maxTokens: 65536,
        input: ["text", "image"],
        source: "models.dev",
      },
    ],
  });

  // Provider 实例级覆盖高于协议通用规则
  const scoped = index.findExplicit("codex", "gpt-5.4", "provider-relay-1");
  assert.equal(scoped?.scope, "provider");
  assert.equal(scoped?.entry.contextWindow, 256000);
  assert.equal(index.resolve("codex", "gpt-5.4", "provider-relay-1").defaultEffort, "high");
  assert.deepEqual(index.resolveServiceTiers("codex", "gpt-5.4", "provider-relay-1"), ["standard", "fast"]);

  // 其他未覆写的同协议实例自动回落到协议通用规则
  const shared = index.findExplicit("codex", "gpt-5.4", "provider-other");
  assert.equal(shared?.scope, "protocol");
  assert.equal(shared?.entry.contextWindow, 400000);
  assert.equal(index.resolve("codex", "gpt-5.4", "provider-other").defaultEffort, "medium");

  // 最大输出超过上下文窗口必须拒绝
  assert.throws(() => compileModelReasoningPolicy({
    schemaVersion: 1,
    fallback: { efforts: ["low", "medium", "high"] },
    models: [{ protocol: "codex", model: "bad", efforts: ["high"], contextWindow: 8000, maxTokens: 16000 }],
  }), /max_tokens_invalid/);
});

test("全部 Provider 均优先消费模型能力中心的显式覆盖，未覆盖时保留原生探测", () => {
  const index = compileModelReasoningPolicy({
    schemaVersion: 1,
    fallback: { efforts: ["low", "medium", "high"], serviceTiers: ["standard"] },
    models: [
      {
        protocol: "pi-agent",
        providerConfigId: "pi-1",
        model: "claude-sonnet-4-6",
        efforts: ["low", "high", "max"],
        defaultEffort: "high",
        contextWindow: 200000,
        maxTokens: 64000,
        input: ["text", "image"],
        cost: { input: 3, output: 15 },
      },
      {
        protocol: "antigravity",
        model: "gemini-3-pro",
        efforts: ["low", "medium", "high"],
        defaultEffort: "medium",
        contextWindow: 1000000,
      },
      {
        protocol: "deepseek-harness",
        providerConfigId: "dsh-remote",
        model: "deepseek-v4-pro",
        efforts: ["off", "high"],
        defaultEffort: "high",
        contextWindow: 128000,
      },
      {
        protocol: "codex",
        providerConfigId: "codex-custom",
        model: "gpt-5.5",
        efforts: ["low", "high"],
        defaultEffort: "high",
        serviceTiers: ["standard", "fast"],
        displayName: "Custom GPT-5.5",
        contextWindow: 512000,
      },
    ],
  });

  const restore = activateModelReasoningPolicy(index);
  try {
    const piOptions = applyModelReasoning({ id: "pi-1", type: "pi-agent" }, [
      { id: "claude-sonnet-4-6", label: "claude-sonnet-4-6", source: "config" },
      {
        id: "unconfigured-model",
        label: "unconfigured-model",
        source: "config",
        reasoning: { status: "supported", source: "pi-sdk", efforts: [{ id: "low", label: "low" }] },
      },
    ]);
    assert.deepEqual(piOptions[0]?.supportedReasoningEfforts, ["low", "high", "max"]);
    assert.equal(piOptions[0]?.contextWindow, 200000);
    assert.equal(piOptions[0]?.maxTokens, 64000);
    assert.deepEqual(piOptions[0]?.input, ["text", "image"]);
    assert.equal(piOptions[1]?.reasoning?.source, "pi-sdk");

    const agOptions = applyModelReasoning({ id: "ag-1", type: "antigravity" }, [
      { id: "gemini-3-pro", label: "Gemini 3 Pro", source: "config" },
    ]);
    assert.deepEqual(agOptions[0]?.supportedReasoningEfforts, ["low", "medium", "high"]);
    assert.equal(agOptions[0]?.contextWindow, 1000000);

    const dshOptions = applyModelReasoning({ id: "dsh-remote", type: "deepseek-harness", baseUrl: "https://dsh.example.com" }, [
      { id: "deepseek-v4-pro", label: "deepseek-v4-pro", source: "config" },
    ]);
    assert.deepEqual(dshOptions[0]?.supportedReasoningEfforts, ["off", "high"]);
    assert.equal(dshOptions[0]?.contextWindow, 128000);

    const codexCatalog = buildCodexModelCatalog({
      models: [{ slug: "gpt-5.5", display_name: "GPT-5.5", context_window: 128000 }],
    }, ["gpt-5.5"], { providerConfigId: "codex-custom" });
    assert.equal(codexCatalog.models[0]?.context_window, 512000);
    assert.equal(codexCatalog.models[0]?.display_name, "Custom GPT-5.5");
    assert.deepEqual(codexCatalog.models[0]?.additional_speed_tiers, ["fast"]);
  } finally {
    restore();
  }
});

test("三方升级保留 Provider 实例级覆盖与 models.dev 导入项", () => {
  const builtin = compileModelReasoningPolicy({
    schemaVersion: 1,
    fallback: { efforts: ["low", "medium", "high"] },
    models: [{ protocol: "codex", model: "gpt-5.5", efforts: ["low", "medium", "high"] }],
  }).document();
  const initialState = {
    policy: builtin,
    builtinBaseline: builtin,
    deletedModels: [],
    maintainedModels: [],
    maintainedFallback: false,
  };
  const updatedPolicy = compileModelReasoningPolicy({
    schemaVersion: 1,
    fallback: { efforts: ["low", "medium", "high"] },
    models: [
      ...builtin.models,
      {
        protocol: "codex",
        providerConfigId: "p-1",
        model: "gpt-5.4",
        efforts: ["low", "medium", "high", "xhigh"],
        contextWindow: 400000,
        source: "models.dev",
      },
    ],
  }).document();
  const saved = updateModelReasoningPolicyState(initialState, updatedPolicy);
  const upgraded = mergeModelReasoningPolicyUpgrade(saved, builtin);
  assert.ok(upgraded.policy.models.some((item) => item.providerConfigId === "p-1" && item.model === "gpt-5.4"));
});

test("models.dev 搜索分页与批量匹配接口共享有界缓存且推导合理默认档位", async () => {
  const { service, fetchCount } = makeCatalogService();

  const searchRes = await handleModelCapabilitiesModelsDevRoute({
    method: "GET",
    pathname: "/model-capabilities/models-dev",
    searchParams: new URLSearchParams({ q: "gpt", limit: "1", offset: "0" }),
    authorized: true,
    readBody: async () => ({}),
  }, service);
  assert.equal(searchRes?.statusCode, 200);
  const searchBody = searchRes!.body as any;
  assert.equal(searchBody.total, 2);
  assert.equal(searchBody.items.length, 1);
  assert.equal(searchBody.providers.length, 2);

  const matchRes = await handleModelCapabilitiesModelsDevRoute({
    method: "POST",
    pathname: "/model-capabilities/models-dev/match",
    authorized: true,
    readBody: async () => ({
      protocol: "codex",
      modelProvider: "openai",
      models: ["gpt-5.4", "gpt-4o-mini", "unknown-local-model"],
    }),
  }, service);
  assert.equal(matchRes?.statusCode, 200);
  const matchBody = matchRes!.body as any;
  assert.equal(matchBody.items.length, 3);
  assert.equal(matchBody.items[0].matched, true);
  assert.deepEqual(matchBody.items[0].suggested.efforts, ["low", "medium", "high", "xhigh"]);
  assert.equal(matchBody.items[0].suggested.contextWindow, 400000);
  assert.deepEqual(matchBody.items[1].suggested.efforts, []);
  assert.equal(matchBody.items[2].matched, false);
  // 搜索与批量匹配共享同一次快照下载
  assert.equal(fetchCount(), 1);

  // 已有显式策略（含 max/ultra/fast）的 GPT 模型匹配时必须保留原档位与速度配置
  const catalogWithSol = {
    openai: {
      name: "OpenAI",
      api: "https://api.openai.com/v1",
      models: {
        "gpt-5.6-sol": {
          id: "gpt-5.6-sol",
          name: "GPT-5.6 Sol",
          reasoning: true,
          modalities: { input: ["text", "image"] },
          limit: { context: 1050000, output: 128000 },
        },
      },
    },
  };
  const { service: solService } = makeCatalogService(catalogWithSol);
  const policyIndex = compileModelReasoningPolicy({
    schemaVersion: 1,
    fallback: { efforts: ["low", "medium", "high"], serviceTiers: ["standard"] },
    models: [
      {
        protocol: "codex",
        model: "gpt-5.6-sol",
        efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
        defaultEffort: "low",
        serviceTiers: ["standard", "fast"],
      },
    ],
  });
  const solRes = await handleModelCapabilitiesModelsDevRoute({
    method: "POST",
    pathname: "/model-capabilities/models-dev/match",
    authorized: true,
    readBody: async () => ({ protocol: "codex", models: ["gpt-5.6-sol"] }),
  }, solService, policyIndex);
  const solItem = (solRes!.body as any).items[0];
  assert.deepEqual(solItem.suggested.efforts, ["low", "medium", "high", "xhigh", "max", "ultra"]);
  assert.equal(solItem.suggested.defaultEffort, "low");
  assert.deepEqual(solItem.suggested.serviceTiers, ["standard", "fast"]);
  assert.equal(solItem.suggested.contextWindow, 1050000);
});
