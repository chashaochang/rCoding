import assert from "node:assert/strict";
import test from "node:test";
import {
  providerPermissionModes,
  providerRuntimeConfigRequest,
  providerSupportsAction,
  providerSupportsFeature,
  resolveConsoleProviderCapabilities,
} from "./console-assets/console-provider-capabilities.js";

test("Console 为已知 Provider 提供保守兼容能力", () => {
  const codex = resolveConsoleProviderCapabilities({ provider: "codex" });
  const claude = resolveConsoleProviderCapabilities({ provider: "claude-code" });
  const pi = resolveConsoleProviderCapabilities({ provider: "pi-agent" });
  const harness = resolveConsoleProviderCapabilities({
    provider: "deepseek-harness",
  });
  const antigravity = resolveConsoleProviderCapabilities({ provider: "antigravity" });

  assert.equal(codex.actions.steer, true);
  assert.deepEqual(codex.runtimeConfig.permissionModes, ["ask", "auto", "full"]);
  assert.deepEqual(claude.runtimeConfig.permissionModes, []);
  // 兜底矩阵需与 Gateway provider-capabilities.ts 一致，Claude Code 支持切换推理强度。
  assert.equal(claude.runtimeConfig.reasoningEffort, true);
  assert.equal(claude.runtimeConfig.serviceTier, false);
  assert.equal(pi.runtimeConfig.reasoningEffort, true);
  assert.equal(harness.runtimeConfig.reasoningEffort, true);
  assert.equal(claude.actions.continue, true);
  assert.equal(pi.actions.continue, true);
  assert.equal(pi.actions.steer, true);
  assert.equal(pi.actions.interrupt, true);
  assert.equal(pi.actions.rebuild, true);
  assert.equal(pi.actions.updateRuntimeConfig, true);
  assert.deepEqual(harness.runtimeConfig.permissionModes, ["ask", "full"]);
  assert.deepEqual(antigravity.runtimeConfig.permissionModes, ["ask", "auto", "full"]);
  assert.equal(antigravity.runtimeConfig.reasoningEffort, true);
  assert.equal(antigravity.actions.steer, true);
  assert.equal(harness.features.contextUsage, true);
  assert.equal(codex.features.extensionAccess, "manage");
  assert.equal(claude.features.extensionAccess, "isolated");
  assert.equal(pi.features.extensionAccess, "read");
  assert.equal(harness.features.extensionAccess, "context-required");
  assert.equal(harness.features.externalSessionImport, false);
});

test("Console 优先使用服务端能力且异常字段按关闭处理", () => {
  const capabilities = resolveConsoleProviderCapabilities({
    provider: "codex",
    capabilities: {
      sessionTypes: ["development", "invalid", "assistant"],
      actions: {
        continue: false,
        interrupt: true,
        steer: "yes",
        fork: true,
        rebuild: true,
        updateRuntimeConfig: false,
      },
      runtimeConfig: {
        model: true,
        reasoningEffort: false,
        serviceTier: false,
        permissionModes: ["full", "invalid", "full"],
      },
      features: {
        memory: false,
        agentPresets: false,
        contextUsage: true,
        accountUsage: false,
        extensions: true,
        extensionAccess: "future-mode",
        externalSessionImport: "yes",
        diagnostics: true,
      },
    },
  });

  assert.deepEqual(capabilities.sessionTypes, ["development", "assistant"]);
  assert.equal(capabilities.actions.continue, false);
  assert.equal(capabilities.actions.interrupt, true);
  assert.equal(capabilities.actions.steer, false);
  assert.deepEqual(capabilities.runtimeConfig.permissionModes, ["full"]);
  assert.equal(capabilities.features.extensionAccess, "unavailable");
  assert.equal(capabilities.features.externalSessionImport, false);
});

test("Console 未知 Provider 不开放高风险动作", () => {
  const unknown = { provider: "future-agent" };

  assert.equal(providerSupportsAction(unknown, "continue"), false);
  assert.equal(providerSupportsAction(unknown, "interrupt"), false);
  assert.equal(providerSupportsFeature(unknown, "memory"), false);
  assert.deepEqual(providerPermissionModes(unknown), []);
});

test("Console 能力对象和权限数组彼此隔离", () => {
  const first = resolveConsoleProviderCapabilities({ provider: "deepseek-harness" });
  const second = resolveConsoleProviderCapabilities({ provider: "deepseek-harness" });

  first.runtimeConfig.permissionModes.push("full");
  first.actions.interrupt = false;

  assert.deepEqual(second.runtimeConfig.permissionModes, ["ask", "full"]);
  assert.equal(second.actions.interrupt, true);
});

test("Console 运行配置请求会移除 Provider 不支持的字段", () => {
  assert.deepEqual(
    providerRuntimeConfigRequest(
      { provider: "claude-code" },
      {
        model: "claude-sonnet-4-6",
        reasoningEffort: "high",
        serviceTier: "fast",
      },
    ),
    {
      model: "claude-sonnet-4-6",
      reasoningEffort: "high",
      serviceTier: null,
    },
  );
});
