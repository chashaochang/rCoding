import assert from "node:assert/strict";
import test from "node:test";
import { selectCodexModelMetadataProfile } from "./codex-model-metadata-profile.js";

const bundledModels = [
  {
    slug: "gpt-5.5",
    display_name: "GPT-5.5",
    base_instructions: "stable instructions",
  },
  {
    slug: "gpt-5.6-sol",
    display_name: "GPT-5.6 Sol",
    base_instructions: "gpt-5.6 instructions",
  },
];

test("metadata profile 对官方模型使用 exact bundled 元数据", () => {
  const selected = selectCodexModelMetadataProfile(
    bundledModels,
    "gpt-5.6-sol",
  );

  assert.equal(selected.profileId, "bundled-exact");
  assert.equal(selected.template.slug, "gpt-5.6-sol");
  assert.equal(selected.exactBundled, true);
});

test("metadata profile 为缺失 GPT-5.6 变体选择同系列模板", () => {
  const selected = selectCodexModelMetadataProfile(
    bundledModels,
    "gpt-5.6-terra",
  );

  assert.equal(selected.profileId, "gpt-5.6-compatible");
  assert.equal(selected.template.slug, "gpt-5.6-sol");
  assert.equal(selected.exactBundled, false);
});

test("metadata profile 为第三方模型选择稳定开发模板", () => {
  const selected = selectCodexModelMetadataProfile(
    bundledModels,
    "deepseek-v4-pro",
  );

  assert.equal(selected.profileId, "openai-compatible-development");
  assert.equal(selected.template.slug, "gpt-5.5");
  assert.equal(selected.exactBundled, false);
});

test("metadata profile 为精确 GPT-6.1 Sol 优先选择 Sol 兼容模板", () => {
  const selected = selectCodexModelMetadataProfile(
    [{ slug: "gpt-5.6-terra" }, ...bundledModels],
    " GPT-6.1-SOL ",
  );

  assert.equal(selected.profileId, "gpt-sol-compatible");
  assert.equal(selected.template.slug, "gpt-5.6-sol");
  assert.equal(selected.exactBundled, false);
});

test("metadata profile 为 GPT-6.1 Sol 保留 exact bundled 优先级", () => {
  const exact = { slug: "gpt-6.1-sol", base_instructions: "native instructions" };
  const selected = selectCodexModelMetadataProfile(
    [...bundledModels, exact],
    "gpt-6.1-sol",
  );

  assert.equal(selected.profileId, "bundled-exact");
  assert.equal(selected.template, exact);
  assert.equal(selected.exactBundled, true);
});

test("metadata profile 为 GPT-6.1 Sol 回退到既有安全 GPT 模板", () => {
  for (const template of [
    { slug: "gpt-5.6-terra" },
    { slug: "gpt-5.5" },
    { slug: "gpt-5.4" },
  ]) {
    const selected = selectCodexModelMetadataProfile(
      [{ slug: "vendor-model" }, template],
      "gpt-6.1-sol",
    );

    assert.equal(selected.profileId, "gpt-sol-compatible");
    assert.equal(selected.template, template);
    assert.equal(selected.exactBundled, false);
  }
  assert.throws(
    () => selectCodexModelMetadataProfile([{ slug: "vendor-model" }], "gpt-6.1-sol"),
    /codex_model_catalog_template_missing/,
  );
});

test("metadata profile 不为未知 GPT-6 或相似 Sol 型号借用推理能力", () => {
  for (const model of [
    "gpt-6-sol",
    "gpt-6.1-terra",
    "gpt-6.1-sol-preview",
    "gpt-6.10-sol",
    "vendor-sol",
  ]) {
    const selected = selectCodexModelMetadataProfile(bundledModels, model);
    assert.equal(selected.profileId, "openai-compatible-development");
  }
});

test("metadata profile 缺少安全模板时明确失败", () => {
  assert.throws(
    () => selectCodexModelMetadataProfile([], "deepseek-v4-pro"),
    /codex_model_catalog_template_missing/,
  );
});
