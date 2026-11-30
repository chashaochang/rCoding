import { providerIconElement, resolveModelBrandKey } from "./console-provider-icon.js";

export const MAX_PROVIDER_MODELS = 256;
const DEFAULT_VISIBLE_MODEL_CHIPS = 24;

export function normalizeProviderModels(source) {
  return [...new Set((Array.isArray(source) ? source : [])
    .filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean))]
    .slice(0, MAX_PROVIDER_MODELS);
}

export function validateNewProviderModel(value, models) {
  const model = String(value || "").trim();
  if (!model) return "empty";
  if (model.length > 256 || /[\r\n,]/.test(model)) return "single";
  if (models.includes(model)) return "duplicate";
  if (models.length >= MAX_PROVIDER_MODELS) return "limit";
  return null;
}

function createIconSvg(pathD, filled = false) {
  const ns = "http://www.w3.org/2000/svg";
  const make = typeof document.createElementNS === "function"
    ? (tag) => document.createElementNS(ns, tag)
    : (tag) => document.createElement(tag);
  const svg = make("svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = make("path");
  path.setAttribute("d", pathD);
  if (filled) path.setAttribute("fill", "currentColor");
  svg.append(path);
  return svg;
}

const STAR_PATH = "M12 3.6l2.45 4.96 5.47.8-3.96 3.86.93 5.45L12 16.1l-4.89 2.57.93-5.45-3.96-3.86 5.47-.8L12 3.6z";
const SEARCH_PATH = "M11 4a7 7 0 1 0 4.95 11.95L20 20l-4.05-4.05A7 7 0 0 0 11 4z";
const PLUS_PATH = "M12 5v14M5 12h14";
const CLOSE_PATH = "M18 6L6 18M6 6l12 12";
const CHECK_PATH = "M5 13l4 4L19 7";

// 列表只维护本地数组；保存、刷新及默认策略由 Provider 控制器统一负责。
export function createProviderModelEditor({
  models: initialModels, defaultModel = "", el, t, onNotice, onEdit, onModelsChanged, getLabel,
}) {
  let models = normalizeProviderModels(initialModels);
  let selectedDefault = String(defaultModel || "").trim() || models[0] || "";
  let expanded = false;
  let editing = selectedDefault;
  let searchOpen = Boolean(onEdit);

  const section = el("section", `provider-model-editor${onEdit ? " is-list-mode" : " is-chip-mode"}`);
  section.dataset.role = "providerModelEditor";

  const heading = el("div", "provider-model-editor-head");
  const headingLeft = el("div", "provider-model-editor-title-wrap");
  const title = el("strong", "");
  const defaultSummary = el("span", "provider-model-default-summary");
  headingLeft.append(title, defaultSummary);

  const toolbar = el("div", "provider-model-editor-tools");

  // 紧凑搜索区：放大镜图标点击后原地展开小输入框
  const searchWrap = el("div", "provider-model-search-wrap");
  const searchToggle = el("button", "icon-button provider-model-icon-btn");
  searchToggle.type = "button";
  searchToggle.dataset.role = "modelSearchToggle";
  searchToggle.title = t("搜索模型");
  searchToggle.setAttribute("aria-label", t("搜索模型"));
  searchToggle.append(createIconSvg(SEARCH_PATH));

  const search = document.createElement("input");
  search.type = "search";
  search.className = "provider-model-compact-input";
  search.dataset.role = "modelSearch";
  search.placeholder = t("搜索模型…");
  search.setAttribute("aria-label", t("搜索模型"));
  search.hidden = !searchOpen;
  search.addEventListener("input", render);
  search.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !onEdit) {
      search.value = "";
      searchOpen = false;
      search.hidden = true;
      searchWrap.classList.toggle("is-open", false);
      render();
    }
  });
  searchToggle.addEventListener("click", () => {
    searchOpen = !searchOpen;
    search.hidden = !searchOpen;
    searchWrap.classList.toggle("is-open", searchOpen);
    if (searchOpen) {
      search.focus();
    } else if (search.value) {
      search.value = "";
      render();
    }
  });
  if (searchOpen) searchWrap.classList.toggle("is-open", true);
  searchWrap.append(searchToggle, search);

  // 紧凑添加区：点击“+ 添加”原地展开小输入框 + 确认/取消图标
  const addWrap = el("div", "provider-model-add-wrap");
  const addToggle = el("button", "ghost-button provider-model-add-trigger");
  addToggle.type = "button";
  addToggle.dataset.role = "modelAdd";
  addToggle.append(createIconSvg(PLUS_PATH), el("span", "", t("添加模型")));

  const addRow = el("div", "provider-model-add-row");
  addRow.hidden = true;
  const input = document.createElement("input");
  input.type = "text";
  input.className = "provider-model-compact-input";
  input.maxLength = 256;
  input.dataset.role = "modelAddInput";
  input.autocomplete = "off";
  input.placeholder = t("输入模型 ID");
  input.setAttribute("aria-label", t("模型名称"));
  const confirm = el("button", "icon-button provider-model-icon-btn is-confirm");
  confirm.type = "button";
  confirm.dataset.role = "modelAddConfirm";
  confirm.title = t("添加");
  confirm.setAttribute("aria-label", t("添加"));
  confirm.append(createIconSvg(CHECK_PATH));
  const cancel = el("button", "icon-button provider-model-icon-btn");
  cancel.type = "button";
  cancel.title = t("取消");
  cancel.setAttribute("aria-label", t("取消"));
  cancel.append(createIconSvg(CLOSE_PATH));
  addRow.append(input, confirm, cancel);
  addWrap.append(addToggle, addRow);

  toolbar.append(searchWrap, addWrap);
  heading.append(headingLeft, toolbar);
  section.append(heading);

  const message = el("p", "api-config-message risk");
  message.hidden = true;
  message.setAttribute("role", "status");
  const defaultInput = document.createElement("input");
  defaultInput.type = "hidden";
  defaultInput.name = "defaultModel";
  section.append(message, defaultInput);

  const rows = el("div", "provider-model-editor-rows");
  section.append(rows);

  const expand = el("button", "ghost-button provider-model-expand-btn");
  expand.type = "button";
  expand.dataset.role = "modelExpand";
  expand.addEventListener("click", () => { expanded = !expanded; render(); });
  section.append(expand);

  function closeAdd() {
    addRow.hidden = true;
    addToggle.hidden = false;
    message.textContent = "";
    message.hidden = true;
  }

  function render() {
    title.textContent = t("模型") + " (" + models.length + ")";
    rows.replaceChildren();
    addToggle.disabled = models.length >= MAX_PROVIDER_MODELS;
    defaultInput.value = selectedDefault;
    // 已保存默认在折叠外也可见；远端刷新暂时缺项不能悄悄替换它。
    defaultSummary.textContent = selectedDefault ? selectedDefault : t("未设默认");
    defaultSummary.title = selectedDefault ? `${t("默认模型")}: ${selectedDefault}` : t("尚未设置默认模型");
    if (!models.length) rows.append(el("p", "subtle", t("暂无模型，点击添加或刷新列表")));
    const query = search.value?.trim().toLowerCase() || "";
    const matches = query ? models.filter(model => `${model} ${getLabel?.(model) || ""}`.toLowerCase().includes(query)) : models;
    if (query && !matches.length) rows.append(el("p", "subtle", t("没有匹配的模型")));

    const visibleLimit = onEdit ? 12 : DEFAULT_VISIBLE_MODEL_CHIPS;
    for (const model of query || expanded ? matches : matches.slice(0, visibleLimit)) {
      const isDefault = model === selectedDefault;
      const row = el("div", `provider-model-editor-row${isDefault ? " is-default" : ""}`);
      row.dataset.modelId = model;
      if (onEdit) row.classList.toggle("selected", editing === model);

      // 设为默认 / 默认标识：统一用精致星标图标
      if (isDefault) {
        const starBadge = el("span", "provider-model-default-star");
        starBadge.title = t("默认模型");
        starBadge.setAttribute("aria-label", t("默认"));
        starBadge.append(createIconSvg(STAR_PATH, true));
        row.append(starBadge);
      } else {
        const makeDefault = el("button", "provider-model-set-default");
        makeDefault.type = "button";
        makeDefault.dataset.role = "modelSetDefault";
        makeDefault.title = t("设为默认");
        makeDefault.setAttribute("aria-label", t("设为默认") + ": " + model);
        makeDefault.append(createIconSvg(STAR_PATH, false));
        makeDefault.addEventListener("click", () => {
          selectedDefault = model;
          render();
          section.dispatchEvent(new Event("input", { bubbles: true }));
        });
        row.append(makeDefault);
      }

      const brandKey = resolveModelBrandKey(model);
      const brandIcon = providerIconElement(brandKey, { size: 14, fallbackText: getLabel?.(model) || model });
      brandIcon.className = `${brandIcon.className || "provider-icon"} provider-model-chip-icon`;
      row.append(brandIcon);

      const name = el(onEdit ? "button" : "span", "provider-model-editor-name", getLabel?.(model) || model);
      name.title = model;
      if (onEdit) {
        name.type = "button";
        name.dataset.role = "modelEdit";
        name.setAttribute("aria-label", t("编辑模型") + ": " + model);
        name.setAttribute("aria-pressed", editing === model ? "true" : "false");
        name.addEventListener("click", () => { editing = model; onEdit(model); render(); });
      }
      row.append(name);

      const remove = el("button", "provider-model-remove");
      remove.type = "button";
      remove.dataset.role = "modelRemove";
      remove.title = t("删除模型");
      remove.setAttribute("aria-label", t("删除模型") + ": " + model);
      remove.append(createIconSvg(CLOSE_PATH));
      remove.addEventListener("click", async () => {
        if (selectedDefault === model) {
          onNotice?.(t("请先更改默认模型"));
          return;
        }
        models = models.filter((item) => item !== model);
        onModelsChanged?.([...models]);
        render();
        section.dispatchEvent(new Event("input", { bubbles: true }));
      });
      row.append(remove);
      rows.append(row);
    }

    expand.hidden = Boolean(query) || models.length <= visibleLimit;
    expand.textContent = expanded ? t("收起") : t("展开全部") + " (" + models.length + ")";
  }

  function add() {
    const error = validateNewProviderModel(input.value, models);
    const errors = { empty: "请输入模型名称", single: "请一次添加一个模型，名称最多 256 个字符",
      duplicate: "这个模型已在列表中", limit: "最多支持 256 个模型" };
    if (error) { message.hidden = false; message.textContent = t(errors[error]); return; }
    models = [...models, input.value.trim()];
    onModelsChanged?.([...models]);
    if (!selectedDefault) selectedDefault = models[0];
    input.value = "";
    closeAdd();
    render();
    section.dispatchEvent(new Event("input", { bubbles: true }));
  }

  addToggle.addEventListener("click", () => {
    addToggle.hidden = true;
    addRow.hidden = false;
    input.focus();
  });
  cancel.addEventListener("click", closeAdd);
  confirm.addEventListener("click", add);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); add(); }
    if (event.key === "Escape") { event.preventDefault(); closeAdd(); }
  });

  render();
  return {
    element: section,
    toolbar,
    getModels: () => [...models],
    getDefaultModel: () => selectedDefault,
    refreshLabels: render,
    replaceModels(value) {
      models = normalizeProviderModels(value);
      onModelsChanged?.([...models]);
      if (!selectedDefault) selectedDefault = models[0] || "";
      render();
    },
  };
}
