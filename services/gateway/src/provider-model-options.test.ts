import assert from "node:assert/strict";
import test from "node:test";
import type { PiAgentProviderConfig } from "./provider-config.js";
import { modelOptionsFromMetadata } from "./provider-model-discovery-adapters.js";
import { resolveProviderModelOptions } from "./provider-model-options.js";

const provider: PiAgentProviderConfig = { id: "pi", type: "pi-agent", displayName: "Pi", enabled: true,
  modelProvider: "openai", baseUrl: "https://synthetic.invalid/v1", models: ["gpt-6-astra"], defaultModel: "gpt-6-astra",
  thinkingLevel: "max", trustMode: "ask", modelsSource: "manual", updatedAt: "", order: 0 };
const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

test("Pi 公共模型目录保留SDK原生档位和Provider默认，不被通用三档覆盖", () => {
  const raw = modelOptionsFromMetadata([{ id: "gpt-6-astra", supportedEffortLevels: levels }], "pi-sdk");
  const result = resolveProviderModelOptions(provider, raw);
  assert.deepEqual(result[0]!.supportedReasoningEfforts, levels);
  assert.equal(result[0]!.reasoning!.source, "pi-sdk");
  assert.equal(result[0]!.reasoning!.defaultEffort, "max");
  result[0]!.reasoning!.efforts.pop();
  assert.deepEqual(raw[0]!.reasoning!.efforts.map(e => e.id), levels);
  assert.equal(raw[0]!.reasoning!.defaultEffort, undefined);
});

test("Pi 目录未加载、无原生能力或配置补入型号时保持未知，不猜测档位", () => {
  for (const raw of [[], modelOptionsFromMetadata([{ id: "gpt-6-astra", supportedEffortLevels: ["max"] }], "provider-api")]) {
    const result = resolveProviderModelOptions(provider, raw);
    assert.deepEqual(result[0]!.supportedReasoningEfforts, []);
    assert.equal(result[0]!.reasoning!.status, "unknown");
    assert.equal(result[0]!.reasoning!.source, "pi-sdk");
    assert.equal(result[0]!.reasoning!.defaultEffort, undefined);
  }
});

test("Pi 模型无max映射时目录不增加max；仅关闭推理的模型保留off", () => {
  for (const efforts of [["off", "low", "medium", "high"], ["off"], []]) {
    const raw = modelOptionsFromMetadata([{ id: "gpt-6-astra", supportedEffortLevels: efforts }], "pi-sdk");
    const result = resolveProviderModelOptions(provider, raw);
    assert.deepEqual(result[0]!.supportedReasoningEfforts, efforts);
    assert.equal(result[0]!.reasoning!.defaultEffort, undefined);
    assert.equal(result[0]!.reasoning!.status, efforts.length ? "supported" : "unsupported");
  }
});
