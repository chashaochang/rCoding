import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

const DEFAULT_MODEL_SOURCES = new Set([
  "provider-default",
  "catalog-first",
  "runtime-default",
  "unconfigured",
]);

function normalized(value) {
  return String(value || "").trim();
}

/**
 * 只消费 Gateway 明确下发的默认模型语义。来源字段缺失时不根据模型列表
 * 首项猜测，避免界面显示的模型与实际创建请求不一致。
 */
export function providerDefaultModelDescriptor(catalog = {}) {
  const sourceValue = normalized(catalog?.defaultModelSource);
  const source = DEFAULT_MODEL_SOURCES.has(sourceValue) ? sourceValue : "";
  const model = normalized(catalog?.defaultModel);
  const models = Array.isArray(catalog?.models) ? catalog.models : [];
  const option = models.find((item) => normalized(item?.id) === model);
  return {
    model,
    source,
    label: model ? normalized(option?.label) || model : "",
  };
}

export function providerDefaultModelLabel(catalog = {}) {
  const descriptor = providerDefaultModelDescriptor(catalog);
  if (descriptor.source === "unconfigured") return t("请先设置默认模型");
  if (descriptor.source === "runtime-default") {
    return t("由 Provider 决定");
  }
  if (descriptor.label) {
    return tf(descriptor.source === "provider-default" ? "默认 · {model}" : "自动 · {model}", { model: descriptor.label });
  }
  if (descriptor.source === "catalog-first") {
    return t("请先配置模型");
  }
  return t("默认模型");
}

export function providerDefaultModelSubtitle(catalog = {}) {
  const descriptor = providerDefaultModelDescriptor(catalog);
  if (descriptor.source === "unconfigured") return t("请先设置默认模型或选择本次模型");
  if (descriptor.source === "runtime-default") {
    return t("使用 Provider 当前默认配置");
  }
  if (descriptor.source === "catalog-first" && !descriptor.model) {
    return t("当前 Provider 没有可用模型");
  }
  return t("Gateway 默认");
}
