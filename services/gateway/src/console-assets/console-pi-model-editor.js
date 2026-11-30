import { createProviderModelEditor } from "./console-provider-model-editor.js?v=model-list-20261007-default-model-20261007-schedule-recovery-20261020-pi-levels-20261028";
import { PI_APIS, createPiCompatibilityEditor, piSelect } from "./console-pi-provider-fields.js?v=pi-levels-20261028";
import { createPiModelCatalogControl } from "./console-pi-model-catalog.js?v=pi-levels-20261028";

// 只有选中模型创建详情控件；搜索/切换只操作本地草稿，不发起上游请求。
export function createPiModelEditor({ provider, models, defaultModel, el, t, onNotice, onTestModel, lookupModelMetadata, getConnection,
  enhanceSelects = () => {}, disposeSelects = () => {}, refreshSelect = () => {} }) {
  const definitions = new Map((provider.modelDefinitions || []).map(item => [item.id, structuredClone(item)]));
  let selected = defaultModel || models?.[0] || "";
  let readCurrent = () => {};
  let detailRevision = 0;
  const element = el("div", "provider-pi-model-workspace");
  const detail = el("section", "provider-pi-model-detail");
  detail.dataset.role = "piModelDetail";
  function choose(id) {
    readCurrent(); selected = id; renderDetail();
    if (globalThis.matchMedia?.("(max-width: 700px)").matches) detail.scrollIntoView({ block: "start" });
  }
  const list = createProviderModelEditor({ models, defaultModel, el, t, onNotice,
    getLabel: id => definitions.get(id)?.name ? `${definitions.get(id).name} · ${id}` : id,
    onEdit: choose,
    onModelsChanged: ids => {
      if (selected && !ids.includes(selected)) { readCurrent(); selected = ids[0] || ""; renderDetail(); }
    },
  });
  element.append(list.element, detail);

  function field(grid, title, name, value, { number = false, max = 256, placeholder = "自动" } = {}) {
    const label = el("label", "");
    const input = document.createElement("input");
    input.name = name; input.value = value === undefined ? "" : String(value);
    input.type = number ? "number" : "text"; input.placeholder = t(placeholder);
    if (number) { input.min = name.startsWith("cost.") ? "0" : "1"; input.max = String(max); input.step = name.startsWith("cost.") ? "any" : "1"; }
    else input.maxLength = max;
    label.append(el("span", "", t(title)), input); grid.append(label);
    return input;
  }

  function renderDetail() {
    const revision = ++detailRevision;
    disposeSelects(detail.querySelectorAll("select"));
    detail.replaceChildren();
    if (!selected) { readCurrent = () => {}; detail.append(el("p", "subtle", t("选择模型以编辑能力和规格"))); return; }
    const model = structuredClone(definitions.get(selected) || { id: selected });
    const id = selected;
    const head = el("div", "provider-model-editor-head");
    const reset = el("button", "ghost-button", t("重置为自动"));
    reset.type = "button";
    reset.addEventListener("click", () => { definitions.delete(id); readCurrent = () => {}; renderDetail(); list.refreshLabels(); element.dispatchEvent(new Event("input", { bubbles: true })); });
    head.append(el("strong", "", t("模型详情")), reset);
    const modelActions = el("div", "provider-pi-model-actions");
    if (onTestModel) {
      const test = el("button", "ghost-button", t("测试模型"));
      test.type = "button"; test.dataset.role = "piModelTest";
      test.addEventListener("click", () => onTestModel(id));
      modelActions.append(test);
    }
    const grid = el("div", "api-form-grid");
    const idInput = field(grid, "模型 ID", "piModelId", id);
    idInput.readOnly = true;
    const name = field(grid, "显示名称", "piModelName", model.name, { max: 160, placeholder: id });
    const api = piSelect(el, t, "API 协议", "piModelApi", model.api,
      PI_APIS.map(api => [api === "auto" ? "" : api, api === "auto" ? "继承 Provider" : api]));
    api.className = "provider-pi-wide"; grid.append(api);
    grid.append(piSelect(el, t, "推理能力", "piModelReasoning", model.reasoning === undefined ? "" : String(model.reasoning),
      [["", "自动"], ["true", "支持"], ["false", "不支持"]]));
    grid.append(piSelect(el, t, "图片输入", "piModelImage", model.input === undefined ? "" : String(model.input.includes("image")),
      [["", "自动"], ["true", "支持"], ["false", "不支持"]]));
    const context = field(grid, "上下文窗口（Token）", "piModelContext", model.contextWindow, { number: true, max: 10000000 });
    const output = field(grid, "最大输出（Token）", "piModelOutput", model.maxTokens, { number: true, max: 1000000 });
    const prices = el("details", "form-options");
    prices.append(el("summary", "", t("价格（美元 / 百万 Token）")));
    const costGrid = el("div", "api-form-grid");
    const costs = [["input", "输入"], ["output", "输出"], ["cacheRead", "缓存读取"], ["cacheWrite", "缓存写入"]]
      .map(([key, label]) => [key, field(costGrid, label, `cost.${key}`, model.cost?.[key], { number: true, max: 1000000 })]);
    prices.append(costGrid);
    prices.append(el("p", "subtle", t("基础参考价格，阶梯和渠道费用以服务商账单为准；未填不代表免费。")));
    const thinking = el("details", "form-options");
    thinking.append(el("summary", "", t("推理档位映射")), el("p", "subtle", t("填 - 表示不支持；留空继承。xhigh/max 需要填写明确的映射值。")));
    const thinkingGrid = el("div", "api-form-grid");
    const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"].map(level =>
      [level, field(thinkingGrid, level, `thinking.${level}`, model.thinkingLevelMap?.[level] === null ? "-" : model.thinkingLevelMap?.[level], { max: 64 })]);
    thinking.append(thinkingGrid);
    const compat = createPiCompatibilityEditor({ el, t, value: model.compat });
    const hint = el("p", "subtle", t("留空使用已知模型规格；未知模型的能力需按上游说明配置。"));
    detail.append(head, grid, hint, prices, thinking, compat.element);
    readCurrent = () => {
      const next = { id };
      if (name.value.trim()) next.name = name.value.trim();
      const value = key => detail.querySelector(`[name="${key}"]`).value;
      if (value("piModelApi")) next.api = value("piModelApi");
      if (value("piModelReasoning")) next.reasoning = value("piModelReasoning") === "true";
      if (value("piModelImage")) next.input = value("piModelImage") === "true" ? ["text", "image"] : ["text"];
      if (context.value !== "") next.contextWindow = Number(context.value);
      if (output.value !== "") next.maxTokens = Number(output.value);
      if (costs.some(([, input]) => input.value !== "")) next.cost = Object.fromEntries(costs.filter(([, input]) => input.value !== "").map(([key, input]) => [key, Number(input.value)]));
      const mapped = levels.filter(([, input]) => input.value.trim()).map(([key, input]) => [key, input.value.trim() === "-" ? null : input.value.trim()]);
      if (mapped.length) next.thinkingLevelMap = Object.fromEntries(mapped);
      const flags = compat.getValue();
      if (Object.keys(flags).length) next.compat = flags;
      definitions.set(id, next);
    };
    if (lookupModelMetadata) {
      const catalog = createPiModelCatalogControl({ el, t, modelId: id, lookup: lookupModelMetadata, getConnection,
        isCurrent: () => revision === detailRevision && element.isConnected !== false,
        readDraft: () => {
          readCurrent();
          const draft = structuredClone(definitions.get(id));
          // number 输入暂处于未完成状态时，浏览器 value 可能为空但 badInput 为真。
          if (context.validity?.badInput) draft.contextWindow = "invalid";
          if (output.validity?.badInput) draft.maxTokens = "invalid";
          for (const [key, input] of costs) if (input.validity?.badInput) { draft.cost ??= {}; draft.cost[key] = "invalid"; }
          return draft;
        },
        applyDraft: next => {
          name.value = next.name ?? "";
          detail.querySelector('[name="piModelReasoning"]').value = next.reasoning === undefined ? "" : String(next.reasoning);
          detail.querySelector('[name="piModelImage"]').value = next.input === undefined ? "" : String(next.input.includes("image"));
          for (const select of detail.querySelectorAll("select")) refreshSelect(select);
          if (!context.validity?.badInput) context.value = next.contextWindow === undefined ? "" : String(next.contextWindow);
          if (!output.validity?.badInput) output.value = next.maxTokens === undefined ? "" : String(next.maxTokens);
          for (const [key, input] of costs) if (!input.validity?.badInput) input.value = next.cost?.[key] === undefined ? "" : String(next.cost[key]);
          readCurrent(); list.refreshLabels(); element.dispatchEvent(new Event("input", { bubbles: true }));
        },
      });
      catalog.actions.append(...modelActions.children);
      detail.replaceChildren(head, catalog.element, grid, hint, prices, thinking, compat.element);
    } else head.append(modelActions);
    enhanceSelects(detail.querySelectorAll("select"));
  }
  renderDetail();
  function getDefinitions() {
    readCurrent();
    const ids = new Set([...list.getModels(), list.getDefaultModel()]);
    return [...definitions.values()].filter(model => ids.has(model.id) && Object.keys(model).length > 1).map(model => structuredClone(model));
  }
  return { ...list, element, getDefinitions, getValidationError() {
    for (const model of getDefinitions()) {
      if (model.contextWindow !== undefined && model.maxTokens !== undefined && model.maxTokens > model.contextWindow) return t("最大输出不能超过上下文窗口");
    }
    return "";
  } };
}
