import { t, subscribeConsoleLocale } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  formatCapabilitySummary,
  mergeModelsDevCapabilityEntries,
  providerTypeToPolicyProtocol,
  reasoningModelKey,
  reasoningPolicyPage,
  upsertReasoningModel,
} from "./console-model-reasoning-data.js?v=model-capabilities-20261125-deveco-code-20261126-preserve-efforts-20261126";
import { createModelsDevImportPanel } from "./console-model-capabilities-import.js?v=model-capabilities-20261125-deveco-code-20261126-preserve-efforts-20261126";
import { providerIconElement, resolveModelBrandKey } from "./console-provider-icon.js";
import { bindMenuPopover } from "./console-overlay.js?v=overlay-20261130";


function createActionSvg(documentRef, pathD) {
  const ns = "http://www.w3.org/2000/svg";
  const make = typeof documentRef.createElementNS === "function"
    ? (tag) => documentRef.createElementNS(ns, tag)
    : (tag) => documentRef.createElement(tag);
  const svg = make("svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = make("path");
  path.setAttribute("d", pathD);
  svg.append(path);
  return svg;
}

const EDIT_ICON_PATH = "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z";
const DELETE_ICON_PATH = "M18 6L6 18M6 6l12 12";

const PROTOCOL_LABELS = {
  codex: "Codex / OpenAI 兼容",
  "claude-code": "Claude Code",
  "pi-agent": "PI Agent",
  "deepseek-harness": "DeepSeek Harness",
  antigravity: "Antigravity CLI",
};

function parseOptionalInt(raw) {
  const value = String(raw ?? "").trim();
  if (!value) return undefined;
  const num = Number(value);
  return Number.isSafeInteger(num) ? num : NaN;
}

function parseOptionalPrice(raw) {
  const value = String(raw ?? "").trim();
  if (!value) return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : NaN;
}

export function createModelReasoningController({
  elements: e,
  requestJson,
  refreshDashboard,
  confirmDialogController,
  refreshSelect = () => {},
  getProviders = () => [],
  inline = false,
  documentRef = globalThis.document,
  translate = t,
  subscribeLocale = subscribeConsoleLocale,
}) {
  let current = null;
  let openState = inline;
  let loading = null;
  let saving = false;
  let mode = "table";
  let page = 0;
  let original = null;
  let editorDirty = false;
  let jsonOriginal = "";
  const text = (value, args = {}) => Object.entries(args).reduce((message, [key, val]) =>
    message.replaceAll(`{${key}}`, String(val)), translate(value));
  const node = (tag, content = "", className = "") => {
    const result = documentRef.createElement(tag);
    result.textContent = content; result.className = className; return result;
  };
  const status = (message = "", tone = "") => {
    if (!e.status) return;
    e.status.textContent = message; e.status.setAttribute("data-tone", tone);
  };
  const dirty = () => editorDirty || (mode === "json" && e.jsonText.value !== jsonOriginal);
  const descriptor = () => current?.protocols.find((item) => item.id === e.protocol.value);
  const selectedEfforts = () => [...e.efforts.querySelectorAll("input[data-effort]")]
    .filter((item) => item.checked).map((item) => item.dataset.effort);
  const supportsFast = () => e.protocol.value === "codex" && descriptor()?.serviceTiers?.includes("fast");
  const selectedServiceTiers = () => ["standard", ...([...e.serviceTiers.querySelectorAll("input[data-service-tier]")]
    .some((item) => item.dataset.serviceTier === "fast" && item.checked) && supportsFast() ? ["fast"] : [])];

  function parseFilterValue() {
    const raw = String(e.protocolFilter?.value || "");
    if (raw.startsWith("provider:")) return { protocol: "", providerConfigId: raw.slice("provider:".length) };
    if (raw.startsWith("protocol:")) return { protocol: raw.slice("protocol:".length), providerConfigId: "" };
    return { protocol: raw, providerConfigId: "" };
  }

  function providerDisplayName(providerConfigId) {
    if (!providerConfigId) return "";
    const found = getProviders().find((item) => item.id === providerConfigId);
    return found?.displayName || providerConfigId;
  }

  function options(select, values, selected = "") {
    if (!select) return;
    select.replaceChildren(...values.map(([value, label]) => {
      const option = node("option", label); option.value = value; return option;
    }));
    select.value = selected;
    refreshSelect(select);
  }

  function syncScopeSelectors() {
    if (!current) return;
    const protocolEntries = current.protocols.map((item) => [item.id, text(PROTOCOL_LABELS[item.id] || item.id)]);
    options(e.protocol, protocolEntries, e.protocol.value || protocolEntries[0]?.[0] || "codex");

    const providers = getProviders();
    if (inline && providers.length) {
      const filterOpts = [
        ["", text("全部范围")],
        ...providers.map((item) => [`provider:${item.id}`, `${item.displayName || item.id} (${text("专属")})`]),
        ...current.protocols.map((item) => [`protocol:${item.id}`, `${text(PROTOCOL_LABELS[item.id] || item.id)} (${text("通用")})`]),
      ];
      options(e.protocolFilter, filterOpts, e.protocolFilter.value);
    } else {
      options(e.protocolFilter, [["", text("全部运行方式")], ...protocolEntries], e.protocolFilter.value);
    }

    if (e.providerScope) {
      const proto = e.protocol.value;
      const matchingProviders = providers.filter((item) => providerTypeToPolicyProtocol(item.type) === proto);
      const scopeOpts = [
        ["", text("该协议全部 Provider 通用")],
        ...matchingProviders.map((item) => [item.id, `${item.displayName || item.id} (${text("仅覆盖此 Provider")})`]),
      ];
      const previous = e.providerScope.value;
      if (previous && !scopeOpts.some(([id]) => id === previous)) {
        scopeOpts.push([previous, previous]);
      }
      options(e.providerScope, scopeOpts, previous);
    }
  }

  function busy() {
    e.dialog?.setAttribute("aria-busy", saving || loading ? "true" : "false");
    const rootItems = e.dialog ? [...e.dialog.querySelectorAll("button,input,select,textarea")] : [];
    for (const item of [...rootItems, ...Object.values(e)]) {
      if (!item || ["trigger", "dialog", "status", "rows", "importPanel"].some((name) => e[name] === item)) continue;
      if (e.importPanel?.contains?.(item)) continue;
      item.disabled = Boolean(saving || loading);
    }
    const filter = parseFilterValue();
    const result = current ? reasoningPolicyPage(current.policy, {
      search: e.search.value, protocol: filter.protocol, providerConfigId: filter.providerConfigId, page,
    }) : null;
    e.prev.disabled = Boolean(saving || loading || !result || result.page === 0);
    e.next.disabled = Boolean(saving || loading || !result || result.page >= result.pages - 1);
    // 忙状态恢复后仍保持标准必选、未接入 Fast 通道的运行方式不可勾选。
    for (const item of e.serviceTiers.querySelectorAll("input[data-service-tier]")) {
      item.disabled = Boolean(saving || loading || item.dataset.serviceTier === "standard" || !supportsFast());
    }
    for (const select of [e.protocol, e.protocolFilter, e.defaultEffort, e.providerScope]) {
      if (select) refreshSelect(select);
    }
  }

  function defaults() {
    const selected = e.defaultEffort.value;
    const efforts = selectedEfforts();
    options(e.defaultEffort, [["", text("不指定")], ...efforts.map((id) => [id, id])], efforts.includes(selected) ? selected : "");
  }

  function levels(efforts = [], selected = efforts) {
    const candidates = [...new Set([...efforts, ...(descriptor()?.efforts || [])])].slice(0, 40);
    e.efforts.replaceChildren(...candidates.map((id) => {
      const label = node("label", "", "model-reasoning-level");
      const checkbox = node("input"); checkbox.type = "checkbox"; checkbox.dataset.effort = id;
      checkbox.checked = selected.includes(id);
      checkbox.addEventListener("change", () => { editorDirty = true; defaults(); });
      label.append(checkbox, node("span", id)); return label;
    }));
    e.customField.hidden = !descriptor()?.customEfforts;
    defaults();
  }

  function speeds(selected = ["standard"]) {
    e.serviceTiers.replaceChildren(...["standard", "fast"].map((id) => {
      const label = node("label", "", "model-reasoning-level");
      const checkbox = node("input"); checkbox.type = "checkbox"; checkbox.dataset.serviceTier = id;
      checkbox.checked = id === "standard" || Boolean(supportsFast() && selected.includes(id));
      checkbox.addEventListener("change", () => { editorDirty = true; });
      label.append(checkbox, node("span", id === "standard" ? text("标准") : "Fast")); return label;
    }));
  }

  function render() {
    const editing = !e.editor.hidden;
    e.addButton.hidden = editing || mode === "json";
    if (e.importToggle) e.importToggle.hidden = editing || mode === "json";
    if (!inline) {
      e.jsonToggle.hidden = editing;
      e.reload.hidden = editing;
    }
    if (e.moreButton) e.moreButton.hidden = editing;
    if (editing && e.moreMenu && !e.moreMenu.hidden) {
      e.moreMenu.hidden = true;
      e.moreButton?.setAttribute("aria-expanded", "false");
    }

    const searchLabel = e.search.closest?.("label");
    const filterLabel = e.protocolFilter.closest?.("label");
    if (searchLabel) searchLabel.hidden = editing || mode === "json";
    if (filterLabel) filterLabel.hidden = inline || editing || mode === "json";
    e.tablePanel.hidden = mode !== "table" || editing;
    e.jsonPanel.hidden = mode !== "json";
    e.jsonToggle.textContent = text(mode === "json" ? "返回列表" : "JSON");
    e.jsonToggle.setAttribute("aria-pressed", mode === "json" ? "true" : "false");
    e.rows.replaceChildren();
    if (current) {
      syncScopeSelectors();
      if (!e.editor.hidden) { defaults(); speeds(selectedServiceTiers()); }
      const filter = parseFilterValue();
      const result = reasoningPolicyPage(current.policy, {
        search: e.search.value, protocol: filter.protocol, providerConfigId: filter.providerConfigId, page,
      });
      page = result.page;
      const custom = new Set(current.customModels.map(reasoningModelKey));
      for (const item of result.rows) {
        const row = node("tr");
        if (inline) {
          // 极简紧凑 3 列：模型（带品牌图标与必要徽标）| 能力摘要胶囊 | 图标操作
          const idCell = node("td", "", "model-reasoning-id");
          const idWrap = node("div", "", "model-reasoning-id-wrap");
          const brandIcon = providerIconElement(resolveModelBrandKey(item.model), {
            size: 16,
            fallbackText: item.displayName || item.model,
          });
          brandIcon.className = `${brandIcon.className || "provider-icon"} model-reasoning-brand-icon`;
          const idStrong = node("strong", item.model);
          idWrap.append(brandIcon, idStrong);
          if (item.displayName && item.displayName !== item.model) {
            idWrap.append(node("span", item.displayName, "model-reasoning-sub subtle"));
          }
          if (item.providerConfigId) {
            idWrap.append(node("span", providerDisplayName(item.providerConfigId), "model-reasoning-scope-pill is-provider"));
          }
          if (item.source === "models.dev") {
            idWrap.append(node("span", "models.dev", "model-reasoning-badge"));
          } else if (custom.has(reasoningModelKey(item))) {
            idWrap.append(node("span", text("自定义"), "model-reasoning-badge"));
          }
          idCell.append(idWrap);

          const summaryCell = node("td", "", "model-reasoning-summary");
          for (const chip of formatCapabilitySummary(item, text)) {
            summaryCell.append(node("span", chip, "model-reasoning-chip"));
          }

          const actions = node("td", "", "model-reasoning-actions");
          const edit = node("button", "", "icon-button model-reasoning-icon-btn");
          edit.type = "button";
          edit.title = text("编辑");
          edit.setAttribute("aria-label", text("编辑 {model}", { model: item.model }));
          edit.append(createActionSvg(documentRef, EDIT_ICON_PATH));
          edit.addEventListener("click", () => { void editRule(item); });
          const remove = node("button", "", "icon-button model-reasoning-icon-btn is-danger");
          remove.type = "button";
          remove.title = text("删除");
          remove.setAttribute("aria-label", text("删除 {model}", { model: item.model }));
          remove.append(createActionSvg(documentRef, DELETE_ICON_PATH));
          remove.addEventListener("click", () => { void deleteEntry(item); });
          actions.append(edit, remove);
          row.append(idCell, summaryCell, actions);
          const labels = ["模型", "能力摘要", "操作"];
          [...row.children].forEach((cell, index) => { cell.dataset.label = text(labels[index]); });
        } else {
          row.append(node("td", item.model, "model-reasoning-id"), node("td", text(PROTOCOL_LABELS[item.protocol] || item.protocol)),
            node("td", item.efforts.join(" / ") || text("关闭推理")), node("td", item.defaultEffort || text("不指定")),
            node("td", `${text("标准")}${item.serviceTiers?.includes("fast") ? " / Fast" : ""}`),
            node("td", text(custom.has(reasoningModelKey(item)) ? "自定义" : "内置")));
          const actions = node("td", "", "model-reasoning-actions");
          const edit = node("button", text("编辑"), "ghost-button"); edit.type = "button";
          edit.setAttribute("aria-label", text("编辑 {model}", { model: item.model }));
          edit.addEventListener("click", () => { void editRule(item); });
          const remove = node("button", text("删除"), "ghost-button"); remove.type = "button";
          remove.setAttribute("aria-label", text("删除 {model}", { model: item.model }));
          remove.addEventListener("click", () => { void deleteEntry(item); });
          actions.append(edit, remove); row.append(actions);
          const labels = ["完整模型名称", "运行方式", "推理档位", "默认推理档位", "速度档位", "来源", "操作"];
          [...row.children].forEach((cell, index) => { cell.dataset.label = text(labels[index]); });
          const capabilities = row.children[2];
          const disclosure = node("details", "", "model-reasoning-capabilities");
          disclosure.append(node("summary", text("支持档位")), node("span", capabilities.textContent));
          capabilities.replaceChildren(disclosure);
        }
        e.rows.append(row);
      }
      e.pagination.textContent = text("{count} 个型号 · 第 {page}/{pages} 页", { count: result.total, page: result.page + 1, pages: result.pages });
      if (!result.total) {
        const cell = node("td", text("没有匹配的型号")); cell.colSpan = inline ? 3 : 7;
        const row = node("tr"); row.append(cell); e.rows.append(row);
      }
    }
    busy();
  }

  function accept(snapshot) {
    if (!snapshot?.policy || !Array.isArray(snapshot.policy.models) || snapshot.policy.models.length > 4096
      || !Array.isArray(snapshot.protocols) || !Array.isArray(snapshot.customModels)) throw new Error("model_reasoning_response_invalid");
    current = structuredClone(snapshot);
    syncScopeSelectors();
    jsonOriginal = JSON.stringify(current.policy, null, 2); e.jsonText.value = jsonOriginal;
    editorDirty = false; e.editor.hidden = true; original = null;
    render();
  }

  async function discard() {
    if (!dirty()) return true;
    return Boolean(await confirmDialogController.confirmAction({ title: text("放弃未保存的修改？"),
      message: text("未保存的模型规则将被丢弃。"), confirmLabel: text("放弃修改"), returnFocus: e.dialog }));
  }

  async function load(force = false) {
    if (loading) return loading;
    if (current && !force) { render(); return true; }
    loading = (async () => {
      try { accept(await requestJson("/model-reasoning-policy")); status(); return true; }
      catch { status(text("无法加载模型能力，请重试。"), "risk"); return false; }
      finally { loading = null; busy(); }
    })();
    busy(); return loading;
  }

  async function open() {
    if (inline) {
      openState = true;
      return load();
    }
    if (openState) return loading || true;
    openState = true; e.dialog.classList.remove("hidden"); e.dialog.setAttribute("aria-hidden", "false");
    documentRef.body.classList.add("model-reasoning-open");
    const result = await load(); e.search.focus(); return result;
  }

  async function close() {
    if (saving || !(await discard())) return false;
    openState = false; editorDirty = false; e.editor.hidden = true;
    e.jsonText.value = jsonOriginal;
    if (!inline) {
      e.dialog.classList.add("hidden"); e.dialog.setAttribute("aria-hidden", "true");
      documentRef.body.classList.remove("model-reasoning-open"); e.trigger?.focus();
    }
    return true;
  }

  async function setMode(next) {
    if (saving || loading || !(await discard())) return false;
    mode = next === "json" ? "json" : "table";
    e.editor.hidden = true; editorDirty = false; e.jsonText.value = jsonOriginal;
    importPanel.close();
    render(); if (mode === "json") e.jsonText.focus(); return true;
  }

  async function editRule(entry = null) {
    if (saving || !current || !(await discard())) return false;
    mode = "table";
    importPanel.close();
    const filter = parseFilterValue();
    let defaultProtocol = entry?.protocol || filter.protocol || "codex";
    let defaultProviderConfigId = entry?.providerConfigId || "";
    if (!entry && filter.providerConfigId) {
      defaultProviderConfigId = filter.providerConfigId;
      const found = getProviders().find((item) => item.id === filter.providerConfigId);
      if (found) defaultProtocol = providerTypeToPolicyProtocol(found.type);
    }
    original = entry ? {
      protocol: entry.protocol,
      ...(entry.providerConfigId ? { providerConfigId: entry.providerConfigId } : {}),
      model: entry.model,
    } : null;
    e.editor.hidden = false;
    e.model.value = entry?.model || "";
    e.protocol.value = defaultProtocol;
    syncScopeSelectors();
    if (e.providerScope) {
      e.providerScope.value = defaultProviderConfigId;
      refreshSelect(e.providerScope);
    }
    if (e.displayName) e.displayName.value = entry?.displayName || "";
    if (e.contextWindow) e.contextWindow.value = entry?.contextWindow !== undefined ? String(entry.contextWindow) : "";
    if (e.maxTokens) e.maxTokens.value = entry?.maxTokens !== undefined ? String(entry.maxTokens) : "";
    if (e.inputImage) e.inputImage.checked = Boolean(entry?.input?.includes("image"));
    if (e.costInput) e.costInput.value = entry?.cost?.input !== undefined ? String(entry.cost.input) : "";
    if (e.costOutput) e.costOutput.value = entry?.cost?.output !== undefined ? String(entry.cost.output) : "";
    if (e.costCacheRead) e.costCacheRead.value = entry?.cost?.cacheRead !== undefined ? String(entry.cost.cacheRead) : "";
    if (e.costCacheWrite) e.costCacheWrite.value = entry?.cost?.cacheWrite !== undefined ? String(entry.cost.cacheWrite) : "";
    if (e.advancedSection) e.advancedSection.open = false;

    e.customEffort.value = ""; levels(entry?.efforts || []);
    speeds(entry?.serviceTiers);
    e.defaultEffort.value = entry?.defaultEffort || "";
    editorDirty = false; render(); e.model.focus(); return true;
  }

  function failure(error) {
    if (error?.status === 409) return text("配置已被更新或正在保存，请重新加载后重试。当前草稿已保留。");
    const messages = {
      model_name_invalid: "模型名称无效",
      model_duplicate: "同一生效范围下不能重复添加相同模型名称。",
      reasoning_levels_invalid: "请选择有效的推理档位",
      reasoning_default_invalid: "默认档位必须属于该型号的推理档位。",
      service_tiers_invalid: "请选择有效的速度档位。",
      context_window_invalid: "上下文窗口需为 1 到 10,000,000 的正整数。",
      max_tokens_invalid: "最大输出需为 1 到 1,000,000 的正整数。",
      max_tokens_exceeds_context: "最大输出不能超过上下文窗口。",
      cost_invalid: "单价需为非负数字。",
      model_limit_reached: "型号数量已达上限",
      json_invalid: "JSON 格式无效",
    };
    return text(messages[error?.message] || "保存失败，请检查模型规则后重试。当前草稿已保留。");
  }

  async function save(policy) {
    if (saving || loading || !current) return false;
    saving = true; busy(); status(text("正在保存…"));
    try {
      const response = await requestJson("/model-reasoning-policy", { method: "PUT",
        body: JSON.stringify({ revision: current.revision, policy }) });
      accept(response); status(text("已保存，后续任务使用新设置。"), "ok");
      await Promise.resolve(refreshDashboard?.()).catch(() => {}); return true;
    } catch (error) { status(failure(error), "risk"); return false; }
    finally { saving = false; busy(); }
  }

  async function saveEntry() {
    if (saving || !current) return false;
    try {
      const contextWindow = e.contextWindow ? parseOptionalInt(e.contextWindow.value) : undefined;
      if (Number.isNaN(contextWindow)) throw new Error("context_window_invalid");
      const maxTokens = e.maxTokens ? parseOptionalInt(e.maxTokens.value) : undefined;
      if (Number.isNaN(maxTokens)) throw new Error("max_tokens_invalid");

      const cost = {};
      for (const [key, field] of [["input", e.costInput], ["output", e.costOutput], ["cacheRead", e.costCacheRead], ["cacheWrite", e.costCacheWrite]]) {
        if (!field) continue;
        const parsed = parseOptionalPrice(field.value);
        if (Number.isNaN(parsed)) throw new Error("cost_invalid");
        if (parsed !== undefined) cost[key] = parsed;
      }

      const displayName = e.displayName ? e.displayName.value.trim() : "";
      const providerConfigId = e.providerScope ? e.providerScope.value.trim() : "";
      const entry = {
        protocol: e.protocol.value,
        ...(providerConfigId ? { providerConfigId } : {}),
        model: e.model.value.trim(),
        efforts: selectedEfforts(),
        serviceTiers: selectedServiceTiers(),
        ...(e.defaultEffort.value ? { defaultEffort: e.defaultEffort.value } : {}),
        ...(displayName ? { displayName } : {}),
        ...(contextWindow !== undefined ? { contextWindow } : {}),
        ...(maxTokens !== undefined ? { maxTokens } : {}),
        ...(e.inputImage?.checked ? { input: ["text", "image"] } : {}),
        ...(Object.keys(cost).length ? { cost } : {}),
        ...(inline ? { source: "manual" } : {}),
      };
      return await save(upsertReasoningModel(current.policy, entry, original));
    } catch (error) { status(failure(error), "risk"); return false; }
  }

  async function deleteEntry(entry) {
    if (saving || !current || !(await discard())) return false;
    if (!(await confirmDialogController.confirmAction({ title: text("删除型号规则？"),
      message: text("删除后，该型号恢复使用上层通用规则或默认能力。"), confirmLabel: text("删除"), tone: "danger" }))) return false;
    return save({ ...current.policy, models: current.policy.models.filter((item) => reasoningModelKey(item) !== reasoningModelKey(entry)) });
  }

  async function saveJson() {
    if (saving || !current) return false;
    try { return await save(JSON.parse(e.jsonText.value)); }
    catch { status(failure(new Error("json_invalid")), "risk"); return false; }
  }

  const importPanel = createModelsDevImportPanel({
    container: e.importPanel,
    requestJson,
    getProviders,
    getTargetScope: () => {
      const filter = parseFilterValue();
      if (filter.providerConfigId) {
        const found = getProviders().find((item) => item.id === filter.providerConfigId);
        return { providerConfigId: filter.providerConfigId, protocol: found ? providerTypeToPolicyProtocol(found.type) : "codex" };
      }
      return { providerConfigId: "", protocol: filter.protocol || "codex" };
    },
    onApplyEntries: async (entries) => {
      if (!current) return false;
      try {
        const nextPolicy = mergeModelsDevCapabilityEntries(current.policy, entries);
        return await save(nextPolicy);
      } catch (error) {
        status(failure(error), "risk");
        return false;
      }
    },
    refreshSelect,
    documentRef,
    translate: text,
  });

  if (!inline) {
    e.trigger?.addEventListener("click", () => { void open(); });
    e.closeButton?.addEventListener("click", () => { void close(); });
    e.dialog?.addEventListener("click", (event) => { if (event.target === e.dialog) void close(); });
  }
  e.importToggle?.addEventListener("click", () => {
    if (!current || saving) return;
    if (e.importPanel.hidden) importPanel.open();
    else importPanel.close();
  });
  e.search.addEventListener("input", () => { page = 0; render(); });
  e.protocolFilter.addEventListener("change", () => { page = 0; render(); if (e.importPanel && !e.importPanel.hidden) importPanel.syncTarget(); });
  e.prev.addEventListener("click", () => { page--; render(); });
  e.next.addEventListener("click", () => { page++; render(); });
  const moreMenuController = bindMenuPopover({
    trigger: e.moreButton,
    menu: e.moreMenu,
    documentRef,
  });
  e.reload.addEventListener("click", async () => {
    moreMenuController.close();
    if (!saving && await discard()) await load(true);
  });
  e.addButton.addEventListener("click", () => { void editRule(); });
  e.jsonToggle.addEventListener("click", () => {
    moreMenuController.close();
    void setMode(mode === "json" ? "table" : "json");
  });
  e.model.addEventListener("input", () => { editorDirty = true; });
  e.protocol.addEventListener("change", () => {
    editorDirty = true;
    syncScopeSelectors();
    levels();
    speeds();
    busy();
  });
  e.providerScope?.addEventListener("change", () => { editorDirty = true; });
  e.defaultEffort.addEventListener("change", () => { editorDirty = true; });
  for (const field of [e.displayName, e.contextWindow, e.maxTokens, e.costInput, e.costOutput, e.costCacheRead, e.costCacheWrite]) {
    field?.addEventListener("input", () => { editorDirty = true; });
  }
  e.inputImage?.addEventListener("change", () => { editorDirty = true; });
  e.editor.addEventListener("submit", (event) => { event.preventDefault(); void saveEntry(); });
  e.cancelEdit.addEventListener("click", async () => { if (await discard()) { editorDirty = false; e.editor.hidden = true; render(); e.addButton.focus(); } });
  e.saveJson.addEventListener("click", () => { void saveJson(); });
  e.addEffort.addEventListener("click", () => {
    const id = e.customEffort.value.trim();
    if (!descriptor()?.customEfforts || !id || id.length > 64 || /[\x00-\x1f\x7f]/.test(id)) {
      status(text("请选择有效的推理档位"), "risk"); return;
    }
    const efforts = [...new Set([...selectedEfforts(), id])];
    if (efforts.length > 32) { status(text("请选择有效的推理档位"), "risk"); return; }
    levels(efforts); editorDirty = true; e.customEffort.value = "";
  });

  if (!inline) {
    documentRef.addEventListener("keydown", (event) => {
      if (!openState) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); void close(); }
      if (event.key === "Tab") {
        const focusable = [...e.dialog.querySelectorAll("button,input,select,textarea")]
          .filter((item) => !item.disabled && !item.hidden && item.offsetParent !== null);
        const first = focusable[0], last = focusable.at(-1);
        if (event.shiftKey && documentRef.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && documentRef.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    });
  }
  e.jsonText.maxLength = 1024 * 1024;
  e.jsonPanel.hidden = true; e.editor.hidden = true;
  if (e.importPanel) e.importPanel.hidden = true;
  const unsubscribeLocale = subscribeLocale(() => { if (current) render(); });
  return {
    open, close, load, setMode, editRule, saveEntry, deleteEntry, saveJson, render,
    syncProviders: () => { if (current) { syncScopeSelectors(); render(); } },
    dispose: () => unsubscribeLocale(),
    snapshot: () => current ? structuredClone(current) : null,
  };
}
