import type { ProviderConfigInput, StoredProviderConfig } from "./provider-config.js";

/** 默认值只在配置初始化/编辑时确定；会话启动不能再次按名单顺序猜测。 */
export function normalizeProviderDefaultModel(
  value: unknown,
  fallback = "",
  initialModels: readonly string[] = [],
): string {
  if (value !== undefined && typeof value !== "string") {
    throw new Error("invalid_provider_default_model");
  }
  const selected = (typeof value === "string" ? value.trim() : "")
    || fallback.trim() || initialModels[0]?.trim() || "";
  if (selected.length > 256 || /[\u0000-\u001f\u007f]/.test(selected)) {
    throw new Error("invalid_provider_default_model");
  }
  return selected;
}

export function withProviderDefaultModel<T extends StoredProviderConfig>(
  provider: T,
  input: ProviderConfigInput,
  existing?: StoredProviderConfig,
): T {
  return {
    ...provider,
    defaultModel: normalizeProviderDefaultModel(input.defaultModel, existing?.defaultModel, provider.models),
  };
}

export function assertProviderDefaultModelRemoval(
  existing: StoredProviderConfig,
  updated: StoredProviderConfig,
  input: ProviderConfigInput,
): void {
  // SDK 别名等既有默认可能原本不在名单中；仅拦截编辑操作删除已列出的默认项。
  // 远端刷新暂时缺项仍保留固定值，不把其更换为另一个可能产生费用的型号。
  if (input.models !== undefined && existing.defaultModel
    && existing.models.includes(existing.defaultModel)
    && !updated.models.includes(updated.defaultModel)) {
    throw new Error("provider_default_model_removed");
  }
}
