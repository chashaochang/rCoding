import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCodexModelCatalog,
  getCodexModelSupportedReasoningEfforts,
  getCodexModelSupportedServiceTiers,
  hasGpt56Models,
} from "./codex-model-catalog.js";
const sixEfforts = ["low", "medium", "high", "xhigh", "max", "ultra"];
const fallbackEfforts = ["low", "medium", "high"];

const bundledCatalog = {
  models: [
    {
      slug: "gpt-5.5",
      display_name: "GPT-5.5",
      description: "Bundled template",
      default_reasoning_level: "medium",
      supported_reasoning_levels: [{ effort: "high", description: "High" }],
      base_instructions: "template instructions",
      model_messages: null,
      instructions_variables: {},
      context_window: 272000,
      max_context_window: 272000,
      effective_context_window_percent: 95,
      use_responses_lite: true,
      additional_speed_tiers: ["fast"],
      service_tiers: [{ id: "priority" }],
      availability_nux: { message: "new model" },
    },
    {
      slug: "gpt-5.4-mini",
      display_name: "GPT-5.4 Mini",
    },
  ],
};

test("detects configured GPT-5.6 model variants", () => {
  assert.equal(hasGpt56Models(["gpt-5.5", "gpt-5.6-sol"]), true);
  assert.equal(hasGpt56Models(["gpt-5.5", "gpt-5.60-sol"]), false);
});

test("Fast 目录生成 CLI 必填三字段，标准型号不继承模板速度且模板保持不变", () => {
  const template = {
    ...bundledCatalog.models[0],
    slug: "gpt-6.1-sol",
    service_tiers: [{ id: "priority", name: "Upstream Fast", description: "Upstream billing claim" }],
  };
  const input = { models: [bundledCatalog.models[0], template] };
  const snapshot = structuredClone(input);
  const catalog = buildCodexModelCatalog(input, ["gpt-6.1-sol", "vendor-future-model"]);

  assert.deepEqual(catalog.models[0]?.service_tiers, [
    { id: "priority", name: "Fast", description: "优先处理请求" },
  ]);
  assert.deepEqual(catalog.models[0]?.additional_speed_tiers, ["fast"]);
  assert.deepEqual(catalog.models[1]?.service_tiers, []);
  assert.deepEqual(catalog.models[1]?.additional_speed_tiers, []);
  assert.deepEqual(input, snapshot);
});

test("builds GPT-5.6 metadata from the bundled GPT-5.5 template", () => {
  const catalog = buildCodexModelCatalog(bundledCatalog, [
    "gpt-5.6-terra",
    "gpt-5.6-luna",
    "gpt-5.6-sol",
    "gpt-5.6-sol",
    "gemini-3.5-flash",
  ]);

  assert.deepEqual(
    catalog.models.map((model) => model.slug),
    [
      "gpt-5.6-terra",
      "gpt-5.6-luna",
      "gpt-5.6-sol",
      "gemini-3.5-flash",
    ],
  );

  const sol = catalog.models.find((model) => model.slug === "gpt-5.6-sol");
  assert.equal(sol?.display_name, "GPT-5.6 Sol");
  assert.equal(sol?.base_instructions, "template instructions");
  assert.equal(sol?.context_window, 272000);
  assert.equal(sol?.effective_context_window_percent, 95);
  assert.deepEqual(getCodexModelSupportedReasoningEfforts(sol), sixEfforts);
  assert.deepEqual(sol?.additional_speed_tiers, ["fast"]);
  assert.deepEqual(sol?.service_tiers, [
    { id: "priority", name: "Fast", description: "优先处理请求" },
  ]);
  assert.deepEqual(getCodexModelSupportedServiceTiers(sol), ["fast"]);
  assert.equal(sol?.availability_nux, null);

  const terra = catalog.models.find((model) => model.slug === "gpt-5.6-terra");
  assert.deepEqual(getCodexModelSupportedReasoningEfforts(terra), sixEfforts);
  assert.deepEqual(getCodexModelSupportedServiceTiers(terra), ["fast"]);
  const luna = catalog.models.find((model) => model.slug === "gpt-5.6-luna");
  assert.deepEqual(getCodexModelSupportedReasoningEfforts(luna), sixEfforts.slice(0, 5));
});

test("can force standard Responses for compatible providers", () => {
  const inherited = buildCodexModelCatalog(bundledCatalog, ["gpt-5.6-sol"]);
  assert.equal(inherited.models[0]?.use_responses_lite, true);

  const standard = buildCodexModelCatalog(
    bundledCatalog,
    ["gpt-5.6-sol", "deepseek-v4-pro"],
    { useResponsesLite: false },
  );
  assert.deepEqual(
    standard.models.map((model) => model.use_responses_lite),
    [false, false],
  );
});

