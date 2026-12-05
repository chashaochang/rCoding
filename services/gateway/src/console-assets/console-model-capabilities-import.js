import { formatTokenShort, providerTypeToPolicyProtocol } from "./console-model-reasoning-data.js?v=model-capabilities-20261125-deveco-code-20261126-preserve-efforts-20261126";

import { providerIconElement, resolveModelBrandKey } from "./console-provider-icon.js";

const SEARCH_PAGE_SIZE = 24;

function defaultEffortsForImport(protocol, reasoning) {
  if (reasoning === false) return { efforts: [], serviceTiers: ["standard"] };
  if (protocol === "codex") return { efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "medium", serviceTiers: ["standard"] };
  if (protocol === "claude-code") return { efforts: ["low", "medium", "high", "max"], defaultEffort: "high", serviceTiers: ["standard"] };
  return { efforts: ["low", "medium", "high"], defaultEffort: "medium", serviceTiers: ["standard"] };
}

/** 独立内联 models.dev 导入器：支持按当前 Provider 一键匹配或按厂商/关键词自由搜索批量覆盖。 */
export function createModelsDevImportPanel({
  container,
  requestJson,
  getProviders = () => [],
  getTargetScope = () => ({ protocol: "codex", providerConfigId: "" }),
  onApplyEntries,
  onClose,
  refreshSelect = () => {},
  documentRef = globalThis.document,
  translate = (value) => value,
}) {
  if (!container) return { open: () => {}, close: () => {}, syncTarget: () => {} };

  const text = (value, args = {}) => Object.entries(args).reduce(
    (message, [key, val]) => message.replaceAll(`{${key}}`, String(val)),
    translate(value),
  );
  const el = (tag, className = "", content = "") => {
    const node = documentRef.createElement(tag);
    if (className) node.className = className;
    if (content !== "") node.textContent = content;
    return node;
  };

  let mode = "match"; // "match" | "search"
  let busy = false;
  let searchOffset = 0;
  let searchTotal = 0;
  let providersCache = [];
  let currentCandidates = []; // [{ key, checked, modelId, label, summary, entry }]
  let selectedProviderId = "";
  let selectedProtocol = "codex";
  let matchAllProviders = false;

  // 构建紧凑的无卡片内联结构
  container.replaceChildren();
  const head = el("div", "models-dev-import-head");
  const modeTabs = el("div", "models-dev-mode-tabs");
  const matchTabBtn = el("button", "models-dev-mode-btn", text("匹配我的模型"));
  matchTabBtn.type = "button";
  const searchTabBtn = el("button", "models-dev-mode-btn", text("搜索 models.dev"));
  searchTabBtn.type = "button";
  modeTabs.append(matchTabBtn, searchTabBtn);

  const targetWrap = el("label", "models-dev-target-field");
  targetWrap.append(el("span", "", text("写入到")));
  const targetSelect = el("select", "models-dev-target-select");
  targetWrap.append(targetSelect);

  const closeBtn = el("button", "ghost-button", text("收起"));
  closeBtn.type = "button";
  head.append(modeTabs, targetWrap, closeBtn);

  const searchBar = el("div", "models-dev-search-bar");
  const vendorSelect = el("select", "models-dev-vendor-select");
  vendorSelect.setAttribute("aria-label", text("上游厂商"));
  const queryInput = el("input", "models-dev-query-input");
  queryInput.type = "search";
  queryInput.placeholder = text("搜索型号，如 gpt-5 / claude-sonnet / deepseek…");
  queryInput.setAttribute("aria-label", text("搜索 models.dev 型号"));
  const searchBtn = el("button", "ghost-button", text("搜索"));
  searchBtn.type = "button";
  searchBar.append(vendorSelect, queryInput, searchBtn);

  const matchBar = el("div", "models-dev-match-bar");
  const matchInfo = el("span", "subtle");
  const rematchBtn = el("button", "ghost-button", text("重新匹配"));
  rematchBtn.type = "button";
  matchBar.append(matchInfo, rematchBtn);

  const statusLine = el("p", "models-dev-status subtle");
  statusLine.setAttribute("role", "status");

  const listWrap = el("div", "models-dev-list");

  const foot = el("div", "models-dev-import-foot");
  const pager = el("div", "models-dev-pager");
  const prevBtn = el("button", "ghost-button", text("上一页"));
  prevBtn.type = "button";
  const pageInfo = el("span", "subtle");
  const nextBtn = el("button", "ghost-button", text("下一页"));
  nextBtn.type = "button";
  pager.append(prevBtn, pageInfo, nextBtn);

  const applyActions = el("div", "models-dev-apply-actions");
  const selectAllBtn = el("button", "ghost-button", text("全选"));
  selectAllBtn.type = "button";
  const applyBtn = el("button", "primary-button", text("导入覆盖"));
  applyBtn.type = "button";
  applyActions.append(selectAllBtn, applyBtn);
  foot.append(pager, applyActions);

  container.append(head, matchBar, searchBar, statusLine, listWrap, foot);

  function providersWithModels() {
    const all = getProviders().filter((item) => Array.isArray(item.models) && item.models.length > 0);
    const enabled = all.filter((item) => item.enabled !== false);
    return enabled.length ? enabled : all;
  }

  function currentProviderObject() {
    return getProviders().find((item) => item.id === selectedProviderId) || null;
  }

  function buildTargetOptions() {
    const providers = getProviders();
    const withModels = providersWithModels();
    const uniqueModelCount = new Set(withModels.flatMap((item) => item.models || [])).size;
    const currentValue = matchAllProviders
      ? "all-providers"
      : (selectedProviderId ? `provider:${selectedProviderId}` : `protocol:${selectedProtocol}`);
    targetSelect.replaceChildren();
    if (uniqueModelCount > 0) {
      const allOpt = el("option", "", text("我的全部 Provider 模型 ({count})", { count: uniqueModelCount }));
      allOpt.value = "all-providers";
      targetSelect.append(allOpt);
    }
    const protocolItems = [
      ["codex", "Codex / OpenAI 兼容（通用）"],
      ["claude-code", "Claude Code（通用）"],
      ["pi-agent", "PI Agent（通用）"],
      ["deepseek-harness", "DeepSeek Harness（通用）"],
      ["antigravity", "Antigravity CLI（通用）"],
    ];
    for (const provider of providers) {
      const opt = el("option", "", `${provider.displayName || provider.id} (${text("仅此 Provider")})`);
      opt.value = `provider:${provider.id}`;
      targetSelect.append(opt);
    }
    for (const [id, label] of protocolItems) {
      const opt = el("option", "", text(label));
      opt.value = `protocol:${id}`;
      targetSelect.append(opt);
    }
    const fallbackValue = uniqueModelCount > 0 ? "all-providers" : "protocol:codex";
    targetSelect.value = [...targetSelect.children].some((opt) => opt.value === currentValue)
      ? currentValue : fallbackValue;
    refreshSelect(targetSelect);
    parseTargetSelection();
  }

  function parseTargetSelection() {
    const val = targetSelect.value || "protocol:codex";
    if (val === "all-providers") {
      matchAllProviders = true;
      selectedProviderId = "";
      selectedProtocol = "codex";
    } else if (val.startsWith("provider:")) {
      matchAllProviders = false;
      selectedProviderId = val.slice("provider:".length);
      const found = currentProviderObject();
      selectedProtocol = found ? providerTypeToPolicyProtocol(found.type) : "codex";
    } else {
      matchAllProviders = false;
      selectedProviderId = "";
      selectedProtocol = val.slice("protocol:".length) || "codex";
    }
    const provider = currentProviderObject();
    const hasModels = matchAllProviders
      ? providersWithModels().length > 0
      : Boolean(provider && Array.isArray(provider.models) && provider.models.length > 0);
    matchTabBtn.hidden = !hasModels;
    if (!hasModels && mode === "match") mode = "search";
  }

  function summarizeCandidate(meta) {
    const parts = [];
    if (meta.reasoning === false) parts.push(text("关闭推理"));
    else if (meta.reasoning === true) parts.push(text("支持推理"));
    const ctx = formatTokenShort(meta.contextWindow);
    if (ctx) parts.push(`${ctx} ${text("上下文")}`);
    const out = formatTokenShort(meta.maxTokens);
    if (out) parts.push(`${out} ${text("输出")}`);
    if (Array.isArray(meta.input) && meta.input.includes("image")) parts.push(text("图片"));
    return parts.join(" · ") || text("基础信息");
  }

  function renderList() {
    matchTabBtn.classList.toggle("is-active", mode === "match");
    searchTabBtn.classList.toggle("is-active", mode === "search");
    matchBar.hidden = mode !== "match";
    searchBar.hidden = mode !== "search";
    pager.hidden = mode !== "search" || searchTotal <= SEARCH_PAGE_SIZE;

    listWrap.replaceChildren();
    if (!currentCandidates.length) {
      listWrap.append(el("p", "models-dev-empty subtle", busy ? text("正在从 models.dev 读取…") : text("暂无可导入的模型")));
    } else {
      for (const item of currentCandidates) {
        const row = el("label", "models-dev-row");
        const checkbox = el("input");
        checkbox.type = "checkbox";
        checkbox.checked = item.checked;
        checkbox.disabled = busy || item.disabled;
        checkbox.addEventListener("change", () => {
          item.checked = checkbox.checked;
          updateApplyButton();
        });
        const info = el("span", "models-dev-row-main");
        const icon = providerIconElement(resolveModelBrandKey(item.modelId), {
          size: 15,
          fallbackText: item.modelId,
        });
        icon.className = `${icon.className || "provider-icon"} model-reasoning-brand-icon`;
        const title = el("strong", "models-dev-row-id", item.modelId);
        const sub = el("span", "subtle models-dev-row-sub", item.sub || "");
        info.append(icon, title);
        if (item.sub) info.append(sub);
        const meta = el("span", "models-dev-row-meta", item.summary);
        row.append(checkbox, info, meta);
        listWrap.append(row);
      }
    }
    const pages = Math.max(1, Math.ceil(searchTotal / SEARCH_PAGE_SIZE));
    const currentPage = Math.floor(searchOffset / SEARCH_PAGE_SIZE) + 1;
    pageInfo.textContent = text("{count} 项 · 第 {page}/{pages} 页", { count: searchTotal, page: currentPage, pages });
    prevBtn.disabled = busy || searchOffset <= 0;
    nextBtn.disabled = busy || searchOffset + SEARCH_PAGE_SIZE >= searchTotal;
    updateApplyButton();
  }

  function updateApplyButton() {
    const selectedCount = currentCandidates.filter((item) => item.checked && !item.disabled).length;
    applyBtn.disabled = busy || selectedCount === 0;
    applyBtn.textContent = selectedCount > 0 ? text("导入覆盖 ({count})", { count: selectedCount }) : text("导入覆盖");
    selectAllBtn.disabled = busy || !currentCandidates.some((item) => !item.disabled);
  }

  function renderVendors(list) {
    if (!Array.isArray(list) || !list.length) return;
    const prevValue = vendorSelect.value;
    providersCache = list;
    vendorSelect.replaceChildren();
    const allOpt = el("option", "", text("全部上游厂商"));
    allOpt.value = "";
    vendorSelect.append(allOpt);
    for (const vendor of list) {
      const opt = el("option", "", `${vendor.name} (${vendor.count})`);
      opt.value = vendor.id;
      vendorSelect.append(opt);
    }
    vendorSelect.value = list.some((v) => v.id === prevValue) ? prevValue : "";
    refreshSelect(vendorSelect);
  }

  async function runSearch(resetPage = false) {
    if (busy) return;
    if (resetPage) searchOffset = 0;
    busy = true;
    statusLine.textContent = text("正在查询 models.dev…");
    renderList();
    try {
      const params = new URLSearchParams({
        q: queryInput.value.trim(),
        provider: vendorSelect.value,
        limit: String(SEARCH_PAGE_SIZE),
        offset: String(searchOffset),
      });
      const data = await requestJson(`/model-capabilities/models-dev?${params}`);
      searchTotal = Number(data.total) || 0;
      renderVendors(data.providers || providersCache);
      currentCandidates = (data.items || []).map((item) => {
        const defaults = defaultEffortsForImport(selectedProtocol, item.reasoning);
        return {
          key: `${item.providerId}\0${item.id}`,
          checked: false,
          disabled: false,
          modelId: item.id,
          sub: item.name && item.name !== item.id ? `${item.name} · ${item.providerName}` : item.providerName,
          summary: summarizeCandidate(item),
          raw: item,
          buildEntry: (protocol, providerConfigId) => {
            const d = defaultEffortsForImport(protocol, item.reasoning);
            return {
              protocol,
              ...(providerConfigId ? { providerConfigId } : {}),
              model: item.id,
              ...d,
              ...(item.name ? { displayName: item.name } : {}),
              ...(item.contextWindow !== undefined ? { contextWindow: item.contextWindow } : {}),
              ...(item.maxTokens !== undefined ? { maxTokens: item.maxTokens } : {}),
              ...(item.input?.length ? { input: [...item.input] } : {}),
              ...(item.cost && Object.keys(item.cost).length ? { cost: { ...item.cost } } : {}),
              source: "models.dev",
            };
          },
          defaults,
        };
      });
      statusLine.textContent = data.stale
        ? text("已加载 models.dev 缓存快照（共匹配 {count} 项）。", { count: searchTotal })
        : text("共找到 {count} 个模型，勾选后即可导入覆盖。", { count: searchTotal });
    } catch (error) {
      currentCandidates = [];
      statusLine.textContent = error?.message || text("暂时无法读取 models.dev，请稍后重试。");
    } finally {
      busy = false;
      renderList();
    }
  }

  async function runMatchProvider() {
    if (matchAllProviders) {
      const sourceProviders = providersWithModels();
      if (!sourceProviders.length) {
        mode = "search";
        await runSearch(true);
        return;
      }
      if (busy) return;
      busy = true;
      // 按协议合并去重所有已配置 Provider 的模型，每协议上限 256 项，避免无效全量导入。
      const byProtocol = new Map();
      for (const provider of sourceProviders) {
        const proto = providerTypeToPolicyProtocol(provider.type);
        let bucket = byProtocol.get(proto);
        if (!bucket) {
          bucket = { protocol: proto, models: new Set(), providerNames: new Map() };
          byProtocol.set(proto, bucket);
        }
        for (const rawModel of provider.models || []) {
          const id = String(rawModel || "").trim();
          if (!id || bucket.models.size >= 256) continue;
          bucket.models.add(id);
          const names = bucket.providerNames.get(id) || [];
          const pName = provider.displayName || provider.id;
          if (!names.includes(pName)) names.push(pName);
          bucket.providerNames.set(id, names);
        }
      }
      const totalModels = [...byProtocol.values()].reduce((sum, b) => sum + b.models.size, 0);
      matchInfo.textContent = text("正在为你的 {providers} 个 Provider 匹配 {count} 个模型…", {
        providers: sourceProviders.length,
        count: totalModels,
      });
      statusLine.textContent = "";
      renderList();
      try {
        const results = await Promise.all([...byProtocol.values()].map(async (bucket) => {
          const data = await requestJson("/model-capabilities/models-dev/match", {
            method: "POST",
            body: JSON.stringify({
              protocol: bucket.protocol,
              models: [...bucket.models],
            }),
          });
          return { bucket, items: data.items || [] };
        }));
        const allCandidates = [];
        for (const { bucket, items } of results) {
          for (const item of items) {
            const ownerNames = (bucket.providerNames.get(item.modelId) || []).join(" / ");
            allCandidates.push({
              key: `${bucket.protocol}\0${item.modelId}`,
              checked: Boolean(item.matched),
              disabled: !item.matched,
              modelId: item.modelId,
              sub: item.matched
                ? [ownerNames, item.matchedProviderName || "models.dev"].filter(Boolean).join(" · ")
                : [ownerNames, text("未在 models.dev 找到精确匹配")].filter(Boolean).join(" · "),
              summary: item.matched ? summarizeCandidate(item.preset || {}) : "—",
              buildEntry: () => ({
                protocol: bucket.protocol,
                model: item.modelId,
                ...item.suggested,
              }),
            });
          }
        }
        // 已命中的模型排在最前，方便直接确认导入
        allCandidates.sort((a, b) => Number(a.disabled) - Number(b.disabled));
        const matchedCount = allCandidates.filter((item) => !item.disabled).length;
        matchInfo.textContent = text("已匹配你的 Provider 模型：{matched}/{total} 个命中", {
          matched: matchedCount,
          total: allCandidates.length,
        });
        currentCandidates = allCandidates;
        statusLine.textContent = matchedCount > 0
          ? text("已自动勾选命中项，仅导入你已有 Provider 的模型，点击「导入覆盖」即可生效。")
          : text("当前 Provider 模型未精确命中，可切换到「搜索 models.dev」手工挑选。");
      } catch (error) {
        currentCandidates = [];
        statusLine.textContent = error?.message || text("暂时无法匹配 models.dev，请稍后重试。");
      } finally {
        busy = false;
        renderList();
      }
      return;
    }

    const provider = currentProviderObject();
    if (!provider || !Array.isArray(provider.models) || !provider.models.length) {
      mode = "search";
      await runSearch(true);
      return;
    }
    if (busy) return;
    busy = true;
    const protocol = providerTypeToPolicyProtocol(provider.type);
    matchInfo.textContent = text("正在为 {name} 匹配 {count} 个模型…", {
      name: provider.displayName || provider.id,
      count: provider.models.length,
    });
    statusLine.textContent = "";
    renderList();
    try {
      const data = await requestJson("/model-capabilities/models-dev/match", {
        method: "POST",
        body: JSON.stringify({
          protocol,
          providerConfigId: provider.id,
          modelProvider: provider.modelProvider || (provider.type === "claude-code" ? "anthropic" : provider.type === "codex" ? "openai" : ""),
          baseUrl: provider.baseUrl || "",
          models: provider.models.slice(0, 256),
        }),
      });
      const items = data.items || [];
      const matchedCount = items.filter((item) => item.matched).length;
      matchInfo.textContent = text("{name}：已匹配 {matched}/{total} 个模型", {
        name: provider.displayName || provider.id,
        matched: matchedCount,
        total: items.length,
      });
      currentCandidates = items.map((item) => ({
        key: item.modelId,
        checked: Boolean(item.matched),
        disabled: !item.matched,
        modelId: item.modelId,
        sub: item.matched ? (item.matchedProviderName || "models.dev") : text("未在 models.dev 找到精确匹配"),
        summary: item.matched ? summarizeCandidate(item.preset || {}) : "—",
        buildEntry: (targetProtocol, providerConfigId) => ({
          protocol: targetProtocol,
          ...(providerConfigId ? { providerConfigId } : {}),
          model: item.modelId,
          ...item.suggested,
        }),
      }));
      statusLine.textContent = matchedCount > 0
        ? text("已自动勾选命中项，点击「导入覆盖」即可更新该 Provider 的模型能力。")
        : text("当前模型未精确命中，可切换到「搜索 models.dev」手工挑选。");
    } catch (error) {
      currentCandidates = [];
      statusLine.textContent = error?.message || text("暂时无法匹配 models.dev，请稍后重试。");
    } finally {
      busy = false;
      renderList();
    }
  }

  matchTabBtn.addEventListener("click", () => {
    mode = "match";
    void runMatchProvider();
  });
  searchTabBtn.addEventListener("click", () => {
    mode = "search";
    void runSearch(true);
  });
  targetSelect.addEventListener("change", () => {
    parseTargetSelection();
    if (mode === "match") void runMatchProvider();
    else renderList();
  });
  searchBtn.addEventListener("click", () => void runSearch(true));
  vendorSelect.addEventListener("change", () => void runSearch(true));
  queryInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); void runSearch(true); }
  });
  rematchBtn.addEventListener("click", () => void runMatchProvider());
  prevBtn.addEventListener("click", () => {
    searchOffset = Math.max(0, searchOffset - SEARCH_PAGE_SIZE);
    void runSearch(false);
  });
  nextBtn.addEventListener("click", () => {
    searchOffset += SEARCH_PAGE_SIZE;
    void runSearch(false);
  });
  selectAllBtn.addEventListener("click", () => {
    const selectable = currentCandidates.filter((item) => !item.disabled);
    const allChecked = selectable.every((item) => item.checked);
    for (const item of selectable) item.checked = !allChecked;
    renderList();
  });
  applyBtn.addEventListener("click", async () => {
    if (busy) return;
    const picked = currentCandidates.filter((item) => item.checked && !item.disabled);
    if (!picked.length) return;
    busy = true;
    updateApplyButton();
    try {
      const entries = picked.map((item) => item.buildEntry(selectedProtocol, selectedProviderId));
      const ok = await onApplyEntries(entries);
      if (ok) {
        statusLine.textContent = text("已成功导入更新 {count} 个模型规格（已保留原有推理档位与速度配置）。", { count: entries.length });
        for (const item of picked) item.checked = false;
      }
    } finally {
      busy = false;
      renderList();
    }
  });
  closeBtn.addEventListener("click", () => {
    container.hidden = true;
    onClose?.();
  });

  function syncTarget() {
    const scope = getTargetScope();
    selectedProviderId = scope.providerConfigId || "";
    selectedProtocol = scope.protocol || "codex";
    // 未指定单个 Provider 时，默认直接匹配用户全部已有 Provider 的模型。
    matchAllProviders = !selectedProviderId && providersWithModels().length > 0;
    buildTargetOptions();
  }

  function open() {
    syncTarget();
    container.hidden = false;
    const provider = currentProviderObject();
    const canMatch = matchAllProviders
      ? providersWithModels().length > 0
      : Boolean(provider && Array.isArray(provider.models) && provider.models.length > 0);
    if (canMatch) {
      mode = "match";
      void runMatchProvider();
    } else {
      mode = "search";
      void runSearch(true);
    }
  }

  function close() {
    container.hidden = true;
  }

  return { open, close, syncTarget };
}
