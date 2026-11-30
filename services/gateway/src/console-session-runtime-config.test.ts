import assert from "node:assert/strict";
import test from "node:test";
import {
  canUpdateSessionRuntimeConfig,
  runtimeConfigRadioTargetIndex,
  sessionRuntimeConfigFromSession,
  shouldCloseRuntimeConfigForScroll,
} from "./console-assets/console-session-runtime-config.js";
import { resolveConsoleProviderCapabilities } from "./console-assets/console-provider-capabilities.js";
import { reasoningOptionsForModel } from "./console-assets/console-select.js";

test("Console 动态显示未来原生档位与接口标签，缺失元数据仅默认", () => {
  const options = reasoningOptionsForModel({
    supportedReasoningEfforts: ["NativeDeep"],
    reasoning: { efforts: [{ id: "NativeDeep", label: "深度" }] },
  });
  assert.deepEqual(options.map((option: { value: string }) => option.value), ["", "NativeDeep"]);
  assert.equal(options[1]?.label, "深度");
  assert.deepEqual(reasoningOptionsForModel({}).map((option: { value: string }) => option.value), [""]);
  assert.deepEqual(reasoningOptionsForModel({
    supportedReasoningEfforts: ["low"], reasoning: { status: "unsupported", efforts: [] },
  }).map((option: { value: string }) => option.value), [""]);
});

test("Console 只为支持在线更新的 Provider 开放运行配置", () => {
  assert.equal(
    canUpdateSessionRuntimeConfig(
      resolveConsoleProviderCapabilities({ provider: "codex" }),
    ),
    true,
  );
  assert.equal(
    canUpdateSessionRuntimeConfig(
      resolveConsoleProviderCapabilities({ provider: "deepseek-harness" }),
    ),
    true,
  );
  assert.equal(
    canUpdateSessionRuntimeConfig(
      resolveConsoleProviderCapabilities({ provider: "pi-agent" }),
    ),
    true,
  );
  assert.equal(
    canUpdateSessionRuntimeConfig(
      resolveConsoleProviderCapabilities({ provider: "future-agent" }),
    ),
    false,
  );
});

test("Console 运行配置单选组支持方向键循环与首尾定位", () => {
  assert.equal(runtimeConfigRadioTargetIndex("ArrowRight", 0, 3), 1);
  assert.equal(runtimeConfigRadioTargetIndex("ArrowDown", 2, 3), 0);
  assert.equal(runtimeConfigRadioTargetIndex("ArrowLeft", 0, 3), 2);
  assert.equal(runtimeConfigRadioTargetIndex("ArrowUp", 1, 3), 0);
  assert.equal(runtimeConfigRadioTargetIndex("Home", 2, 3), 0);
  assert.equal(runtimeConfigRadioTargetIndex("End", 0, 3), 2);
  assert.equal(runtimeConfigRadioTargetIndex("Tab", 0, 3), null);
  assert.equal(runtimeConfigRadioTargetIndex("ArrowRight", 0, 0), null);
});

test("Console 运行配置弹窗内部滚动保持打开，外部滚动才关闭", () => {
  const insideTarget = { id: "inside" };
  const outsideTarget = { id: "outside" };
  const popover = {
    contains(target: unknown) {
      return target === insideTarget;
    },
  };

  assert.equal(shouldCloseRuntimeConfigForScroll(popover, insideTarget), false);
  assert.equal(shouldCloseRuntimeConfigForScroll(popover, outsideTarget), true);
  assert.equal(shouldCloseRuntimeConfigForScroll(popover, null), true);
});

test("Console 保存后从 Gateway 权威会话重建运行配置草稿", () => {
  assert.deepEqual(
    sessionRuntimeConfigFromSession({
      id: "session-1",
      modelOverride: "gpt-5.6-sol",
      modelLabel: "GPT-5.6 Sol",
      reasoningEffort: "high",
      serviceTier: "fast",
    }),
    {
      sessionId: "session-1",
      model: "gpt-5.6-sol",
      reasoningEffort: "high",
      serviceTier: "fast",
    },
  );
  assert.deepEqual(
    sessionRuntimeConfigFromSession({
      id: "session-2",
      modelLabel: "gpt-5.6-terra",
      reasoningEffort: null,
      serviceTier: "priority",
    }),
    {
      sessionId: "session-2",
      model: "gpt-5.6-terra",
      reasoningEffort: "",
      serviceTier: "",
    },
  );
});

test("Console 已清除模型覆盖时运行配置显示默认而非旧模型标签", () => {
  assert.deepEqual(
    sessionRuntimeConfigFromSession({
      id: "session-default",
      modelOverride: null,
      modelLabel: "gpt-6-sol",
      reasoningEffort: null,
      serviceTier: null,
    }),
    {
      sessionId: "session-default",
      model: "",
      reasoningEffort: "",
      serviceTier: "",
    },
  );
});
