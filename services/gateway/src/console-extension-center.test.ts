import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  extensionAvailabilityLabel,
  extensionAvailabilityTone,
  extensionCategoryRequiresWorkspace,
  isCodexExtensionSource,
  normalizeExtensionSources,
  runtimeExtensionItemView,
  selectExtensionCategoryId,
  selectExtensionSourceId,
} from "./console-assets/console-extension-center.js";

const codex = {
  sourceId: "codex:gateway",
  runtimeType: "codex",
  displayName: "Codex（Gateway 环境）",
  enabled: true,
  availability: "available",
  categories: [
    { id: "plugins", label: "插件", mode: "manage", requiresWorkspace: true },
  ],
};

test("Console 扩展来源默认选择 Codex，来源删除后回退首个有效来源", () => {
  const dsh = {
    sourceId: "deepseek-harness:dsh-1",
    runtimeType: "deepseek-harness",
    displayName: "DeepSeek Harness",
    enabled: true,
    availability: "available",
    categories: [
      {
        id: "plugins",
        label: "插件",
        mode: "read",
        requiresWorkspace: false,
      },
    ],
  };

  assert.equal(selectExtensionSourceId([dsh, codex], ""), "codex:gateway");
  assert.equal(
    selectExtensionSourceId([dsh], "codex:gateway"),
    "deepseek-harness:dsh-1",
  );
  assert.equal(selectExtensionSourceId([], "codex:gateway"), "");
});

test("Console 扩展分类按来源能力选择并识别工作区要求", () => {
  const source = {
    sourceId: "deepseek-harness:dsh-1",
    runtimeType: "deepseek-harness",
    displayName: "DeepSeek Harness",
    enabled: true,
    availability: "available",
    categories: [
      {
        id: "agent-presets",
        label: "Agent 模式",
        mode: "read",
        requiresWorkspace: false,
      },
      {
        id: "skills",
        label: "Skills",
        mode: "context-required",
        requiresWorkspace: true,
      },
    ],
  };

  assert.equal(selectExtensionCategoryId(source, "plugins"), "agent-presets");
  assert.equal(selectExtensionCategoryId(source, "skills"), "skills");
  assert.equal(extensionCategoryRequiresWorkspace(source, "skills"), true);
  assert.equal(extensionCategoryRequiresWorkspace(source, "agent-presets"), false);
  assert.equal(isCodexExtensionSource(source), false);
  assert.equal(isCodexExtensionSource(codex), true);
});

test("Console 统一来源响应会过滤无效来源和未知分类", () => {
  const sources = normalizeExtensionSources({
    sources: [
      {
        sourceId: "pi-agent:pi-1",
        runtimeType: "pi-agent",
        displayName: "PI Agent",
        enabled: true,
        availability: "available",
        categories: [
          {
            id: "extensions",
            label: "Extensions",
            mode: "read",
            requiresWorkspace: true,
          },
          {
            id: "unknown",
            label: "Unknown",
            mode: "manage",
            requiresWorkspace: false,
          },
        ],
      },
      { sourceId: "", categories: [] },
    ],
  });

  assert.equal(sources.length, 1);
  assert.deepEqual(sources[0]?.categories.map((item) => item.id), ["extensions"]);
  assert.equal(sources[0]?.categories[0]?.mode, "read");
});

test("Console 非 Codex 分类保持只读且扩展来源错误不再降级", () => {
  const source = readFileSync(
    new URL("./console-assets/console-extensions.js", import.meta.url),
    "utf8",
  );
  const stateSource = readFileSync(
    new URL("./console-assets/console-state.js", import.meta.url),
    "utf8",
  );
  const renderer = /function renderRuntimeItems\(items\) \{[\s\S]*?\n  \}/
    .exec(source)?.[0] || "";

  assert.doesNotMatch(source, /Number\(error\?\.status\) !== 404/);
  assert.doesNotMatch(source, /codexFallbackExtensionSource/);
  assert.doesNotMatch(source, /extensionLegacyMode/);
  assert.doesNotMatch(stateSource, /extensionLegacyMode/);
  assert.match(renderer, /extension-runtime-row/);
  assert.doesNotMatch(renderer, /actionButton|data-extension-action|extension-switch/);
});

