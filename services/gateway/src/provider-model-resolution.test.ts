import assert from "node:assert/strict";
import test from "node:test";
import type { StoredProviderConfig } from "./provider-config.js";
import {
  describeProviderDefaultModel,
  resolveProviderModelForStart,
} from "./provider-model-resolution.js";

function provider(
  type: StoredProviderConfig["type"],
  overrides: Partial<StoredProviderConfig> = {},
): StoredProviderConfig {
  const base = {
    id: `${type}-provider`,
    type,
    displayName: type,
    baseUrl: "https://provider.example.com/v1",
    apiKey: "secret-key",
    models: ["model-a", "model-b"],
    defaultModel: "model-a",
    modelsSource: "manual" as const,
    updatedAt: "2026-09-14T00:00:00.000Z",
    order: 0,
  };

  switch (type) {
    case "codex":
    case "openai-compatible":
      return {
        ...base,
        type,
        providerName: `${type}-runtime`,
        ...overrides,
      } as StoredProviderConfig;
    case "claude-code":
      return {
        ...base,
        type,
        enabled: true,
        command: "claude",
        homePath: "/tmp/claude",
        defaultModel: "model-a",
        permissionMode: "default",
        autoApprove: false,
        ...overrides,
      } as StoredProviderConfig;
    case "pi-agent":
      return {
        ...base,
        type,
        enabled: true,
        modelProvider: "anthropic",
        defaultModel: "model-a",
        thinkingLevel: "medium",
        trustMode: "workspace",
        ...overrides,
      } as StoredProviderConfig;
    case "deepseek-harness":
      return {
        ...base,
        type,
        enabled: true,
        command: "dsh",
        defaultModel: "model-a",
        ...overrides,
      } as StoredProviderConfig;
  }
}

test("显式模型优先于 Provider 默认和模型目录", () => {
  assert.deepEqual(
    resolveProviderModelForStart(
      provider("claude-code", { defaultModel: "model-default" }),
      "  model-explicit  ",
    ),
    { model: "model-explicit", source: "explicit" },
  );
});

test("运行时 Provider 使用已配置默认模型", () => {
  for (const type of [
    "claude-code",
    "pi-agent",
    "deepseek-harness",
  ] as const) {
    assert.deepEqual(
      resolveProviderModelForStart(
        provider(type, { defaultModel: "  model-default  " }),
        undefined,
      ),
      { model: "model-default", source: "provider-default" },
    );
  }
});

test("Codex 类 Provider 未指定模型时使用固定默认而不随目录顺序变化", () => {
  for (const type of ["codex", "openai-compatible"] as const) {
    assert.deepEqual(
      resolveProviderModelForStart(
        provider(type, { models: ["model-first", "model-second"], defaultModel: "model-second" }),
        undefined,
      ),
      { model: "model-second", source: "provider-default" },
    );
  }
});

test("所有 Provider 无固定默认时必须本次明确选择，不交给运行时猜测", () => {
  for (const type of [
    "claude-code",
    "pi-agent",
    "deepseek-harness",
    "codex",
    "openai-compatible",
  ] as const) {
    assert.throws(
      () => resolveProviderModelForStart(provider(type, { defaultModel: "", models: ["first"] }), undefined),
      /session_model_required/,
    );
  }
});

test("Codex 类 Provider 完全没有模型时拒绝创建", () => {
  for (const type of ["codex", "openai-compatible"] as const) {
    assert.throws(
      () => resolveProviderModelForStart(
        provider(type, { models: [], defaultModel: "" }),
        undefined,
      ),
      /session_model_required/,
    );
  }
});

test("模型目录默认描述不抛错并保留真实来源", () => {
  assert.deepEqual(
    describeProviderDefaultModel(provider("codex", { models: [], defaultModel: "" })),
    { defaultModel: undefined, defaultModelSource: "unconfigured" },
  );
  assert.deepEqual(
    describeProviderDefaultModel(
      provider("pi-agent", { defaultModel: "", models: ["model-a"] }),
    ),
    { defaultModel: undefined, defaultModelSource: "unconfigured" },
  );
});
