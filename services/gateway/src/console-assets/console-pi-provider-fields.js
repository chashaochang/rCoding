export const PI_APIS = ["auto", "openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"];
export const PI_COMPAT_FIELDS = [
  ["supportsStrictMode", "严格工具校验（OpenAI）"], ["supportsStrictTools", "严格工具校验（Anthropic）"],
  ["supportsDeveloperRole", "Developer 角色"], ["supportsReasoningEffort", "推理强度参数"],
  ["supportsUsageInStreaming", "流式用量统计"], ["supportsFinishReason", "流式结束标记"],
  ["supportsMaxOutputTokens", "最大输出参数（Responses）"],
];

export function piSelect(el, t, label, name, value, options) {
  const row = el("label", "");
  const input = document.createElement("select");
  input.name = name;
  for (const [id, text] of options) {
    const option = document.createElement("option");
    option.value = id; option.textContent = t(text); input.append(option);
  }
  input.value = value ?? "";
  row.append(el("span", "", t(label)), input);
  return row;
}

export function createPiCompatibilityEditor({ el, t, value = {} }) {
  const element = el("details", "provider-pi-compat form-options");
  element.append(el("summary", "", t("协议兼容选项")));
  element.append(el("p", "subtle", t("自动继承协议默认值；自定义接口默认关闭严格工具校验。")));
  const grid = el("div", "api-form-grid");
  for (const [key, label] of PI_COMPAT_FIELDS) {
    grid.append(piSelect(el, t, label, key, value[key] === undefined ? "" : String(value[key]),
      [["", "自动"], ["true", "支持"], ["false", "不支持"]]));
  }
  grid.append(piSelect(el, t, "输出 Token 字段", "maxTokensField", value.maxTokensField,
    [["", "自动"], ["max_tokens", "max_tokens"], ["max_completion_tokens", "max_completion_tokens"]]));
  element.append(grid);
  return { element, getValue() {
    const result = structuredClone(value);
    for (const [key] of [...PI_COMPAT_FIELDS, ["maxTokensField"]]) {
      const selected = element.querySelector(`[name="${key}"]`).value;
      delete result[key];
      if (selected) result[key] = key === "maxTokensField" ? selected : selected === "true";
    }
    return result;
  } };
}

export function buildPiConnectionFields({ provider, el, t }) {
  const grid = el("div", "api-form-grid");
  const label = el("label", "");
  const input = document.createElement("input");
  input.name = "modelProvider"; input.maxLength = 48;
  input.value = provider.modelProvider || "anthropic";
  input.placeholder = "openai / anthropic / google";
  label.append(el("span", "", t("模型 Provider")), input);
  grid.append(label, piSelect(el, t, "API 协议", "modelApi", provider.modelApi || "auto",
    PI_APIS.map(api => [api, api === "auto" ? "自动" : api])));
  const hint = el("p", "subtle api-form-wide", t("自定义 OpenAI 地址默认使用 Chat Completions；也可明确选择 Responses。"));
  grid.append(hint);
  return grid;
}

export function buildPiAgentFields({ provider, el, t }) {
  const section = el("div", "provider-pi-settings");
  const grid = el("div", "api-form-grid");
  grid.append(piSelect(el, t, "思考级别", "thinkingLevel", provider.thinkingLevel || "medium",
    ["off", "minimal", "low", "medium", "high", "xhigh", "max"].map(level => [level, level])));
  grid.append(piSelect(el, t, "信任模式", "trustMode", provider.trustMode || "ask",
    [["ask", "询问"], ["always", "始终信任"], ["never", "从不信任"]]));
  for (const [name, title, multiline] of [["sessionDir", "会话目录", false], ["approvedTools", "允许工具", true]]) {
    const row = el("label", "api-form-wide");
    const input = document.createElement(multiline ? "textarea" : "input");
    input.name = name; input.autocomplete = "off";
    input.value = multiline ? (provider[name] || []).join("\n") : provider[name] || "";
    input.placeholder = t(multiline ? "每行一个工具。" : "留空使用默认目录");
    row.append(el("span", "", t(title)), input); grid.append(row);
  }
  const compat = createPiCompatibilityEditor({ el, t, value: provider.modelCompat });
  section.append(grid, compat.element);
  section.readPiCompatibility = compat.getValue;
  return section;
}

export function readPiProviderFields(card) {
  const value = name => card.querySelector(`[name="${name}"]`)?.value || "";
  return { modelProvider: value("modelProvider"), modelApi: value("modelApi") || "auto",
    modelCompat: card.querySelector(".provider-pi-settings")?.readPiCompatibility() || {},
    thinkingLevel: value("thinkingLevel"), sessionDir: value("sessionDir"), trustMode: value("trustMode"),
    approvedTools: value("approvedTools").split(/\r?\n/).map(x => x.trim()).filter(Boolean) };
}