test("JSON 六档同步生成目录且不修改执行模板", () => {
  const efforts = ["low", "medium", "high", "xhigh", "max", "ultra"];
  const template = {
    ...bundledCatalog.models[0],
    slug: "gpt-5.6-sol",
    default_reasoning_level: "low",
    supported_reasoning_levels: efforts.map((effort) => ({
      effort,
      description: `Sol ${effort}`,
    })),
  };
  const snapshot = structuredClone(template);
  const catalog = buildCodexModelCatalog(
    { models: [bundledCatalog.models[0], template] },
    ["gpt-6.1-sol"],
    {
      useResponsesLite: false,
    },
  );
  const sol = catalog.models[0];

  assert.equal(sol?.slug, "gpt-6.1-sol");
  assert.equal(sol?.base_instructions, template.base_instructions);
  assert.equal(sol?.default_reasoning_level, "low");
  assert.equal(sol?.use_responses_lite, false);
  assert.deepEqual(getCodexModelSupportedReasoningEfforts(sol), efforts);
  assert.deepEqual(sol?.supported_reasoning_levels, efforts.map((effort) => ({ effort, description: effort })));
  assert.deepEqual(getCodexModelSupportedServiceTiers(sol), ["fast"]);
  assert.deepEqual(sol?.additional_speed_tiers, ["fast"]);
  assert.deepEqual(sol?.service_tiers, [
    { id: "priority", name: "Fast", description: "优先处理请求" },
  ]);
  assert.deepEqual(template, snapshot);
});

test("GPT-6.1 Sol 档位来自 JSON，近似模板不能覆盖", () => {
  const catalog = buildCodexModelCatalog(
    {
      models: [{
        ...bundledCatalog.models[0],
        supported_reasoning_levels: ["low", "medium", "high", "xhigh"].map(
          (effort) => ({ effort, description: effort }),
        ),
      }],
    },
    ["gpt-6.1-sol"],
  );

  assert.equal(catalog.models[0]?.default_reasoning_level, "low");
  assert.deepEqual(getCodexModelSupportedReasoningEfforts(catalog.models[0]), sixEfforts);
});

test("执行模板元数据保留，JSON 覆盖档位且未知相似型号只用三档", () => {
  const exact = {
    slug: "gpt-6.1-sol",
    description: "native metadata",
    base_instructions: "native instructions",
    default_reasoning_level: "high",
    supported_reasoning_levels: [{ effort: "high", description: "Native High" }],
  };
  const otherModels = [
    "gpt-6-sol", "gpt-6.1-terra", "gpt-6.1-sol-preview", "gpt-6.10-sol",
  ];
  const catalog = buildCodexModelCatalog(
    { models: [...bundledCatalog.models, exact] },
    ["gpt-6.1-sol", ...otherModels],
  );
  const sol = catalog.models[0];

  assert.equal(sol?.description, exact.description);
  assert.equal(sol?.base_instructions, exact.base_instructions);
  assert.equal(sol?.default_reasoning_level, "low");
  assert.deepEqual(getCodexModelSupportedReasoningEfforts(sol), sixEfforts);
  for (const slug of otherModels) {
    const model = catalog.models.find((candidate) => candidate.slug === slug);
    assert.deepEqual(getCodexModelSupportedReasoningEfforts(model), slug === "gpt-6-sol" ? sixEfforts : fallbackEfforts);
    assert.equal(model?.default_reasoning_level, slug === "gpt-6-sol" ? "medium" : undefined);
  }
});

test("builds controlled metadata for third-party provider models", () => {
  const catalog = buildCodexModelCatalog(bundledCatalog, [
    "deepseek-v4-pro",
    "glm-5.2",
    "grok-4.5",
    "vendor-future-model",
  ]);

  for (const slug of [
    "deepseek-v4-pro",
    "glm-5.2",
    "grok-4.5",
    "vendor-future-model",
  ]) {
    const metadata = catalog.models.find((model) => model.slug === slug);
    assert.ok(metadata);
    assert.equal(metadata.display_name, slug);
    assert.equal(metadata.visibility, "list");
    assert.equal(metadata.supported_in_api, true);
    assert.equal(metadata.default_reasoning_level, undefined);
    assert.deepEqual(metadata.supported_reasoning_levels, fallbackEfforts.map((effort) => ({ effort, description: effort })));
    assert.deepEqual(getCodexModelSupportedReasoningEfforts(metadata), fallbackEfforts);
    assert.deepEqual(metadata.additional_speed_tiers, []);
    assert.deepEqual(metadata.service_tiers, []);
    assert.equal(metadata.availability_nux, null);
    assert.equal(metadata.upgrade, null);
  }
  assert.equal(catalog.models.length, 4);
});

