import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { createOfficialCodexAccountPanel } from "./console-official-codex-account.js?v=codex-account-20261129";
import { createAntigravityAccountPanel } from "./console-antigravity-account.js?v=antigravity-account-20261130";
import { createProviderModelEditor } from "./console-provider-model-editor.js?v=model-list-20261007-default-model-20261007-schedule-recovery-20261020-pi-levels-20261028";
import { providerIconElement, resolveModelBrandKey } from "./console-provider-icon.js";
import { createProviderConfigTabs } from "./console-provider-config-tabs.js?v=provider-hierarchy-20261021-provider-inline-20261105-antigravity-20261121";

import { buildPiAgentFields, buildPiConnectionFields, readPiProviderFields } from "./console-pi-provider-fields.js?v=pi-levels-20261028";
import { createPiModelEditor } from "./console-pi-model-editor.js?v=pi-levels-20261028-provider-select-20261105";

import { pickCodexImport } from "./console-codex-import.js";
import { createCodexRuntimeBanner } from "./console-codex-runtime.js?v=deveco-code-20261127";

const PROVIDER_MODEL_RENDER_LIMIT = 256;

export function nextExpandedProviderId(currentId, requestedId, providerIds = []) {
  const validIds = new Set(Array.isArray(providerIds) ? providerIds : []);
  const current = validIds.has(currentId) ? currentId : "";
  if (!requestedId || !validIds.has(requestedId)) return current;
  return current === requestedId ? "" : requestedId;
}

