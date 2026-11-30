export const PROVIDER_PREVIEW_LIMIT = 6;

/** 摘要只处理有界的模型标识；凭据和编辑草稿不进入展示模型。 */
export function providerOverviewModels(provider) {
  const models = [...new Set((Array.isArray(provider?.models) ? provider.models : [])
    .slice(0, 256).filter((id) => typeof id === "string" && id.trim()))];
  const defaultModel = typeof provider?.defaultModel === "string" ? provider.defaultModel : "";
  if (models.includes(defaultModel)) {
    models.splice(models.indexOf(defaultModel), 1);
    models.unshift(defaultModel);
  }
  return { count: models.length, models: models.slice(0, PROVIDER_PREVIEW_LIMIT), defaultModel };
}

export function renderProviderOverview({ provider, container, el, t, tf, providerTypeLabel, onEdit }) {
  if (!container) return;
  container.replaceChildren();
  if (!provider) {
    container.append(el("p", "provider-overview-empty subtle", t("请添加 Provider 后进行配置。")));
    return;
  }
  const { count, models, defaultModel } = providerOverviewModels(provider);
  const header = el("header", "provider-overview-heading");
  const title = el("div", "provider-overview-title");
  title.append(el("h3", "", provider.displayName || "Provider"),
    el("span", `tag ${provider.enabled ? "ok" : "muted"}`, t(provider.enabled ? "已启用" : "已停用")));
  function editButton(label, tab, className = "ghost-button") {
    const button = el("button", className, t(label));
    button.type = "button";
    button.dataset.role = tab === "models" ? "overviewModels" : "overviewEdit";
    button.addEventListener("click", () => onEdit(provider.id, tab));
    return button;
  }
  header.append(title, editButton("编辑配置", "connection"));
  const properties = el("dl", "provider-overview-properties");
  const authentication = provider.type === "deepseek-harness"
    ? (provider.hasAuthToken ? "Token" : t("未配置"))
    : provider.hasApiKey ? "API Key"
      : provider.type === "codex" || provider.requiresApiKey === false ? t("运行时管理") : t("未配置");
  for (const [label, value] of [["运行时", providerTypeLabel(provider.type)],
    ["认证方式", authentication], ["默认模型", defaultModel || t("尚未设置默认模型")],
    ["模型数量", String(count)]]) {
    const item = el("div", "provider-overview-property");
    item.append(el("dt", "", t(label)), el("dd", "", value));
    properties.append(item);
  }
  const modelHeading = el("div", "provider-overview-model-heading");
  modelHeading.append(el("h4", "", t("模型预览")), editButton("管理模型", "models"));
  const list = el("div", "provider-overview-models");
  for (const id of models) {
    const row = el("div", "provider-overview-model");
    row.append(el("code", "", id), el("span", id === defaultModel ? "provider-default-model" : "subtle",
      t(id === defaultModel ? "默认模型" : "已配置")));
    list.append(row);
  }
  if (!models.length) list.append(el("p", "subtle", t("暂无模型")));
  const footer = el("div", "provider-overview-footer");
  footer.append(editButton(tf("查看全部 {count} 个模型", { count }), "models", "ghost-button provider-models-link"));
  container.append(header, properties, modelHeading, list, footer);
}
