import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveConsoleProviderCapabilities } from "./console-assets/console-provider-capabilities.js";
import { sessionComposerAction, sessionComposerButtonLabels } from "./console-assets/console-session-composer.js";

const codexCapabilities = resolveConsoleProviderCapabilities({ provider: "codex" });

test("Console 插话说明归入发送按钮，运行与空闲状态随会话自动切换", () => {
  const input = { prompt: "补充要求", canContinue: true,
    capabilities: resolveConsoleProviderCapabilities({ provider: "pi-agent" }), loading: false };
  const running = sessionComposerAction({ ...input, sessionStatus: "running" });
  assert.equal(sessionComposerButtonLabels(running.action, "running").buttonLabel, "插话");
  assert.equal(sessionComposerButtonLabels(running.action, "running").buttonTitle, "插话引导当前任务");
  const idle = sessionComposerAction({ ...input, sessionStatus: "completed" });
  assert.equal(sessionComposerButtonLabels(idle.action, "completed").buttonLabel, "发送");
  const empty = sessionComposerAction({ ...input, prompt: "", sessionStatus: "running" });
  assert.equal(sessionComposerButtonLabels(empty.action, "running").buttonLabel, "中断");
});

test("Console 组合输入框有正文时优先发送", () => {
  assert.deepEqual(
    sessionComposerAction({
      sessionStatus: "running",
      prompt: "继续处理",
      canContinue: true,
      capabilities: codexCapabilities,
      loading: false,
    }),
    {
      action: "send",
      buttonDisabled: false,
      inputDisabled: false,
    },
  );
});

test("Console 组合输入框运行中空正文时切换为中断", () => {
  assert.deepEqual(
    sessionComposerAction({
      sessionStatus: "starting",
      prompt: "   ",
      canContinue: false,
      capabilities: codexCapabilities,
      loading: false,
    }),
    {
      action: "interrupt",
      buttonDisabled: false,
      inputDisabled: false,
    },
  );
});

test("Console 组合输入框空闲空正文时只禁用按钮", () => {
  assert.deepEqual(
    sessionComposerAction({
      sessionStatus: "completed",
      prompt: "",
      canContinue: true,
      capabilities: codexCapabilities,
      loading: false,
    }),
    {
      action: "send",
      buttonDisabled: true,
      inputDisabled: false,
    },
  );
});

test("Console 组合输入框提交期间禁用输入和按钮", () => {
  assert.deepEqual(
    sessionComposerAction({
      sessionStatus: "running",
      prompt: "继续处理",
      canContinue: true,
      capabilities: codexCapabilities,
      loading: true,
    }),
    {
      action: "send",
      buttonDisabled: true,
      inputDisabled: true,
    },
  );
});

test("Console 运行配置保存期间允许编辑但禁止发送旧配置", () => {
  for (const sessionStatus of ["completed", "running"]) {
    assert.deepEqual(sessionComposerAction({
      sessionStatus,
      prompt: "继续处理",
      canContinue: true,
      capabilities: codexCapabilities,
      loading: false,
      runtimeConfigSaving: true,
    }), { action: "send", buttonDisabled: true, inputDisabled: false });
  }
});

test("Console 运行配置保存期间仍允许中断当前轮", () => {
  assert.deepEqual(sessionComposerAction({
    sessionStatus: "running",
    prompt: "",
    canContinue: true,
    capabilities: codexCapabilities,
    loading: false,
    runtimeConfigSaving: true,
  }), { action: "interrupt", buttonDisabled: false, inputDisabled: false });
});

test("Console 待审批时可以中断，不会发送已保留的草稿", () => {
  for (const provider of ["antigravity", "codex"]) {
    assert.deepEqual(sessionComposerAction({
      sessionStatus: "waiting-approval",
      prompt: "等待后再发送的草稿",
      canContinue: false,
      capabilities: resolveConsoleProviderCapabilities({ provider }),
      loading: false,
    }), { action: "interrupt", buttonDisabled: false, inputDisabled: true });
  }
});

test("Console PI Agent 运行中支持中断和插话", () => {
  const capabilities = resolveConsoleProviderCapabilities({ provider: "pi-agent" });

  assert.deepEqual(
    sessionComposerAction({
      sessionStatus: "running",
      prompt: "",
      canContinue: false,
      capabilities,
      loading: false,
    }),
    {
      action: "interrupt",
      buttonDisabled: false,
      inputDisabled: false,
    },
  );
  assert.deepEqual(
    sessionComposerAction({
      sessionStatus: "running",
      prompt: "继续处理",
      canContinue: false,
      capabilities,
      loading: false,
    }),
    {
      action: "send",
      buttonDisabled: false,
      inputDisabled: false,
    },
  );
});

test("Console PI Agent 可恢复会话支持继续发送", () => {
  assert.deepEqual(
    sessionComposerAction({
      sessionStatus: "completed",
      prompt: "继续处理",
      canContinue: true,
      capabilities: resolveConsoleProviderCapabilities({ provider: "pi-agent" }),
      loading: false,
    }),
    {
      action: "send",
      buttonDisabled: false,
      inputDisabled: false,
    },
  );
});