test("preserves exact bundled GPT-5.6 metadata and only fills missing variants", () => {
  const catalog = buildCodexModelCatalog(
    {
      models: [
        bundledCatalog.models[0],
        {
          slug: "gpt-5.6-sol",
          display_name: "GPT-5.6 Sol",
          description: "Exact bundled metadata",
          base_instructions: "gpt-5.6 instructions",
          context_window: 400000,
          supported_reasoning_levels: [
            { effort: "high", description: "High" },
            { effort: "ultra", description: "Ultra" },
            { effort: "max", description: "Max" },
          ],
          additional_speed_tiers: ["fast"],
          service_tiers: [{ id: "priority" }],
        },
      ],
    },
    ["gpt-5.6-sol", "gpt-5.6-terra"],
  );

  const sol = catalog.models.find((model) => model.slug === "gpt-5.6-sol");
  assert.equal(sol?.description, "Exact bundled metadata");
  assert.equal(sol?.base_instructions, "gpt-5.6 instructions");
  assert.equal(sol?.context_window, 400000);
  assert.deepEqual(getCodexModelSupportedReasoningEfforts(sol), sixEfforts);
  assert.deepEqual(sol?.additional_speed_tiers, ["fast"]);

  const terra = catalog.models.find((model) => model.slug === "gpt-5.6-terra");
  assert.equal(terra?.base_instructions, "gpt-5.6 instructions");
  assert.equal(terra?.context_window, 400000);
  assert.deepEqual(getCodexModelSupportedReasoningEfforts(terra), sixEfforts);
  assert.deepEqual(terra?.additional_speed_tiers, ["fast"]);
  assert.deepEqual(terra?.service_tiers, [
    { id: "priority", name: "Fast", description: "优先处理请求" },
  ]);
  assert.deepEqual(getCodexModelSupportedServiceTiers(terra), ["fast"]);
  assert.deepEqual(
    catalog.models.map((model) => model.slug),
    ["gpt-5.6-sol", "gpt-5.6-terra"],
  );
});

test("normalizes current and legacy Codex Fast metadata", () => {
  assert.deepEqual(
    getCodexModelSupportedServiceTiers({
      service_tiers: [{ id: "priority" }, { id: "standard" }],
    }),
    ["fast"],
  );
  assert.deepEqual(
    getCodexModelSupportedServiceTiers({
      serviceTiers: [{ id: "priority", name: "Fast" }],
    }),
    ["fast"],
  );
  assert.deepEqual(
    getCodexModelSupportedServiceTiers({
      additional_speed_tiers: ["fast", "fast"],
    }),
    ["fast"],
  );
  assert.deepEqual(
    getCodexModelSupportedServiceTiers({
      additionalSpeedTiers: ["fast"],
    }),
    ["fast"],
  );
  assert.deepEqual(
    getCodexModelSupportedServiceTiers({
      service_tiers: [{ id: "standard" }],
    }),
    [],
  );
});

test("目录使用 JSON 明确的档位与顺序而不是模板声明", () => {
  const catalog = buildCodexModelCatalog(
    {
      models: [
        bundledCatalog.models[0],
        {
          slug: "gpt-5.6-sol",
          supported_reasoning_levels: [
            { effort: "low", description: "Low" },
            { effort: "medium", description: "Medium" },
            { effort: "high", description: "High" },
            { effort: "xhigh", description: "XHigh" },
            { effort: "max", description: "Upstream Max" },
            { effort: "ultra", description: "Upstream Ultra" },
          ],
        },
        {
          slug: "gpt-5.6-terra",
          supported_reasoning_levels: [
            { effort: "low", description: "Low" },
            { effort: "medium", description: "Medium" },
            { effort: "high", description: "High" },
            { effort: "xhigh", description: "XHigh" },
            { effort: "ultra", description: "Unexpected Ultra" },
            { effort: "max", description: "Unexpected Max" },
          ],
        },
        {
          slug: "gpt-5.6-luna",
          supported_reasoning_levels: [
            { effort: "low", description: "Low" },
            { effort: "medium", description: "Medium" },
            { effort: "high", description: "High" },
            { effort: "xhigh", description: "XHigh" },
            { effort: "max", description: "Unexpected Max" },
            { effort: "ultra", description: "Unexpected Ultra" },
          ],
        },
      ],
    },
    ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"],
  );

  const sol = catalog.models.find((model) => model.slug === "gpt-5.6-sol");
  const terra = catalog.models.find((model) => model.slug === "gpt-5.6-terra");
  const luna = catalog.models.find((model) => model.slug === "gpt-5.6-luna");

  assert.deepEqual(getCodexModelSupportedReasoningEfforts(sol), [
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
  ]);
  assert.deepEqual(getCodexModelSupportedReasoningEfforts(terra), [
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
  ]);
  assert.deepEqual(getCodexModelSupportedReasoningEfforts(luna), [
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ]);
});

test("rejects catalogs without a compatible GPT template", () => {
  assert.throws(
    () => buildCodexModelCatalog({ models: [{ slug: "qwen3-coder" }] }, ["gpt-5.6-sol"]),
    /codex_model_catalog_template_missing/,
  );
});
