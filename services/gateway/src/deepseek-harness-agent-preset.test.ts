import assert from "node:assert/strict";
import test from "node:test";
import { normalizeDeepSeekHarnessAgentPresetCatalog } from "./deepseek-harness-agent-preset.js";

test("DeepSeek Harness Agent Preset 目录只保留公开且可用的有界元数据", () => {
  const catalog = normalizeDeepSeekHarnessAgentPresetCatalog({
    presets: [
      {
        id: "standard",
        trust: "system",
        isDefault: true,
        name: "标准模式",
        description: "完整编码 Agent",
        apiKey: "不应公开",
      },
      {
        id: "custom-agent",
        trust: "user",
        isDefault: false,
        name: "   ",
        broken: "缺少插件",
      },
      { id: "\0invalid", name: "非法" },
      { id: "x".repeat(161), name: "过长" },
    ],
    authorable: true,
    apiKey: "catalog-secret",
  });

  assert.deepEqual(catalog, {
    presets: [
      {
        id: "standard",
        name: "标准模式",
        description: "完整编码 Agent",
        trust: "system",
        isDefault: true,
      },
      {
        id: "custom-agent",
        name: "custom-agent",
        trust: "user",
        isDefault: false,
        broken: "缺少插件",
      },
    ],
    authorable: true,
  });
  assert.doesNotMatch(JSON.stringify(catalog), /不应公开|catalog-secret|apiKey/);
});

test("DeepSeek Harness Agent Preset 目录最多返回 64 项", () => {
  const catalog = normalizeDeepSeekHarnessAgentPresetCatalog({
    presets: Array.from({ length: 80 }, (_, index) => ({
      id: `preset-${index}`,
      name: `模式 ${index}`,
      trust: index % 2 === 0 ? "system" : "user",
      isDefault: index === 0,
    })),
    authorable: false,
  });

  assert.equal(catalog.presets.length, 64);
  assert.equal(catalog.presets.at(-1)?.id, "preset-63");
  assert.equal(catalog.authorable, false);
});