export function createApiProviderController({
  state,
  elements,
  requestJson,
  refreshDashboard,
  confirmDialogController,
  formatNumber,
  formatTokenCount,
  formatDateTime,
  el,
  clearNode,
  providerUsagePanelController,
  enhanceSelects = () => {},
  disposeSelects = () => {},
  refreshSelect = () => {},
  notify = () => {},
  onSelectProvider = () => {},
}) {
  const providerActionsInFlight = new Set();
  let selectedProviderId = "";
  let selectedProviderTab = "connection";
  let providerTabs = null;
  const modelEditors = new Map();
  const savedDrafts = new Map();
  const drafts = new Map();
  // 切换服务保留各自的内存草稿；退出登录时全部清理，避免凭据残留。
  function resetProviderEditor({ force = false, restoreFocus = true } = {}) {
    if (providerActionsInFlight.size && !force) return false;
    if (!restoreFocus) {
      drafts.clear(); savedDrafts.clear(); selectedProviderId = "";
      providerTabs?.dispose(); providerTabs = null; modelEditors.clear();
      providerUsagePanelController?.hide();
      disposeSelects(elements.providerConfigGrid?.querySelectorAll("select"));
      clearNode(elements.providerConfigGrid);
      return true;
    }
    drafts.delete(selectedProviderId); savedDrafts.delete(selectedProviderId);
    renderProviderCards(state.providers, { preserveDraft: false });
    return true;
  }

  function splitApiModelList(value) {
    return String(value || "")
      .split(/\r?\n|,/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function setApiConfigMessage(node, message, tone = "") {
    node.textContent = message || "";
    node.className = `api-config-message${tone ? ` ${tone}` : ""}`;
  }

  function setApiKeyStatus(node, hasApiKey) {
    node.textContent = t(hasApiKey ? "密钥已保存" : "密钥未保存");
    node.className = `tag ${hasApiKey ? "ok" : "attention"}`;
  }

  function providerRequiresApiKey(provider) {
    return provider?.type !== "deepseek-harness"
      && provider?.type !== "codex"
      && provider?.type !== "antigravity"
      && provider?.type !== "deveco-code"
      && provider?.requiresApiKey !== false;
  }

  // DSH 启动链接可直接粘贴；只拆解唯一 token，其他地址校验继续交给服务端。
  function splitHarnessLaunchUrl(root) {
    const base = root.querySelector('[name="baseUrl"]');
    const token = root.querySelector('[name="authToken"]');
    if (!base || !token) return;
    try {
      const url = new URL(base.value.trim());
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password
        || url.searchParams.getAll("token").length !== 1) return;
      const value = url.searchParams.get("token");
      if (!value) return;
      if (!token.value.trim()) token.value = value;
      url.searchParams.delete("token");
      base.value = url.toString().replace(/\/+$/, "");
    } catch { /* 未完成输入时保留原文，由表单提交校验。 */ }
  }

  function providerTypeLabel(type) {
    switch (type) {
      case "codex": return t("Codex 官方");
      case "openai-compatible": return t("OpenAI 兼容 API");
      case "claude-code": return "Claude Code";
      case "pi-agent": return "PI Agent";
      case "deepseek-harness": return "DeepSeek Harness";
      case "antigravity": return "Antigravity CLI";
      case "deveco-code": return "DevEco Code";
      default: return type || "Provider";
    }
  }

  function providerModelCatalog(provider) {
    const catalogs = Array.isArray(state.summary?.models?.providers)
      ? state.summary.models.providers
      : [];
    const exact = catalogs.find(
      (catalog) => String(catalog?.providerConfigId || "").trim() === provider.id,
    );
    if (exact) return exact;

    // 兼容旧摘要：仅在 Provider 名称或类型只命中一个目录时回退，避免同类型多配置串用量。
    const providerName = String(provider.providerName || "").trim();
    const fallback = catalogs.filter((catalog) => (
      (providerName && catalog?.provider === providerName)
      || catalog?.providerType === provider.type
    ));
    return fallback.length === 1 ? fallback[0] : null;
  }

  function createProviderModelUsage(provider) {
    const section = el("section", "provider-model-usage");
    section.dataset.role = "providerModelUsage";
    const catalog = providerModelCatalog(provider);
    const heading = el("div", "provider-model-usage-head");
    heading.append(
      el("strong", "", t("模型使用")),
      el(
        "span",
        "tag",
        tf("{used}/{total} 使用中", {
          used: formatNumber(catalog?.usedCount || 0),
          total: formatNumber(catalog?.configuredCount || provider.models?.length || 0),
        }),
      ),
    );
    section.append(heading);

    const models = Array.isArray(catalog?.models)
      ? catalog.models.slice(0, PROVIDER_MODEL_RENDER_LIMIT)
      : [];
    if (models.length === 0) {
      section.append(el("p", "provider-model-usage-empty subtle", t("暂无模型使用记录")));
      return section;
    }

    const rows = el("div", "model-row-list provider-model-usage-list");
    for (const model of models) {
      const row = el("div", "model-row");
      const main = el("div", "model-main");
      const modelId = model.id || model.label || "";
      const icon = providerIconElement(resolveModelBrandKey(modelId), { size: 14, fallbackText: model.label || modelId });
      icon.className = `${icon.className || "provider-icon"} provider-model-chip-icon`;
      main.append(
        icon,
        el("div", "rank-name", model.label || model.id || t("未命名模型")),
        el("span", "", tf("{source} · {count} 项任务", {
          source: model.source || t("未记录来源"),
          count: formatNumber(model.sessionCount),
        })),
      );
      const stats = el("div", "model-stats");
      stats.append(
        el("span", "", "Token"),
        el("strong", "", formatTokenCount(model.tokenTotal)),
      );
      row.append(main, stats);
      rows.append(row);
    }
    section.append(rows);
    return section;
  }

  function refreshSelectedProviderModelUsage() {
    const provider = state.providers.find((item) => item.id === selectedProviderId);
    if (!provider) return;
    const current = getProviderCard(provider.id)?.querySelector(
      '[data-role="providerModelUsage"]',
    );
    current?.replaceWith(createProviderModelUsage(provider));
  }

  function syncProviderButtons() {
    if (elements.addProviderButton) {
      elements.addProviderButton.disabled = state.providersLoading
        || providerActionsInFlight.size > 0;
    }
    for (const item of elements.providerStrip?.querySelectorAll("[data-provider-id]") || []) {
      const busy = state.providersLoading || providerActionsInFlight.has(item.dataset.providerId);
      item.setAttribute("aria-busy", busy ? "true" : "false");
      const select = item.querySelector('[data-role="providerSelect"]');
      if (select) select.disabled = state.providersLoading || providerActionsInFlight.size > 0;
    }
    const detailBusy = state.providersLoading || providerActionsInFlight.size > 0;
    for (const input of elements.providerConfigGrid?.querySelectorAll("input, select, textarea") || []) {
      input.disabled = detailBusy;
      if (input.tagName === "SELECT") refreshSelect(input);
    }
    elements.providerConfigGrid?.setAttribute("aria-busy", detailBusy ? "true" : "false");
    for (const btn of elements.providerConfigGrid?.querySelectorAll("button") || []) {
      btn.disabled = detailBusy || (btn.dataset.role === "modelAdd"
        && (modelEditors.get(selectedProviderId)?.getModels().length || 0) >= 256)
        || (btn.dataset.role === "refreshModels"
          && state.providers.find((provider) => provider.id === selectedProviderId)?.type !== "codex"
          && !getProviderCard(selectedProviderId)?.querySelector('[name="baseUrl"]')?.value.trim());
    }
  }

  function updateProviderUpdatedLabel() {
    const timestamps = state.providers
      .map((p) => p.updatedAt)
      .filter(Boolean)
      .sort();
    const latest = timestamps.at(-1);
    elements.apiConfigUpdated.textContent = latest
      ? tf("更新 {time}", { time: formatDateTime(latest) })
      : t("未保存");
  }

  function getProviderCard(id) {
    return elements.providerConfigGrid?.querySelector(`[data-provider-id="${id}"]`);
  }

  function focusProviderCard(id, initialTab) {
    if (providerActionsInFlight.size || !state.providers.some((provider) => provider.id === id)) return;
    const nextTab = initialTab || (selectedProviderId === id ? selectedProviderTab : "connection");
    if (selectedProviderId !== id || selectedProviderTab !== nextTab) {
      if (selectedProviderId && getProviderCard(selectedProviderId)) drafts.set(selectedProviderId, getProviderDraft(selectedProviderId));
      selectedProviderId = id;
      selectedProviderTab = nextTab;
      renderProviderCards(state.providers);
    }
    elements.providerConfigGrid?.querySelector('[name="displayName"]')?.focus({ preventScroll: true });
  }

  function getProviderCardMessage(id) {
    const card = getProviderCard(id);
    return card?.querySelector('[data-role="configMessage"]');
  }

  function setProviderMessage(id, message, tone = "") {
    const node = getProviderCardMessage(id);
    if (node) {
      setApiConfigMessage(node, message, tone);
    } else if (message) notify(message, tone);
  }

  function buildCommonFields(provider) {
    const grid = el("div", "api-form-grid");

    const displayNameLabel = el("label", "");
    displayNameLabel.append(
      el("span", "", t("显示名称")),
      (() => {
        const input = document.createElement("input");
        input.name = "displayName";
        input.autocomplete = "off";
        input.value = provider.displayName || "";
        return input;
      })(),
    );
    grid.append(displayNameLabel);
    // ACP CLI 型 Provider 只需显示名称，无连接与模型表单字段。
    if (provider.type === "antigravity" || provider.type === "deveco-code") return grid;

    if (provider.type === "openai-compatible") {
      const providerNameLabel = el("label", "");
      providerNameLabel.append(
        el("span", "", t("Provider 名称")),
        (() => {
          const input = document.createElement("input");
          input.name = "providerName";
          input.autocomplete = "off";
          input.value = provider.providerName || "";
          return input;
        })(),
      );
      providerNameLabel.append(el("small", "subtle", t("用于模型配置的唯一标识；显示名称用于列表识别。")));
      grid.append(providerNameLabel);
    }

    const baseUrlLabel = el("label", "api-form-wide");
    const baseUrlRequired = provider.type === "openai-compatible";
    baseUrlLabel.append(
      el("span", "", "Base URL"),
      (() => {
        const input = document.createElement("input");
        input.name = "baseUrl";
        input.type = "url";
        input.placeholder = baseUrlRequired
          ? "https://api.example.com/v1"
          : t("留空使用默认 API");
        input.autocomplete = "off";
        if (baseUrlRequired) input.required = true;
        input.value = provider.baseUrl || "";
        return input;
      })(),
    );
    if (provider.type === "pi-agent") {
      baseUrlLabel.append(el("small", "subtle", t("填写模型 API 地址，留空使用提供方默认地址。")));
    }
    if (provider.type !== "codex") grid.append(baseUrlLabel);

    if (provider.type === "deepseek-harness") {
      const label = el("label", "api-form-wide");
      const input = document.createElement("input");
      input.name = "authToken";
      input.type = "password";
      input.autocomplete = "new-password";
      input.placeholder = t(provider.hasAuthToken ? "Token 已保存，留空保持不变" : "填写 DSH 启动链接中的 token");
      label.append(el("span", "", "Token"), input);
      grid.append(label);
      grid.querySelector('[name="baseUrl"]').addEventListener("change", () => splitHarnessLaunchUrl(grid));
    }

    if (providerRequiresApiKey(provider)) {
      const apiKeyLabel = el("label", "api-form-wide");
      apiKeyLabel.append(
        el("span", "", "API Key"),
        (() => {
          const input = document.createElement("input");
          input.name = "apiKey";
          input.type = "password";
          input.placeholder = t("输入新密钥后保存");
          input.autocomplete = "new-password";
          return input;
        })(),
      );
      grid.append(apiKeyLabel);
    }

    return grid;
  }

  function buildClaudeCodeFields(provider) {
    const frag = document.createDocumentFragment();
    const grid = el("div", "api-form-grid");
    const cmdLabel = el("label", "");
    cmdLabel.append(el("span", "", t("命令")), (() => {
      const input = document.createElement("input");
      input.name = "command";
      input.placeholder = "claude";
      input.autocomplete = "off";
      input.required = true;
      input.value = provider.command || "claude";
      return input;
    })());
    grid.append(cmdLabel);

    const homeLabel = el("label", "");
    homeLabel.append(el("span", "", "Home Path"), (() => {
      const input = document.createElement("input");
      input.name = "homePath";
      input.placeholder = "~/.claude";
      input.autocomplete = "off";
      input.value = provider.homePath || "";
      return input;
    })());
    grid.append(homeLabel);

    const permLabel = el("label", "");
    const permSelect = document.createElement("select");
    permSelect.name = "permissionMode";
    for (const [value, label] of [
      ["default", t("默认")],
      ["acceptEdits", t("接受编辑")],
      ["bypassPermissions", t("跳过确认")],
      ["plan", t("计划")],
      ["dontAsk", t("不询问")],
      ["auto", t("自动")],
    ]) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      permSelect.append(opt);
    }
    permSelect.value = provider.permissionMode || "default";
    permLabel.append(el("span", "", t("权限模式")), permSelect);
    grid.append(permLabel);
    frag.append(grid);

    frag.append(el("p", "api-hint", t("工具授权由权限模式与允许规则决定。需要确认时，请在会话中处理授权请求。修改后请新建会话或切换 Provider，再重新发起任务。")));
    return frag;
  }

  function buildDeepSeekHarnessFields(provider) {
    const frag = document.createDocumentFragment();
    const grid = el("div", "api-form-grid");
    const cmdLabel = el("label", "");
    cmdLabel.append(el("span", "", t("命令")), (() => {
      const input = document.createElement("input");
      input.name = "command";
      input.placeholder = "dsh";
      input.autocomplete = "off";
      input.value = provider.command || "dsh";
      return input;
    })());
    grid.append(cmdLabel);

    const homeLabel = el("label", "");
    homeLabel.append(el("span", "", "Home Path"), (() => {
      const input = document.createElement("input");
      input.name = "homePath";
      input.placeholder = t("留空使用默认目录");
      input.autocomplete = "off";
      input.value = provider.homePath || "";
      return input;
    })());
    grid.append(homeLabel);

    const pluginsLabel = el("label", "api-form-wide");
    pluginsLabel.append(el("span", "", t("插件列表")), (() => {
      const textarea = document.createElement("textarea");
      textarea.name = "plugins";
      textarea.rows = 3;
      textarea.placeholder = t("每行一个插件名称");
      textarea.value = Array.isArray(provider.plugins) ? provider.plugins.join("\n") : "";
      return textarea;
    })());
    grid.append(pluginsLabel);
    frag.append(grid);
    return frag;
  }

  function createProviderCard(provider) {
    // ACP CLI 型 Provider 模型由 CLI 决定，隐藏模型编辑与模型用量。
    const usesCliDefaults = provider.type === "antigravity" || provider.type === "deveco-code";
    const restored = drafts.get(provider.id);
    if (restored) provider = { ...provider, ...restored };
    const card = el("article", "api-config-card");
    card.dataset.providerId = provider.id;
    card.dataset.providerType = provider.type;
    card.setAttribute("data-animate", "card");

    const head = el("div", "api-config-card-head");
    const headInfo = el("div", "");
    headInfo.append(
      el("h3", "", provider.displayName || "Provider"),
      el("span", "provider-type-subtitle", providerTypeLabel(provider.type)),
    );
    const headActions = el("div", "api-config-card-head-actions");
    const deleteBtn = el("button", "ghost-button danger-text provider-delete-btn");
    deleteBtn.type = "button";
    deleteBtn.textContent = t("删除");
    deleteBtn.addEventListener("click", () => deleteProvider(provider.id));
    if (providerRequiresApiKey(provider)) {
      const keyStatus = el("span", "tag");
      keyStatus.dataset.role = "apiKeyStatus";
      setApiKeyStatus(keyStatus, provider.hasApiKey === true);
      headActions.append(keyStatus);
    }
    if (provider.type === "deepseek-harness") {
      headActions.append(el("span", `tag ${provider.hasAuthToken ? "ok" : "attention"}`,
        t(provider.hasAuthToken ? "Token 已保存" : "Token 未保存")));
    }

    const switchLabel = el("label", "provider-toggle");
    const switchInput = document.createElement("input");
    switchInput.type = "checkbox";
    switchInput.checked = state.providers.find((entry) => entry.id === provider.id)?.enabled === true;
    switchInput.dataset.role = "providerSwitch";
    switchInput.setAttribute("role", "switch");
    switchInput.setAttribute(
      "aria-label",
      tf("{name} 启用状态", { name: provider.displayName || "Provider" }),
    );
    switchInput.addEventListener("change", () => {
      void toggleProvider(provider.id, switchInput.checked);
    });
    switchLabel.append(el("span", "provider-strip-status", t(switchInput.checked ? "已启用" : "已停用")),
      switchInput, el("span", "provider-toggle-track"));
    headActions.append(switchLabel);

    head.append(headInfo, headActions);

    const form = document.createElement("form");
    form.className = "api-config-form";
    form.noValidate = true;
    providerTabs = createProviderConfigTabs({
      el, t, id: provider.id, initialTab: selectedProviderTab, showModels: !usesCliDefaults, stacked: true,
      onChange: (value) => { selectedProviderTab = value; },
    });
    const tabs = providerTabs;
    form.append(tabs.element);
    const usage = el("details", "provider-usage-details form-options");
    usage.append(el("summary", "", t("额度与使用")));
    let usageLoaded = false;
    // 额度藏在高级设置的折叠项中，真正展开后再请求，避免列表切换产生无效网络开销。
    usage.addEventListener("toggle", () => {
      if (!usage.open || usageLoaded) return;
      usageLoaded = true;
      const panel = providerUsagePanelController?.create(provider);
      if (panel) usage.append(panel);
    });
    if (!usesCliDefaults) usage.append(createProviderModelUsage(provider));
    const connection = el("section", "provider-connection-fields");
    connection.append(el("h3", "form-group-title", t("Provider 配置")), buildCommonFields(provider));
    if (provider.type === "pi-agent") connection.append(buildPiConnectionFields({ provider, el, t }));
    if (["codex", "openai-compatible", "claude-code", "pi-agent", "antigravity", "deveco-code"].includes(provider.type)) {
      tabs.panels.connection.append(createCodexRuntimeBanner({
        providerType: provider.type,
        requestJson,
        el,
        t,
        onInstalled: (runtime) => setProviderMessage(
          provider.id,
          `${runtime.label}${runtime.version ? ` v${runtime.version}` : ""} ${t("已就绪，可直接测试或发起会话。")}`,
          "ok",
        ),
      }));
    }
    tabs.panels.connection.append(connection);
    if (provider.type === "codex") tabs.panels.connection.append(createOfficialCodexAccountPanel({ provider, requestJson, el, t }));
    if (provider.type === "antigravity") tabs.panels.connection.append(createAntigravityAccountPanel({ provider, requestJson, el, t }));

    const modelActions = el("div", "provider-local-actions");
    let modelEditor = null;
    if (!usesCliDefaults) {
      const editor = (provider.type === "pi-agent" ? createPiModelEditor : createProviderModelEditor)({
        provider, models: provider.models, defaultModel: provider.defaultModel,
        enhanceSelects, disposeSelects, refreshSelect,
        onTestModel: modelId => testProvider(provider.id, modelId),
        lookupModelMetadata: query => requestJson("/providers/pi-agent/model-metadata", { method: "POST", body: JSON.stringify(query) }),
        getConnection: () => {
          const current = getProviderCard(provider.id);
          if (!current) return undefined;
          return { modelProvider: current.querySelector('[name="modelProvider"]')?.value || "",
            baseUrl: current.querySelector('[name="baseUrl"]')?.value || "" };
        },
        el, t, onNotice: (message) => setProviderMessage(provider.id, message, "risk"),
      });
      modelEditor = editor;
      modelEditors.set(provider.id, editor);
      tabs.panels.models.append(editor.element);
    }
    if (["claude-code", "pi-agent", "deepseek-harness"].includes(provider.type)) {
      const advanced = el("section", "provider-advanced provider-config-section");
      advanced.append(el("h3", "form-group-title", t("高级设置")));
      advanced.append(provider.type === "claude-code" ? buildClaudeCodeFields(provider)
        : provider.type === "pi-agent" ? buildPiAgentFields({ provider, el, t }) : buildDeepSeekHarnessFields(provider));
      tabs.panels.advanced.append(advanced);
    }

    if (!usesCliDefaults) tabs.panels.advanced.append(usage);
    // 只恢复用户在本次页面输入的草稿，保存的 API Key/Token 始终不会由服务回显。
    if (restored) {
      for (const [name, value] of Object.entries(restored)) {
        if (name === "models" || name === "type") continue;
        const input = form.querySelector('[name="' + name + '"]');
        if (!input) continue;
        if (typeof value === "boolean") input.checked = value;
        else if (typeof value === "string") input.value = value;
      }
    }

    const configMessage = el("div", "api-config-message");
    configMessage.dataset.role = "configMessage";
    configMessage.setAttribute("role", "status");
    const footer = el("footer", "provider-config-footer");
    footer.append(configMessage);

    const actions = el("div", "api-config-actions");
    const testBtn = el("button", "ghost-button");
    testBtn.dataset.role = "testConfig";
    testBtn.type = "button";
    testBtn.textContent = t("测试连接");
    testBtn.addEventListener("click", () => testProvider(provider.id));

    const refreshBtn = el("button", "ghost-button provider-model-refresh-btn");
    refreshBtn.dataset.role = "refreshModels";
    refreshBtn.type = "button";
    refreshBtn.textContent = t("刷新模型");
    refreshBtn.addEventListener("click", () => refreshProviderModels(provider.id));
    const baseUrlInput = form.querySelector('[name="baseUrl"]');
    refreshBtn.disabled = provider.type !== "codex" && !provider.baseUrl;
    if (baseUrlInput) {
      baseUrlInput.addEventListener("input", () => {
        refreshBtn.disabled = !baseUrlInput.value.trim();
      });
    }

    const saveBtn = el("button", "primary-button");
    saveBtn.type = "submit";
    saveBtn.textContent = t("保存配置");
    const cancelBtn = el("button", "ghost-button", t("取消"));
    cancelBtn.type = "button";
    cancelBtn.dataset.role = "resetConfig";
    cancelBtn.addEventListener("click", () => resetProviderEditor());
    const connectionActions = el("div", "provider-local-actions");
    connectionActions.append(testBtn);
    if (providerRequiresApiKey(provider) && provider.hasApiKey === true) {
      const clearRow = el("label", "api-check-row provider-inline-check");
      const clearInput = document.createElement("input");
      clearInput.name = "clearApiKey";
      clearInput.type = "checkbox";
      clearRow.append(clearInput, el("span", "", t("清除已保存密钥")));
      connectionActions.append(clearRow);
    }
    if (provider.type === "deepseek-harness") {
      const clearRow = el("label", "api-check-row provider-inline-check");
      const input = document.createElement("input");
      input.name = "clearAuthToken"; input.type = "checkbox";
      clearRow.append(input, el("span", "", t("清除已保存 Token")));
      connectionActions.append(clearRow);
    }
    connection.append(connectionActions);

    if (!usesCliDefaults) {
      if (modelEditor?.toolbar) {
        modelEditor.toolbar.append(refreshBtn);
      } else {
        modelActions.append(refreshBtn);
        tabs.panels.models.append(modelActions);
      }
    }

    // 去除冗余“维护”框架，删除按钮直接放在底部操作栏左侧，右侧为取消与保存。
    actions.append(deleteBtn, cancelBtn, saveBtn);
    footer.append(actions);
    form.append(footer);

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      saveProvider(provider.id);
    });

    card.append(head, form);
    return card;
  }

  function createProviderStripItem(provider) {
    const item = el("article", "provider-strip-item");
    item.dataset.providerId = provider.id;
    item.setAttribute("role", "listitem");
    item.classList.toggle("is-selected", provider.id === selectedProviderId);
    item.dataset.searchText = [provider.displayName, provider.providerName, provider.type,
      providerTypeLabel(provider.type), provider.defaultModel].filter(Boolean).join(" ").toLocaleLowerCase();

    const selectButton = el("button", "provider-strip-main");
    selectButton.type = "button";
    selectButton.dataset.role = "providerSelect";
    selectButton.setAttribute("aria-pressed", provider.id === selectedProviderId ? "true" : "false");
    selectButton.setAttribute("aria-controls", "providerConfigGrid");
    const name = el("strong", "provider-strip-name", provider.displayName || "Provider");
    name.title = provider.displayName || "Provider";
    const model = el("span", "provider-strip-model");
    const modelLabel = provider.defaultModel
      || t(provider.type === "antigravity" || provider.type === "deveco-code" ? "由 Provider 决定" : "尚未设置默认模型");
    model.append(el("span", "provider-strip-field-label", t("默认模型")),
      el("span", "provider-strip-model-value", modelLabel));
    model.title = modelLabel;
    selectButton.append(
      name,
      el("span", "provider-strip-type", providerTypeLabel(provider.type)),
      model,
    );
    if (provider.type !== "antigravity" && provider.type !== "deveco-code") {
      selectButton.append(el("span", "provider-strip-count", tf("{count} 个模型", { count: provider.models?.length || 0 })));
    }
    selectButton.addEventListener("click", () => selectProvider(provider.id));

    item.append(selectButton);
    return item;
  }

  function selectProvider(id) {
    onSelectProvider(id);
    focusProviderCard(id);
  }

  function filterProviderRows() {
    const query = (elements.providerSearchInput?.value || "").trim().toLocaleLowerCase();
    let visible = 0;
    for (const row of elements.providerStrip.querySelectorAll("[data-provider-id]")) {
      row.hidden = !row.dataset.searchText.includes(query);
      if (!row.hidden) visible += 1;
    }
    if (elements.providerSearchEmpty) elements.providerSearchEmpty.hidden = visible > 0 || !state.providers.length;
    if (elements.providerCount) elements.providerCount.textContent = query
      ? `${visible} / ${state.providers.length}` : String(state.providers.length);
  }
  elements.providerSearchInput?.addEventListener("input", filterProviderRows);

  function renderProviderCards(providers, { preserveDraft = true } = {}) {
    const providerIds = new Set(providers.map((provider) => provider.id));
    const scrollTop = elements.providerStrip.scrollTop;
    const focused = document.activeElement;
    const focusedId = focused?.closest?.(".provider-strip-item")?.dataset.providerId;
    const focusedRole = focused?.dataset?.role;
    if (preserveDraft && providerIds.has(selectedProviderId) && getProviderCard(selectedProviderId)) {
      drafts.set(selectedProviderId, getProviderDraft(selectedProviderId));
    }
    selectedProviderId = nextExpandedProviderId(
      selectedProviderId,
      "",
      providers.map((provider) => provider.id),
    );
    selectedProviderId ||= providers[0]?.id || "";
    // 删除服务时同时清理它的内存草稿。
    for (const collection of [drafts, savedDrafts]) {
      for (const id of collection.keys()) if (!providerIds.has(id)) collection.delete(id);
    }
    clearNode(elements.providerStrip);
    for (const provider of providers) {
      elements.providerStrip.append(createProviderStripItem(provider));
    }
    filterProviderRows();
    providerTabs?.dispose();
    providerUsagePanelController?.hide();
    providerTabs = null;
    disposeSelects(elements.providerConfigGrid?.querySelectorAll("select"));
    clearNode(elements.providerConfigGrid);
    modelEditors.clear();
    const selected = state.providers.find((item) => item.id === selectedProviderId);
    elements.providerConfigGrid.hidden = false;
    if (elements.providerEmptyMessage) elements.providerEmptyMessage.hidden = providers.length > 0;
    if (selected) {
      elements.providerConfigGrid.append(createProviderCard(selected));
      enhanceSelects(elements.providerConfigGrid.querySelectorAll("select"));
      if (!savedDrafts.has(selected.id)) savedDrafts.set(selected.id, getProviderDraft(selected.id));
    } else {
      providerUsagePanelController?.hide();
      elements.providerConfigGrid.append(
        el("p", "provider-config-empty subtle", t("请添加 Provider 后进行配置。")),
      );
    }
    updateProviderUpdatedLabel();
    syncProviderButtons();
    // 重绘后保留列表位置，键盘选择服务时仍能继续浏览左栏。
    elements.providerStrip.scrollTop = scrollTop;
    if (focusedId && focusedRole === "providerSelect") {
      const row = [...elements.providerStrip.querySelectorAll("[data-provider-id]")]
        .find((item) => item.dataset.providerId === focusedId);
      row?.querySelector(`[data-role="${focusedRole}"]`)?.focus({ preventScroll: true });
    }
  }

  function canSubmitProviderForm(id) {
    const card = getProviderCard(id);
    if (!card) return false;
    const form = card.querySelector("form");
    const error = modelEditors.get(id)?.getValidationError?.();
    if (error) { setProviderMessage(id, error, "risk"); return false; }
    // 保存及连接测试共用校验；先展开第一个无效字段所在分栏，再让浏览器定位它。
    const invalid = form?.querySelector("input:invalid, select:invalid, textarea:invalid");
    if (!invalid) return true;
    providerTabs?.revealField(invalid);
    invalid.reportValidity();
    return false;
  }

  function getProviderDraft(id) {
    const card = getProviderCard(id);
    if (!card) return null;
    const type = card.dataset.providerType;
    if (type === "deepseek-harness") splitHarnessLaunchUrl(card);
    const provider = state.providers.find((item) => item.id === id);
    const requiresApiKey = providerRequiresApiKey(provider);
    const val = (name) => card.querySelector(`[name="${name}"]`)?.value || "";
    const checked = (name) => card.querySelector(`[name="${name}"]`)?.checked || false;

    // ACP CLI 型 Provider 只回传显示名称与启用状态。
    if (type === "antigravity" || type === "deveco-code") return { type, displayName: val("displayName"), enabled: provider.enabled === true };

    // Provider 仅维护连接和模型名单，推理档位由全局规则统一管理。
    const draft = {
      type,
      displayName: val("displayName"),
      baseUrl: val("baseUrl"),
      models: modelEditors.get(id)?.getModels() || [],
      defaultModel: modelEditors.get(id)?.getDefaultModel() || "",
      modelsSource: "manual",
    };
    if (requiresApiKey) {
      const clearApiKey = checked("clearApiKey");
      draft.clearApiKey = clearApiKey;
      const apiKeyValue = val("apiKey").trim();
      if (apiKeyValue && !clearApiKey) {
        draft.apiKey = apiKeyValue;
      }
    }

    if (type === "codex") {
      delete draft.baseUrl;
      draft.enabled = provider.enabled === true;
    } else if (type === "openai-compatible") {
      draft.enabled = provider.enabled === true;
      draft.providerName = val("providerName");
    } else if (type === "claude-code") {
      draft.command = val("command");
      draft.homePath = val("homePath");
      draft.permissionMode = val("permissionMode");
    } else if (type === "pi-agent") {
      Object.assign(draft, readPiProviderFields(card), { modelDefinitions: modelEditors.get(id)?.getDefinitions() || [] });
    } else if (type === "deepseek-harness") {
      draft.clearAuthToken = checked("clearAuthToken");
      const authToken = val("authToken").trim();
      if (authToken && !draft.clearAuthToken) draft.authToken = authToken;
      draft.command = val("command");
      draft.homePath = val("homePath");
      draft.plugins = splitApiModelList(val("plugins"));
    }
    return draft;
  }

  async function withProviderAction(id, action) {
    if (providerActionsInFlight.has(id)) return;
    const focusedControl = document.activeElement;
    providerActionsInFlight.add(id);
    state.providerActionLoading = providerActionsInFlight.size > 0;
    syncProviderButtons();
    try {
      return await action();
    } finally {
      providerActionsInFlight.delete(id);
      state.providerActionLoading = providerActionsInFlight.size > 0;
      syncProviderButtons();
      // 刷新会重建表单，禁用按钮也可能让浏览器失焦；请求完成后恢复编辑入口。
      // 确认替换时焦点可能仍在刚关闭的确认层，因此也按当前编辑的Provider判断归属。
      if (selectedProviderId === id
        && !elements.providerEditDialog?.contains(document.activeElement)) {
        const card = getProviderCard(id);
        const target = [...(card?.querySelectorAll("button, input, select, textarea") || [])]
          .find((node) => !node.disabled && (focusedControl?.dataset?.role
            ? node.dataset.role === focusedControl.dataset.role : node === focusedControl))
          || card?.querySelector('[data-provider-tab][aria-selected="true"]');
        target?.focus();
      }
    }
  }

  async function toggleProvider(id, enabled) {
    const current = state.providers.find((provider) => provider.id === id);
    if (!current) return;
    const restoreSwitchFocus = document.activeElement?.dataset?.role === "providerSwitch";
    await withProviderAction(id, async () => {
      try {
        const payload = await requestJson(`/providers/${id}`, {
          method: "PUT",
          body: JSON.stringify({ enabled }),
        });
        const updatedConfig = payload.config || current;
        const index = state.providers.findIndex((provider) => provider.id === id);
        if (index >= 0) state.providers[index] = updatedConfig;
        // 启停已经独立保存，同步比较基线，避免刷新模型时误报未保存修改。
        const baseline = savedDrafts.get(id);
        if (baseline && Object.hasOwn(baseline, "enabled")) baseline.enabled = updatedConfig.enabled === true;
        providerUsagePanelController?.invalidate(id);
        renderProviderCards(state.providers);
        setProviderMessage(
          id,
          t(enabled ? "Provider 已启用。" : "Provider 已停用。"),
          "ok",
        );
        void refreshDashboard();
      } catch (error) {
        renderProviderCards(state.providers);
        setProviderMessage(
          id,
          error instanceof Error ? error.message : t("启停设置保存失败"),
          "risk",
        );
      }
    });
    // 保存期间开关禁用，须等操作结束重新启用后才能恢复键盘焦点。
    if (restoreSwitchFocus) {
      getProviderCard(id)?.querySelector('[data-role="providerSwitch"]')?.focus({ preventScroll: true });
    }
  }

  async function loadApiConfig(options = {}) {
    if (state.providersLoading || (state.providersLoaded && !options.force)) {
      return;
    }
    state.providersLoading = true;
    elements.apiConfigUpdated.textContent = t("加载中");
    syncProviderButtons();
    try {
      const result = await requestJson("/providers");
      state.providers = result.providers || [];
      renderProviderCards(state.providers);
      state.providersLoaded = true;
      state.apiConfigLoaded = true;
    } catch (error) {
      if (!(error instanceof Error && error.message === "unauthorized")) {
        console.warn("[console] Failed to load providers:", error);
      }
      try {
        await loadLegacyApiConfig(options);
      } catch {
        // 所有加载都失败
      }
    } finally {
      state.providersLoading = false;
      state.apiConfigLoading = false;
      syncProviderButtons();
    }
  }

  async function loadLegacyApiConfig(options = {}) {
    if (state.apiConfigLoading || (state.apiConfigLoaded && !options.force)) {
      return;
    }
    state.apiConfigLoading = true;
    try {
      const [codexResult, claudeResult] = await Promise.allSettled([
        requestJson("/codex/provider-config"),
        requestJson("/claude-code/config"),
      ]);
      if (codexResult.status === "fulfilled") {
        state.codexApiConfig = codexResult.value.config || {};
      }
      if (claudeResult.status === "fulfilled") {
        state.claudeApiConfig = claudeResult.value.config || {};
      }
      state.apiConfigLoaded =
        codexResult.status === "fulfilled" || claudeResult.status === "fulfilled";
    } finally {
      state.apiConfigLoading = false;
    }
  }

  async function testProvider(id, modelId) {
    if (!canSubmitProviderForm(id)) return;
    await withProviderAction(id, async () => {
      setProviderMessage(id, t("正在测试连接。"));
      try {
        const draft = getProviderDraft(id);
        if (modelId) draft.defaultModel = modelId;
        const result = await requestJson(`/providers/${id}/test`, {
          method: "POST",
          body: JSON.stringify(draft),
        });
        if (state.providers.find(provider => provider.id === id)?.type !== "pi-agent"
          && Array.isArray(result.models) && result.models.length > 0
          && await confirmReplaceModels(id)) {
          modelEditors.get(id)?.replaceModels(result.models);
        }
        setProviderMessage(
          id,
          result.ok
            ? result.message ? t(result.message) : tf("连接可用，读取到 {count} 个模型。", { count: formatNumber(result.models?.length || 0) })
            : tf("连接未通过：{message}", { message: t(result.message || "请检查配置") }),
          result.ok ? "ok" : "risk",
        );
      } catch (error) {
        setProviderMessage(id, error instanceof Error ? error.message : t("测试失败"), "risk");
      }
    });
  }

  async function saveProvider(id) {
    if (!canSubmitProviderForm(id)) return;
    await withProviderAction(id, async () => {
      setProviderMessage(id, t("正在保存配置。"));
      try {
        const draft = getProviderDraft(id);
        const payload = await requestJson(`/providers/${id}`, {
          method: "PUT",
          body: JSON.stringify(draft),
        });
        const updatedConfig = payload.config || {};
        const idx = state.providers.findIndex((p) => p.id === id);
        if (idx >= 0) state.providers[idx] = updatedConfig;
        drafts.delete(id);
        savedDrafts.delete(id);
        providerUsagePanelController?.invalidate(id);
        renderProviderCards(state.providers, { preserveDraft: false });
        setProviderMessage(id, t("配置已保存。"), "ok");
        updateProviderUpdatedLabel();
        void refreshDashboard();
      } catch (error) {
        setProviderMessage(id, error instanceof Error ? error.message : t("保存失败"), "risk");
      }
    });
  }

  async function refreshProviderModels(id) {
    if (!await confirmReplaceModels(id)) return;
    const draft = getProviderDraft(id);
    await withProviderAction(id, async () => {
      setProviderMessage(id, t("正在刷新模型列表。"));
      try {
        const provider = state.providers.find((entry) => entry.id === id);
        if (provider?.type === "deepseek-harness" && (draft.authToken || draft.clearAuthToken
          || draft.baseUrl !== provider.baseUrl)) {
          // 尚未保存的连接凭据只用于本次探测，刷新不能悄悄保存或读取旧 Token。
          const result = await requestJson(`/providers/${id}/test`, { method: "POST", body: JSON.stringify(draft) });
          if (!result.ok) throw new Error(result.message || t("测试失败"));
          modelEditors.get(id)?.replaceModels(result.models || []);
          setProviderMessage(id, t("模型列表已读取，保存后生效。"), "ok");
          return;
        }
        // 刷新仅更新目标 Provider 的模型名单，不改变全局推理规则。
        const payload = await requestJson(`/providers/${id}/refresh-models`, {
          method: "POST",
        });
        const updatedConfig = payload.config || {};
        const idx = state.providers.findIndex((p) => p.id === id);
        if (idx >= 0) state.providers[idx] = updatedConfig;
        drafts.set(id, { ...draft, models: updatedConfig.models || [],
          defaultModel: draft.defaultModel || updatedConfig.defaultModel || "" });
        savedDrafts.set(id, { ...savedDrafts.get(id), models: updatedConfig.models || [],
          defaultModel: updatedConfig.defaultModel || "" });
        selectedProviderId = id;
        renderProviderCards(state.providers, { preserveDraft: false });
        setProviderMessage(id, t("模型列表已刷新。"), "ok");
        updateProviderUpdatedLabel();
        void refreshDashboard();
      } catch (error) {
        setProviderMessage(id, error instanceof Error ? error.message : t("刷新失败"), "risk");
      }
    });
  }

  async function confirmReplaceModels(id) {
    if (JSON.stringify(getProviderDraft(id)) === JSON.stringify(savedDrafts.get(id))) return true;
    return confirmDialogController.confirmAction({
      title: t("替换模型列表"),
      message: t(state.providers.find((entry) => entry.id === id)?.type === "deepseek-harness"
        ? "模型列表将被替换，其他未保存修改会保留。"
        : "模型列表将被替换，其他未保存修改会保留。刷新使用已保存的服务地址和密钥。"),
      confirmLabel: t("替换模型"), cancelLabel: t("取消"),
    });
  }

  async function deleteProvider(id) {
    const provider = state.providers.find((entry) => entry.id === id);
    const confirmed = await confirmDialogController.confirmAction({
      title: t("删除 Provider"),
      message: `${provider?.displayName || provider?.providerName || id}\n${provider?.baseUrl || id}\n\n${t("删除后，此 Provider 的配置将被移除。")}`,
      confirmLabel: t("确认删除"),
      cancelLabel: t("取消"),
      tone: "danger",
    });
    if (!confirmed) return;
    await withProviderAction(id, async () => {
      const finalizeDelete = () => {
        providerUsagePanelController?.invalidate(id);
        state.providers = state.providers.filter((p) => p.id !== id);
        drafts.delete(id);
        savedDrafts.delete(id);
        renderProviderCards(state.providers, { preserveDraft: false });
        void refreshDashboard();
      };
      try {
        await requestJson(`/providers/${id}`, { method: "DELETE" });
        finalizeDelete();
      } catch (error) {
        if (error && (error.code === "provider_in_use" || error.status === 409)) {
          const refCount = Number.isFinite(error.referenceCount) && error.referenceCount > 0
            ? error.referenceCount
            : 0;
          const refText = refCount > 0
            ? t("当前仍有 {count} 个可继续会话正在使用此 Provider。").replace("{count}", String(refCount))
            : t("当前仍有可继续会话正在使用此 Provider。");
          const forceConfirmed = await confirmDialogController.confirmAction({
            title: t("仍然删除 Provider"),
            message: `${provider?.displayName || provider?.providerName || id}\n\n${refText}\n${t("强制删除后，相关会话历史仍会保留，但继续对话前需要切换其他 Provider。")}`,
            confirmLabel: t("确认强制删除"),
            cancelLabel: t("取消"),
            tone: "danger",
          });
          if (!forceConfirmed) return;
          try {
            await requestJson(`/providers/${id}?force=1`, { method: "DELETE" });
            finalizeDelete();
            return;
          } catch (forceError) {
            setProviderMessage(id, forceError instanceof Error ? forceError.message : t("删除失败"), "risk");
            return;
          }
        }
        setProviderMessage(id, error instanceof Error ? error.message : t("删除失败"), "risk");
      }
    });
  }

  async function addProvider(type) {
    if (selectedProviderId && getProviderCard(selectedProviderId)) drafts.set(selectedProviderId, getProviderDraft(selectedProviderId));
    return withProviderAction("__create__", async () => {
      function selectProvider(provider) {
        selectedProviderId = provider.id;
        selectedProviderTab = "connection";
        renderProviderCards(state.providers);
        updateProviderUpdatedLabel();
        return provider;
      }
      async function findOfficialProvider() {
        const result = await requestJson("/providers");
        if (!Array.isArray(result.providers)) {
          throw new Error(t("创建 Provider 失败，请重试。"));
        }
        state.providers = result.providers;
        return state.providers.find((provider) => provider.type === "codex");
      }
      if (type === "codex-import") {
        const imported = await pickCodexImport({ requestJson, el, t });
        if (!imported) return null;
        state.providers.push(imported);
        return selectProvider(imported);
      }
      // 官方 Codex 共用固定 openai 标识；读取最新列表，避免重复创建或复用已删除项。
      if (type === "codex") {
        const official = await findOfficialProvider();
        if (official) return selectProvider(official);
      }
      let payload;
      try {
        payload = await requestJson("/providers", {
          method: "POST",
          body: JSON.stringify({ type }),
        });
      } catch (error) {
        // 另一客户端可能抢先创建；最多补查一次，不重试写入，也不改变启停状态。
        if (type === "codex" && error instanceof Error
          && ["provider_name_conflict", "provider_limit_reached"].includes(error.message)) {
          const official = await findOfficialProvider();
          if (official) return selectProvider(official);
        }
        if (error instanceof Error && error.message === "provider_name_conflict") {
          throw new Error(t("创建 Provider 失败，请重试。"));
        }
        throw error;
      }
      const newProvider = payload.config || {};
      if (!newProvider.id) {
        throw new Error(t("Provider 创建响应无效"));
      }
      state.providers.push(newProvider);
      return selectProvider(newProvider);
    });
  }

  return {
    loadApiConfig,
    loadLegacyApiConfig,
    addProvider,
    focusProviderCard,
    renderProviderCards,
    syncProviderButtons,
    updateProviderUpdatedLabel,
    providerTypeLabel,
    refreshSelectedProviderModelUsage,
    closeProviderEditor: resetProviderEditor,
  };
}
