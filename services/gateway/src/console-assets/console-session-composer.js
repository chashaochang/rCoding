import { resolveConsoleProviderCapabilities } from "./console-provider-capabilities.js?v=console-provider-capabilities-20260912-schedule-recovery-20261020-handoff-20261119-antigravity-20261123-capabilities-deveco-code-20261126";

export function sessionComposerAction({
  sessionStatus,
  prompt,
  canContinue,
  capabilities,
  loading,
  runtimeConfigSaving,
}) {
  const resolved = resolveConsoleProviderCapabilities(capabilities);
  const active = sessionStatus === "running" || sessionStatus === "starting";
  const waiting = sessionStatus === "waiting-approval";
  const canSteer = active && resolved.actions.steer;
  const canInterrupt = (active || waiting) && resolved.actions.interrupt;
  // 待审批时原草稿保留，但不能插话，也不能挡住停止入口。
  const canCompose = !waiting && (active
    ? canSteer
    : Boolean(canContinue && resolved.actions.continue));
  const hasPrompt = String(prompt || "").trim().length > 0;
  const action = canInterrupt && (!hasPrompt || !canCompose) ? "interrupt" : "send";
  const inputDisabled = Boolean(loading || !canCompose);
  const buttonDisabled = Boolean(
    loading
    || (action === "send" && runtimeConfigSaving)
    || (action === "send" ? !hasPrompt || !canCompose : !canInterrupt),
  );

  return {
    action,
    buttonDisabled,
    inputDisabled,
  };
}

export function sessionComposerButtonLabels(action, sessionStatus) {
  if (action === "interrupt") return { buttonLabel: "中断", buttonTitle: "中断当前会话" };
  const active = sessionStatus === "running" || sessionStatus === "starting";
  return active
    ? { buttonLabel: "插话", buttonTitle: "插话引导当前任务" }
    : { buttonLabel: "发送", buttonTitle: "发送" };
}
