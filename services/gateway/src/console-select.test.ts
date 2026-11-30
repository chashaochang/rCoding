import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCodexModelCatalog,
  getCodexModelSupportedReasoningEfforts,
  getCodexModelSupportedServiceTiers,
} from "./codex-model-catalog.js";
import {
  normalizeRuntimeConfigForModel,
  reasoningOptionsForModel,
  supportsFastServiceTier,
  sortModelOptions,
} from "./console-assets/console-select.js";
import { modelOptionsFromMetadata } from "./provider-model-discovery-adapters.js";

test("Console 模型下拉按显示名称自然排序且不修改原数组", () => {
  const models = [
    { id: "gpt-5.10", label: "GPT-5.10" },
    { id: "gpt-5.6-terra", label: "GPT-5.6 Terra" },
    { id: "gpt-5.6-sol", label: "GPT-5.6 Sol" },
    { id: "gpt-5.6-luna", label: "GPT-5.6 Luna" },
  ];

  const sorted = sortModelOptions(models);

  assert.deepEqual(
    sorted.map((item) => item.id),
    ["gpt-5.6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.10"],
  );
  assert.deepEqual(
    models.map((item) => item.id),
    ["gpt-5.10", "gpt-5.6-terra", "gpt-5.6-sol", "gpt-5.6-luna"],
  );
});

test("Console 推理强度完全由模型 metadata 驱动", () => {
  assert.deepEqual(
    reasoningOptionsForModel({
      id: "gpt-5.6-terra",
      supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
    }),
    [
      { value: "", label: "默认 Default" },
      { value: "low", label: "低 Low" },
      { value: "medium", label: "中 Medium" },
      { value: "high", label: "高 High" },
      { value: "xhigh", label: "极高 XHigh" },
    ],
  );
  assert.deepEqual(
    reasoningOptionsForModel({
      id: "custom-model",
      supportedReasoningEfforts: ["max", "ultra"],
    }).slice(-2),
    [
      { value: "max", label: "最高 Max" },
      { value: "ultra", label: "超高 Ultra" },
    ],
  );
  assert.deepEqual(
    reasoningOptionsForModel({ id: "gpt-5.6-sol" }),
    [{ value: "", label: "默认 Default" }],
  );
});

test("Console Fast 能力与运行配置归一化完全由模型 metadata 驱动", () => {
  const fastModel = {
    id: "gpt-5.6-sol",
    supportedReasoningEfforts: ["high", "ultra"],
    supportedServiceTiers: ["fast"],
  };
  assert.equal(supportsFastServiceTier(fastModel), true);
  assert.equal(supportsFastServiceTier({ id: "custom-model" }), false);
  assert.deepEqual(
    normalizeRuntimeConfigForModel(
      { model: "gpt-5.6-sol", reasoningEffort: "ultra", serviceTier: "fast" },
      fastModel,
    ),
    { model: "gpt-5.6-sol", reasoningEffort: "ultra", serviceTier: "fast" },
  );
  assert.deepEqual(
    normalizeRuntimeConfigForModel(
      { model: "custom-model", reasoningEffort: "ultra", serviceTier: "fast" },
      {
        id: "custom-model",
        supportedReasoningEfforts: ["low", "medium"],
        supportedServiceTiers: [],
      },
    ),
    { model: "custom-model", reasoningEffort: "", serviceTier: "" },
  );
});

test("Console 消费 JSON 生成的 GPT-6.1 Sol 档位，Fast 不借用近似模板", () => {
  const efforts = ["low", "medium", "high", "xhigh", "max", "ultra"];
  const catalog = buildCodexModelCatalog(
    {
      models: [{
        slug: "gpt-5.6-sol",
        supported_reasoning_levels: efforts.map((effort) => ({
          effort, description: effort,
        })),
        service_tiers: [{ id: "priority" }],
      }],
    },
    ["gpt-6.1-sol"],
  );
  const metadata = catalog.models[0];
  const model = {
    id: "gpt-6.1-sol",
    supportedReasoningEfforts: getCodexModelSupportedReasoningEfforts(metadata),
    supportedServiceTiers: getCodexModelSupportedServiceTiers(metadata),
  };
  assert.deepEqual(reasoningOptionsForModel(model).map((option) => option.value), ["", ...efforts]);
  const discovered = modelOptionsFromMetadata([
    { id: "gpt-6.1-sol", supportedEffortLevels: efforts },
  ], "provider-api")[0]!;

  assert.deepEqual(
    reasoningOptionsForModel(discovered).map((option) => option.value),
    ["", ...efforts],
  );
  assert.equal(supportsFastServiceTier(model), true);
  // 支持 Fast 只是候选能力；没有主动选择时仍保留标准，不填入速度默认值。
  assert.deepEqual(normalizeRuntimeConfigForModel({ model: model.id, serviceTier: "" }, model),
    { model: model.id, reasoningEffort: "", serviceTier: "" });
  for (const effort of efforts) {
    assert.deepEqual(
      normalizeRuntimeConfigForModel(
        { model: discovered.id, reasoningEffort: effort, serviceTier: "" },
        discovered,
      ),
      { model: discovered.id, reasoningEffort: effort, serviceTier: "" },
    );
  }
});