test("Console 按 Codex 运行时识别兼容 Provider 并优先选择可用来源", () => {
  const official = { ...codex, sourceId: "codex:official", providerId: "official", enabled: false, availability: "disabled" };
  const compatible = { ...codex, sourceId: "codex:compatible", providerId: "compatible", providerType: "openai-compatible" };
  assert.equal(isCodexExtensionSource(compatible), true);
  assert.equal(selectExtensionSourceId([official, compatible]), "codex:compatible");
  assert.equal(selectExtensionSourceId([official, compatible], "codex:official"), "codex:official");
});

test("Console 来源响应规范化后仍能将扩展请求绑定到所选 Provider", () => {
  // 必须经过真实响应规范化流程，避免只验证未经过滤的手工来源对象。
  const sources = normalizeExtensionSources({
    sources: [
      { ...codex, sourceId: "codex:official", providerId: "official", providerType: "codex", enabled: false, availability: "disabled" },
      { ...codex, sourceId: "codex:compatible", providerId: " compatible ", providerType: " openai-compatible " },
      { ...codex, sourceId: "codex:compatible-2", providerId: "compatible-2", providerType: "openai-compatible" },
    ],
  });
  const selected = sources.find((source) => source.sourceId === selectExtensionSourceId(sources));
  assert.equal(selected?.providerId, "compatible");
  assert.equal(selected?.providerType, "openai-compatible");
  const switched = sources.find((source) => source.sourceId === selectExtensionSourceId(sources, "codex:compatible-2"));
  assert.equal(switched?.providerId, "compatible-2");
  const official = sources.find((source) => source.sourceId === "codex:official");
  assert.equal(official?.providerId, "official");
  assert.equal(official?.providerType, "codex");
});

test("Console 旧来源及无效 Provider 元数据保持兼容且不产生伪标识", () => {
  const sources = normalizeExtensionSources({
    sources: [
      codex,
      { ...codex, sourceId: "codex:blank", providerId: " ", providerType: " " },
      { ...codex, sourceId: "codex:invalid", providerId: 42, providerType: { type: "codex" } },
    ],
  });
  assert.equal(sources.length, 3);
  for (const source of sources) {
    assert.equal(Object.hasOwn(source, "providerId"), false);
    assert.equal(Object.hasOwn(source, "providerType"), false);
  }
});

test("Console 展示 Claude 用户级 Agents 分类与 MCP 连接状态", () => {
  const [claude] = normalizeExtensionSources({
    sources: [{
      sourceId: "claude-code:claude-1",
      providerId: "claude-1",
      runtimeType: "claude-code",
      displayName: "Claude Code",
      enabled: true,
      availability: "available",
      categories: [
        { id: "skills", label: "Skills", mode: "read", requiresWorkspace: true },
        { id: "agents", label: "Agents", mode: "read", requiresWorkspace: true },
        { id: "mcp", label: "MCP", mode: "read", requiresWorkspace: true },
      ],
    }],
  });
  assert.deepEqual(claude?.categories.map((item) => item.id), ["skills", "agents", "mcp"]);
  assert.equal(extensionCategoryRequiresWorkspace(claude, "agents"), true);

  assert.equal(extensionAvailabilityLabel("needs-auth"), "需要授权");
  assert.equal(extensionAvailabilityTone("connected"), "muted");
  assert.equal(extensionAvailabilityTone("failed"), "risk");

  const agent = runtimeExtensionItemView(
    { kind: "claude-agent", id: "agent:reviewer", name: "reviewer", scope: "global", model: "sonnet" },
    "agents",
  );
  assert.deepEqual(agent.meta, ["全局", "模型 sonnet"]);
  const skill = runtimeExtensionItemView(
    { kind: "claude-skill", id: "skill:package:deploy", name: "deploy", scope: "package", pluginName: "acme" },
    "skills",
  );
  assert.deepEqual(skill.meta, ["安装包", "插件 acme"]);
  const builtin = runtimeExtensionItemView(
    { kind: "claude-agent", id: "agent:Explore", name: "Explore", scope: "builtin", isDefault: true },
    "agents",
  );
  assert.deepEqual(builtin.meta, ["内置", "默认"]);
});
