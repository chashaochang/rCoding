export type ProviderRuntimeApplyResult =
  | { applied: true }
  | { applied: false; stage: "sync" | "restart"; message: string };

export function providerRuntimeStateFailure(error: unknown): {
  statusCode: number; body: { error: string; message: string; runtimeApplied?: false };
} | undefined {
  if (!(error instanceof Error)) return undefined;
  if (["codex_provider_runtime_busy", "codex_provider_runtime_changing"].includes(error.message)) {
    return { statusCode: 409, body: { error: "codex_provider_runtime_busy",
      message: "此 Provider 正在使用或调整，请结束当前任务后重试。" } };
  }
  if (error.message.startsWith("codex_provider_process_stop_")) {
    return { statusCode: 503, body: { error: "provider_runtime_apply_failed", runtimeApplied: false,
      message: "此 Provider 的服务尚未完成退出，配置未应用，请检查服务状态后重试。" } };
  }
  return undefined;
}

/** 保存配置和应用运行态是两个阶段；只返回固定提示，避免底层错误泄露密钥。 */
export async function applySavedProviderRuntimeConfig(sync: () => Promise<unknown>): Promise<ProviderRuntimeApplyResult> {
  try { await sync(); return { applied: true }; }
  catch { return { applied: false, stage: "sync", message: "配置已保存，但写入运行配置失败，请检查服务端文件权限后重试保存。" }; }
}

export async function applySavedProviderRuntime(
  sync: () => Promise<unknown>,
  restart: () => Promise<unknown>,
): Promise<ProviderRuntimeApplyResult> {
  const synced = await applySavedProviderRuntimeConfig(sync);
  if (!synced.applied) return synced;
  try {
    await restart();
  } catch {
    return { applied: false, stage: "restart", message: "配置已保存，但运行服务重新加载失败，请检查服务状态后重试保存。" };
  }
  return { applied: true };
}
