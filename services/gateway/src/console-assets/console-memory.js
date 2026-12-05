import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { createMemoryGalaxy } from "./console-memory-galaxy.js?v=agent-metrics-20261102-memory-galaxy-unified-20261125-v2";


const PAGE_SIZE = 20;
const KINDS = { preference: "个人习惯", resource: "服务器与服务", decision: "项目约定", experience: "经验", temporary: "临时观察" };
const JOB_STATES = { pending: "待整理", running: "整理中", completed: "已完成", failed: "失败", discarded: "已丢弃", paused: "已暂停" };
const TOKEN_FIELDS = { maxContextTokens: ["每轮记忆 Token 预算", 256, 4000], maxSessionTokens: ["会话累计 Token 预算", 512, 16000], monthlyTokenBudget: ["每月整理 Token 预算", 1000, 100000000], maxInputTokens: ["单次整理输入上限", 3000, 12000], maxOutputTokens: ["单次整理输出上限", 256, 4000] };
const DEFAULT_MONTHLY_TOKEN_BUDGET = 300000;

export function buildMemoryQuery(input = {}, jobs = false) {
  const query = new URLSearchParams({ offset: String(Math.max(0, Math.floor(Number(input.offset) || 0))), limit: String(PAGE_SIZE) });
  for (const key of jobs ? ["state"] : ["query", "kind", "scope", "projectId"]) {
    const value = String(input[key] || "").trim();
    if (value) query.set(key, value.slice(0, key === "query" ? 200 : 128));
  }
  return `/memory/${jobs ? "jobs" : "entries"}?${query}`;
}

export function memoryJobErrorLabel(code) {
  const labels = {
    memory_model_request_failed: "整理模型请求失败", memory_model_unavailable: "整理模型不可用，请检查设置",
    memory_policy_changed: "记忆策略已变化，本次结果未保存", memory_invalid_output: "整理结果无效，本次未保存",
    memory_candidates_invalid: "整理结果无效，本次未保存", memory_input_budget_exceeded: "资料超过整理预算，请分批提交",
    memory_input_budget_too_small: "整理输入预算不足，请调整设置", memory_request_interrupted: "整理已中断",
    memory_job_interrupted: "整理已中断", memory_job_paused_no_retry: "整理已暂停，请检查设置",
  };
  return code ? t(labels[code] || "整理未完成，请检查设置后重试") : "";
}

export function memoryTokenLabel(value) {
  // Provider 缺失计量不能转换为 0；0 是合法的实测值。
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value.toLocaleString() : t("未知");
}

export function buildMemoryEntryInput(input) {
  const subject = String(input.subject || "").trim();
  const text = String(input.text || "").trim();
  if (!subject || !text) throw new Error(t("请填写名称和记忆内容"));
  if (subject.length > 160 || text.length > 2000 || new TextEncoder().encode(text).length > 4096) throw new Error(t("记忆内容过长"));
  if (!Object.hasOwn(KINDS, input.kind) || !["personal", "project"].includes(input.scope)) throw new Error(t("请选择类型和范围"));
  if (input.scope === "project" && !input.projectId) throw new Error(t("请选择项目"));
  const result = {
    subject, text, kind: input.kind, scope: input.scope,
    projectId: input.scope === "project" ? input.projectId : null,
    aliases: [...new Set(String(input.aliases || "").split(/[\n,，]/).map((item) => item.trim()).filter(Boolean))].slice(0, 12),
  };
  if (input.version) result.version = input.version;
  if (input.expiresAt !== undefined) result.expiresAt = input.expiresAt;
  if (input.kind === "resource") {
    result.resource = { type: input.resourceType === "service" ? "service" : "server", name: String(input.resourceName || subject).trim() };
    for (const key of ["address", "username", "directory", "credentialRef", "environment", "relatedResourceId"]) {
      const value = String(input[key] || "").trim();
      if (value) result.resource[key] = value;
    }
  }
  return result;
}

export function buildMemoryConfigInput(config, input, options) {
  if (!["off", "manual", "automatic"].includes(input.mode)) throw new Error(t("请选择记忆策略"));
  const provider = options.providers?.find((item) => item.id === input.providerId);
  if (input.providerId && (!provider || !provider.models.includes(input.model))) throw new Error(t("请选择可用的整理 Provider 和模型"));
  const result = { revision: config.revision, mode: input.mode, providerId: input.providerId || null, model: input.providerId ? input.model : null };
  for (const [key, [, min, max]] of Object.entries(TOKEN_FIELDS)) {
    const raw = input[key], value = Number(raw);
    // 只有显式数值0表示不限，不能把清空输入框或null当成关闭月额度。
    const unlimited = key === "monthlyTokenBudget" && value === 0;
    if (!["number", "string"].includes(typeof raw) || String(raw).trim() === "" || !Number.isSafeInteger(value)
      || (value < min && !unlimited) || value > max) throw new Error(tf("{name}超出允许范围", { name: t(TOKEN_FIELDS[key][0]) }));
    result[key] = value;
  }
  if (result.maxSessionTokens < result.maxContextTokens) throw new Error(t("会话预算不能小于每轮预算"));
  return result;
}

export function createConsoleMemoryController({ requestJson, confirmAction = async () => false, openSession = async () => {}, notify = () => {}, documentRef = document, windowRef = window } = {}) {
  const root = documentRef.getElementById("memoryContent");
  let active = false;
  let generation = 0;
  let listGeneration = 0;
  let jobsGeneration = 0;
  let statsGeneration = 0;
  let detailGeneration = 0;
  let searchTimer = 0;
  let pollTimer = 0;
  let options = { providers: [], projects: [] };
  let config = null;
  let view = "galaxy";
  let offset = 0;
  let jobsOffset = 0;
  let editor = null;
  let settingsDirty = false;
  let galaxy;
  const locks = new Set();
  const refs = {};
  const node = (tag, className = "", text = "") => {
    const element = documentRef.createElement(tag);
    if (className) element.className = className;
    if (text !== "") element.textContent = text;
    return element;
  };
  function button(label, handler, className = "ghost-button") {
    const element = node("button", className, t(label));
    element.setAttribute("data-i18n", label);
    element.type = "button";
    element.addEventListener("click", handler);
    return element;
  }
  function closeButton(label, handler) {
    const element = button("", handler, "memory-close");
    element.removeAttribute("data-i18n");
    element.setAttribute("aria-label", t(label)); element.setAttribute("data-i18n-aria-label", label); element.title = t(label);
    element.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18"/></svg>';
    return element;
  }
  function iconButton(label, path, handler) {
    const element = closeButton(label, handler);
    element.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
    return element;
  }
  function field(parent, label, type = "text") {
    const wrapper = node("label", "memory-field");
    const caption = node("span", "", t(label)); caption.setAttribute("data-i18n", label); wrapper.append(caption);
    const control = node(type === "textarea" ? "textarea" : type === "select" ? "select" : "input");
    control.setAttribute("aria-label", t(label)); control.setAttribute("data-i18n-aria-label", label);
    if (control.tagName === "INPUT") control.type = type;
    if (control.tagName === "TEXTAREA") control.rows = 4;
    wrapper.append(control);
    parent.append(wrapper);
    return control;
  }
  function selectOptions(control, items, value = "") {
    control.replaceChildren();
    for (const item of items) {
      const option = node("option", "", item.label);
      if (item.key) option.setAttribute("data-i18n", item.key);
      option.value = item.value;
      control.append(option);
    }
    control.value = value;
  }
  const errorText = (error) => error?.status === 409 ? t("内容已更新，请刷新后重试。当前输入已保留。") : String(error?.message || t("请求失败"));
  function showError(error) { const text = error ? errorText(error) : ""; refs.error.textContent = text; if (editor?.error) editor.error.textContent = text; }
  async function action(key, target, callback) {
    if (locks.has(key)) return;
    locks.add(key);
    target && (target.disabled = true);
    showError(null);
    try { await callback(); } catch (error) { if (active) showError(error); }
    finally { locks.delete(key); if (target?.isConnected) target.disabled = false; }
  }
  function paragraph(parent, text, className = "subtle") { const p = node("p", className, t(text)); if (text) p.setAttribute("data-i18n", text); parent.append(p); return p; }
  function date(value) { return value ? new Date(value).toLocaleString() : t("暂无"); }
  function meta(parent, label, value) {
    const row = node("div", "memory-detail-row");
    const term = node("dt", "", t(label)); term.setAttribute("data-i18n", label);
    row.append(term, node("dd", "", String(value ?? t("暂无"))));
    parent.append(row);
  }
  function pager(parent, jobs = false) {
    const row = node("div", "memory-pager");
    const info = node("span", "subtle");
    const actions = node("div", "memory-actions");
    const prev = button("上一页", () => { if (jobs) jobsOffset = Math.max(0, jobsOffset - PAGE_SIZE); else offset = Math.max(0, offset - PAGE_SIZE); void loadPage(jobs); });
    const next = button("下一页", () => { if (jobs) jobsOffset += PAGE_SIZE; else offset += PAGE_SIZE; void loadPage(jobs); });
    actions.append(prev, next); row.append(info, actions); parent.append(row);
    refs[jobs ? "jobPager" : "pager"] = { info, prev, next };
  }
  function updatePager(payload, jobs) {
    const p = refs[jobs ? "jobPager" : "pager"];
    const start = jobs ? jobsOffset : offset;
    p.info.textContent = tf("共 {total} 项", { total: payload.total });
    p.prev.disabled = start === 0;
    p.next.disabled = start + PAGE_SIZE >= payload.total;
  }
  function closeEditor() {
    detailGeneration += 1;
    editor?.overlay.remove();
    editor?.trigger?.focus?.();
    editor = null;
  }
  function dialog(title, trigger) {
    closeEditor();
    const overlay = node("div", "memory-dialog-overlay");
    const card = node("section", "memory-dialog");
    card.setAttribute("role", "dialog"); card.setAttribute("aria-modal", "true"); card.setAttribute("aria-labelledby", "memoryDialogTitle");
    const heading = node("header", "memory-dialog-heading");
    const titleNode = node("h3", "", t(title)); titleNode.id = "memoryDialogTitle";
    const close = closeButton("关闭", closeEditor);
    heading.append(titleNode, close);
    const body = node("div", "memory-dialog-body");
    const footer = node("footer", "memory-dialog-footer"); footer.hidden = true;
    card.append(heading, body, footer); overlay.append(card); root.append(overlay);
    const error = paragraph(body, "", "form-error"); error.setAttribute("role", "alert");
    editor = { overlay, card, footer, trigger, error };
    overlay.addEventListener("click", (event) => { if (event.target === overlay) closeEditor(); });
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeEditor(); }
      if (event.key !== "Tab") return;
      // 折叠来源和高级字段不进入焦点环，长表单的操作栏仍固定可达。
      const focusable = [...card.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], summary')].filter((element) => element.getClientRects().length > 0);
      const first = focusable[0]; const last = focusable.at(-1);
      if (event.shiftKey && documentRef.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && documentRef.activeElement === last) { event.preventDefault(); first?.focus(); }
    });
    close.focus();
    return body;
  }
  function dialogActions(...actions) {
    editor.footer.hidden = false; editor.footer.append(...actions);
  }
  function entryEditor(entry, trigger) {
    const card = dialog("修改记忆", trigger);
    const form = node("form", "memory-form"); form.id = "memoryEntryForm";
    const fields = {};
    fields.subject = field(form, "名称"); fields.subject.maxLength = 160;
    const row = node("div", "memory-form-grid"); form.append(row);
    fields.kind = field(row, "类型", "select"); selectOptions(fields.kind, Object.entries(KINDS).map(([value, label]) => ({ value, label: t(label) })), entry?.kind || "preference");
    fields.text = field(form, "记忆内容", "textarea"); fields.text.maxLength = 2000;
    fields.aliases = field(form, "别名（逗号分隔）");
    const resource = node("fieldset", "memory-form-grid"); resource.append(node("legend", "", t("资源资料"))); form.append(resource);
    fields.resourceType = field(resource, "资源类型", "select"); selectOptions(fields.resourceType, [{ value: "server", label: t("服务器") }, { value: "service", label: t("服务") }], entry?.resource?.type || "server");
    for (const [key, label] of Object.entries({ resourceName: "资源名称", address: "地址", username: "用户名", directory: "目录", credentialRef: "凭据引用", environment: "环境" })) fields[key] = field(resource, label);
    paragraph(resource, "凭据引用只填写文件位置和变量名，请勿填写密码或令牌。");
    fields.subject.value = entry?.subject || ""; fields.text.value = entry?.text || ""; fields.aliases.value = (entry?.aliases || []).join(", ");
    for (const key of ["address", "username", "directory", "credentialRef", "environment"]) fields[key].value = entry?.resource?.[key] || "";
    fields.resourceName.value = entry?.resource?.name || "";
    const sync = () => { resource.hidden = fields.kind.value !== "resource"; };
    fields.kind.addEventListener("change", sync); sync();
    const error = paragraph(form, "", "form-error"); error.setAttribute("role", "alert");
    const save = node("button", "primary-button", t("保存")); save.type = "submit";
    save.setAttribute("form", form.id); card.append(form); dialogActions(button("取消", closeEditor), save);
    fields.subject.focus();
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const current = editor;
      void action("entry-save", save, async () => {
        try {
          // 编辑只修正内容，沿用自动确定的归属，避免项目记忆被降为个人记忆。
          const input = buildMemoryEntryInput({ ...Object.fromEntries(Object.entries(fields).map(([key, el]) => [key, el.value])), scope: entry.scope, projectId: entry.projectId, version: entry.version, expiresAt: entry.expiresAt, relatedResourceId: entry.resource?.relatedResourceId });
          await requestJson(`/memory/entries/${encodeURIComponent(entry.id)}`, { method: "PUT", body: JSON.stringify(input) });
          if (!active || editor !== current) return;
          closeEditor(); await Promise.all([loadPage(), loadStats(), galaxy.load()]); notify(t("记忆已保存"));
        } catch (failure) { if (editor === current) error.textContent = errorText(failure); }
      });
    });
  }
  async function viewEntry(id, trigger) {
    const card = dialog("记忆详情", trigger);
    const version = ++detailGeneration;
    const loading = paragraph(card, "正在加载…");
    try {
      const payload = await requestJson(`/memory/entries/${encodeURIComponent(id)}`);
      if (!active || version !== detailGeneration) return;
      loading.remove(); const entry = payload.entry;
      if (!entry) { paragraph(card, "记忆已不存在"); return; }
      card.append(node("h4", "", entry.subject), node("pre", "memory-content", entry.text));
      const details = node("dl", "memory-details");
      meta(details, "类型", t(KINDS[entry.kind] || entry.kind)); meta(details, "范围", entry.scope === "project" ? options.projects.find((p) => p.id === entry.projectId)?.name || entry.projectId : t("个人"));
      meta(details, "提供给模型次数", entry.useCount);
      if (entry.expiresAt) meta(details, "到期时间", date(entry.expiresAt));
      if (entry.aliases?.length) meta(details, "别名", entry.aliases.join(", "));
      for (const [key, value] of Object.entries(entry.resource || {})) meta(details, ({ type: "资源类型", name: "资源名称", address: "地址", username: "用户名", directory: "目录", credentialRef: "凭据引用", environment: "环境", relatedResourceId: "关联资源" })[key] || key, value);
      const provenance = node("details", "memory-provenance"); provenance.append(node("summary", "", t("来源与记录")));
      const sourceBody = node("div", "memory-provenance-body"); const source = node("dl", "memory-details");
      meta(source, "来源类型", ({ user: t("用户输入"), manual: t("手动记录") })[entry.source?.role] || entry.source?.role);
      meta(source, "记录时间", date(entry.source?.observedAt)); meta(source, "最近提供时间", date(entry.lastUsedAt)); meta(source, "更新时间", date(entry.updatedAt)); meta(source, "验证时间", date(entry.verifiedAt));
      sourceBody.append(source, node("pre", "memory-content", entry.source?.excerpt || t("暂无")));
      if (entry.source?.sessionId) sourceBody.append(button("查看来源会话", () => { closeEditor(); void openSession(entry.source.sessionId); }));
      provenance.append(sourceBody); card.append(details, provenance);
      dialogActions(button("修改", () => entryEditor(entry, trigger), "memory-text-action"), button("忘记", (event) => void forget(entry, event.currentTarget), "memory-text-action memory-forget"));
    } catch (error) { if (version === detailGeneration) loading.textContent = errorText(error); }
  }
  async function forget(entry, target) {
    await action(`forget:${entry.id}`, target, async () => {
      if (!await confirmAction({ title: t("忘记这条记忆"), message: t("遗忘后将停止召回这条记忆。原始会话和外部文件会保留。"), confirmLabel: t("忘记"), tone: "danger", returnFocus: target })) return;
      await requestJson(`/memory/entries/${encodeURIComponent(entry.id)}`, { method: "DELETE", body: JSON.stringify({ version: entry.version }) });
      if (!active) return;
      closeEditor(); await Promise.all([loadPage(), loadStats(), galaxy.load()]); notify(t("已忘记"));
    });
  }
  async function loadPage(jobs = false) {
    if (!active || view !== "entries" || (jobs && !refs.activity.open)) return;
    // 列表与折叠记录可同时读取，各自隔离迟到响应。
    const version = jobs ? ++jobsGeneration : ++listGeneration;
    const lifecycle = generation;
    const list = refs[jobs ? "jobs" : "list"];
    list.setAttribute("aria-busy", "true");
    showError(null);
    try {
      const query = jobs ? { offset: jobsOffset, state: refs.jobState.value } : { offset, query: refs.search.value, kind: refs.kind.value, scope: refs.scope.value, projectId: refs.project.value };
      const payload = await requestJson(buildMemoryQuery(query, jobs));
      if (!active || lifecycle !== generation || version !== (jobs ? jobsGeneration : listGeneration)) return;
      if (!payload.items.length && payload.total && (jobs ? jobsOffset : offset) > 0) { if (jobs) jobsOffset = 0; else offset = 0; return loadPage(jobs); }
      list.replaceChildren(); updatePager(payload, jobs);
      if (!payload.items.length) paragraph(list, jobs ? "暂无整理记录" : "暂无匹配的记忆", "memory-empty subtle");
      for (const item of payload.items) {
        const row = node("article", "memory-row"); const main = node("div", "memory-row-main"); const actions = node("div", "memory-actions");
        if (jobs) {
          main.append(node("strong", "", t(JOB_STATES[item.state] || item.state)), node("span", "subtle", `${item.model} · ${date(item.createdAt)}`));
          main.append(node("span", "subtle", `${t("已保存记忆")} ${item.savedCount} · ${t("输入")} ${memoryTokenLabel(item.usage?.inputTokens)} · ${t("输出")} ${memoryTokenLabel(item.usage?.outputTokens)} · ${t("缓存输入")} ${memoryTokenLabel(item.usage?.cachedInputTokens)}`));
          if (item.errorCode) main.append(node("span", "form-error", memoryJobErrorLabel(item.errorCode)));
        } else {
          const title = button(item.subject, (event) => void viewEntry(item.id, event.currentTarget), "memory-entry-link");
          // 名称来自用户资料，直接写入文本，不送入产品文案翻译。
          title.removeAttribute("data-i18n");
          title.textContent = item.subject;
          main.append(title, node("p", "memory-preview", item.text), node("span", "subtle", `${t(KINDS[item.kind] || item.kind)} · ${item.scope === "project" ? options.projects.find((p) => p.id === item.projectId)?.name || t("项目") : t("个人")} · ${t("提供给模型次数")} ${item.useCount}`));
        }
        row.append(main, actions); list.append(row);
      }
    } catch (error) { if (active && lifecycle === generation && version === (jobs ? jobsGeneration : listGeneration)) showError(error); }
    finally { if (version === (jobs ? jobsGeneration : listGeneration)) list.removeAttribute("aria-busy"); }
  }
  const activityVisible = () => active && view === "entries" && refs.activity.open;
  async function loadStats() {
    if (!activityVisible()) return;
    const lifecycle = generation;
    const recordVersion = ++statsGeneration;
    try {
      const stats = await requestJson("/memory/stats");
      if (!activityVisible() || lifecycle !== generation || recordVersion !== statsGeneration) return;
      windowRef.clearTimeout(pollTimer);
      refs.stats.replaceChildren(); refs.usage.replaceChildren();
      for (const [label, value] of [["有效记忆", stats.activeEntries], ["提供给模型次数", stats.totalUses], ["已提供的记忆", stats.usedEntries]]) {
        const cell = node("div", "memory-stat"); cell.append(node("span", "subtle", t(label)), node("strong", "", memoryTokenLabel(value))); refs.stats.append(cell);
      }
      for (const [label, value] of [["输入 Token", stats.usage?.inputTokens], ["输出 Token", stats.usage?.outputTokens], ["缓存输入 Token", stats.usage?.cachedInputTokens], ["未知计量任务", stats.usage?.unknownJobs], ["预算计入 Token", stats.usage?.budgetUsedTokens], ["每月整理 Token 预算", stats.monthlyTokenBudget]]) {
        const displayed = label === "每月整理 Token 预算" && value === 0 ? t("不限") : memoryTokenLabel(value);
        const cell = node("div", "memory-stat"); cell.append(node("span", "subtle", t(label)), node("strong", "", displayed)); refs.usage.append(cell);
      }
      refs.month.textContent = `${stats.month} · ${t("缓存输入包含在输入中，不重复相加。未知计量不代表零消耗。")} ${t("未知计量按预留额度计入预算，实际消耗待确认。")}`;
      if (["pending", "running"].some((key) => stats.jobs?.[key] > 0)) {
        windowRef.clearTimeout(pollTimer);
        pollTimer = windowRef.setTimeout(() => { if (activityVisible()) void Promise.all([loadPage(true), loadStats()]); }, 5000);
      }
    } catch (error) { if (activityVisible() && lifecycle === generation && recordVersion === statsGeneration) showError(error); }
  }
  function syncModels(value = "") {
    const provider = options.providers.find((p) => p.id === refs.provider.value);
    selectOptions(refs.model, [{ value: "", label: t("请选择模型") }, ...(provider?.models || []).map((id) => ({ value: id, label: id }))], value || provider?.defaultModel || "");
  }
  function renderConfig() {
    if (!config || settingsDirty) return;
    refs.mode.checked = config.mode !== "off";
    selectOptions(refs.provider, [{ value: "", label: t("自动选择服务") }, ...options.providers.map((p) => ({ value: p.id, label: p.displayName }))], config.providerId || "");
    syncModels(config.model || "");
    galaxy?.setMode(config.mode);
    for (const key of Object.keys(TOKEN_FIELDS)) {
      if (key !== "monthlyTokenBudget" || config[key] !== 0) refs[key].value = config[key];
    }
    // 关闭额度时保留表单中的正数草稿，切回来不必重填；首次载入不限设置使用原默认额度。
    if (!refs.monthlyTokenBudget.value) refs.monthlyTokenBudget.value = String(DEFAULT_MONTHLY_TOKEN_BUDGET);
    refs.monthlyBudgetUnlimited.checked = config.monthlyTokenBudget === 0;
    refs.monthlyTokenBudget.disabled = refs.monthlyBudgetUnlimited.checked;
  }
  async function refreshCleanConfig() {
    if (settingsDirty) return;
    const lifecycle = generation;
    const payload = await requestJson("/memory/config");
    // 配置可能在其他会话中更新；只刷新未编辑表单，保留草稿的版本冲突保护。
    if (active && lifecycle === generation && !settingsDirty && payload.config && payload.config.revision >= (config?.revision || 0)) { config = payload.config; renderConfig(); }
  }
  function selectPanel(next) {
    view = next; root.dataset.memoryView = view; listGeneration += 1; jobsGeneration += 1; statsGeneration += 1; windowRef.clearTimeout(searchTimer); windowRef.clearTimeout(pollTimer);
    galaxy?.setVisible?.(view === "galaxy");
    if (refs.galaxyFilterGroup) refs.galaxyFilterGroup.hidden = view !== "galaxy";
    if (refs.galaxyTrigger) {
      const activeGalaxy = view === "galaxy";
      refs.galaxyTrigger.classList.toggle("active", activeGalaxy);
      refs.galaxyTrigger.setAttribute("aria-selected", String(activeGalaxy));
    }
    for (const [key, panel] of Object.entries(refs.panels)) {
      const selected = key === view;
      panel.hidden = !selected;
      refs.triggers[key].classList.toggle("active", selected);
      refs.triggers[key].setAttribute("aria-selected", String(selected));
      refs.triggers[key].setAttribute("aria-expanded", String(selected));
    }
    if (active && config && view === "entries") {
      void loadPage();
      if (refs.activity.open) void Promise.all([loadPage(true), loadStats()]);
    }
    if (active && config && view === "settings" && !settingsDirty) void refreshCleanConfig().catch(showError);
  }
  async function loadOptions() {
    const lifecycle = generation; const payload = await requestJson("/memory/options");
    if (!active || lifecycle !== generation) return;
    options = payload;
    const previous = refs.project.value;
    selectOptions(refs.project, [{ value: "", label: t("全部项目") }, ...options.projects.map((p) => ({ value: p.id, label: p.name }))], previous);
    renderConfig();
  }
  function mount() {
    root.replaceChildren();
    // 取消左右分栏：全屏展示记忆星系，顶部悬浮精简导航与操作条，列表与设置按需切换。
    const workbench = node("div", "memory-workbench memory-fullscreen");
    const main = node("div", "memory-workbench-main");
    workbench.append(main);
    root.append(workbench);

    const workbenchHeader = node("header", "memory-workbench-header");
    refs.header = workbenchHeader;


    const topNav = node("div", "memory-floating-nav");
    topNav.setAttribute("role", "tablist");
    const galaxyBtn = button("记忆星系", () => selectPanel("galaxy"), "memory-floating-tab");
    galaxyBtn.setAttribute("role", "tab");
    refs.galaxyTrigger = galaxyBtn;
    topNav.append(galaxyBtn);

    refs.triggers = {};
    refs.panels = {};
    for (const [key, label] of [["entries", "查看记忆"], ["settings", "模型配置"]]) {
      const toggle = () => { selectPanel(key); };
      const b = button(label, toggle, "memory-floating-tab");
      b.setAttribute("role", "tab");
      b.setAttribute("aria-controls", `memoryPanel-${key}`);
      refs.triggers[key] = b;
      topNav.append(b);
    }

    const headerActions = node("div", "memory-header-actions");
    refs.distill = button("每日萃取", () => {
      void action("distill", refs.distill, async () => {
        const result = await requestJson("/memory/distill", { method: "POST", body: JSON.stringify({}) });
        notify(tf("萃取完成：扫描 {scanned} 条，合并 {merged} 条，清理噪声 {pruned} 条", {
          scanned: result?.scanned ?? 0,
          merged: result?.merged ?? 0,
          pruned: result?.pruned ?? 0,
        }));
        await galaxy.load();
        if (view === "entries") await loadPage();
      });
    }, "ghost-button memory-distill-btn");
    refs.refresh = iconButton("刷新", "M20 7v5h-5M4 17v-5h5M6.1 7a7 7 0 0 1 11.6-1L20 9M4 15l2.3 3A7 7 0 0 0 17.9 17", () => void load());
    headerActions.append(refs.distill, refs.refresh);
    workbenchHeader.append(topNav, headerActions);
    main.append(workbenchHeader);

    refs.error = node("div", "form-error memory-workbench-error"); refs.error.setAttribute("role", "alert"); main.append(refs.error);
    refs.unavailable = paragraph(main, "", "memory-unavailable"); refs.unavailable.hidden = true; refs.unavailable.setAttribute("role", "status");

    // 导航固定放在视图顶部，不再塞进星系画布里，避免切去列表/设置后无法直接回跳。
    galaxy = createMemoryGalaxy({ parent: main, topActionsSlot: null, requestJson, onSelect: (id, trigger) => void viewEntry(id, trigger), documentRef, windowRef });

    for (const [key, label] of [["entries", "查看记忆"], ["settings", "模型配置"]]) {
      const panel = node("section", "console-workbench-panel memory-panel memory-overlay-panel");
      panel.id = `memoryPanel-${key}`;
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", `memoryTitle-${key}`);
      refs.panels[key] = panel;
      main.append(panel);

      const panelHeading = node("header", "console-workbench-main-header memory-panel-heading");
      const headingWrap = node("div", "console-workbench-main-heading");
      const title = node("h3", "", t(label)); title.id = `memoryTitle-${key}`;
      headingWrap.append(title);
      panelHeading.append(headingWrap);
      panel.append(panelHeading);

      const body = node("div", "console-workbench-body");
      const inner = node("div", "console-workbench-body-inner memory-panel-body");
      body.append(inner);
      panel.append(body);
      refs.panelBodies ||= {};
      refs.panelBodies[key] = inner;
    }

    const entriesBody = refs.panelBodies.entries;
    const settingsBody = refs.panelBodies.settings;
    const toolbar = node("div", "memory-toolbar memory-filter-bar"); entriesBody.append(toolbar);
    refs.search = field(toolbar, "搜索记忆", "search"); refs.search.maxLength = 200;
    refs.kind = field(toolbar, "类型", "select"); selectOptions(refs.kind, [{ value: "", label: t("全部") }, ...Object.entries(KINDS).map(([value, label]) => ({ value, label: t(label) }))]);
    refs.scope = field(toolbar, "范围", "select"); selectOptions(refs.scope, [{ value: "", label: t("全部") }, { value: "personal", label: t("个人") }, { value: "project", label: t("项目") }]);
    refs.project = field(toolbar, "项目", "select");
    refs.search.addEventListener("input", () => { windowRef.clearTimeout(searchTimer); listGeneration += 1; searchTimer = windowRef.setTimeout(() => { offset = 0; if (active) void loadPage(); }, 250); });
    for (const control of [refs.kind, refs.scope, refs.project]) control.addEventListener("change", () => { offset = 0; void loadPage(); });
    refs.list = node("div", "memory-list"); refs.list.setAttribute("aria-live", "polite"); entriesBody.append(refs.list); pager(entriesBody);
    paragraph(entriesBody, "提供给模型次数表示记忆已随请求发送，不代表模型实际采纳。");
    refs.activity = node("details", "memory-disclosure memory-activity"); refs.activity.append(node("summary", "", t("整理记录与用量"))); entriesBody.append(refs.activity);
    const activityBody = node("div", "memory-activity-body"); refs.activity.append(activityBody);
    refs.stats = node("div", "memory-stats"); refs.usage = node("div", "memory-stats"); activityBody.append(refs.stats, refs.usage); refs.month = paragraph(activityBody, "");
    refs.jobState = field(activityBody, "状态", "select"); selectOptions(refs.jobState, [{ value: "", label: t("全部") }, ...Object.entries(JOB_STATES).map(([value, label]) => ({ value, label: t(label) }))]); refs.jobState.addEventListener("change", () => { jobsOffset = 0; void Promise.all([loadPage(true), loadStats()]); });
    refs.jobs = node("div", "memory-list"); refs.jobs.setAttribute("aria-live", "polite"); activityBody.append(refs.jobs); pager(activityBody, true);
    refs.activity.addEventListener("toggle", () => {
      jobsGeneration += 1; statsGeneration += 1; windowRef.clearTimeout(pollTimer); refs.jobs.removeAttribute("aria-busy");
      if (activityVisible()) void Promise.all([loadPage(true), loadStats()]);
    });
    const form = node("form", "memory-settings memory-form"); settingsBody.append(form);
    const providerRow = node("div", "memory-form-grid"); form.append(providerRow); refs.provider = field(providerRow, "整理服务", "select"); refs.model = field(providerRow, "整理模型", "select"); refs.provider.addEventListener("change", () => syncModels());
    paragraph(form, "用于后台自动整理记忆。");
    const advanced = node("section", "memory-advanced-section");
    const advancedTitle = node("h4", "memory-advanced-title", t("高级设置"));
    advancedTitle.setAttribute("data-i18n", "高级设置");
    advanced.append(advancedTitle);
    form.append(advanced);

    const advancedBody = node("div", "memory-form"); advanced.append(advancedBody);
    refs.mode = field(advancedBody, "自动记忆", "checkbox");
    const budgets = node("div", "memory-form-grid"); advancedBody.append(budgets);
    for (const [key, [label, min, max]] of Object.entries(TOKEN_FIELDS)) {
      if (key === "monthlyTokenBudget") {
        const wrapper = node("div", "memory-field memory-monthly-budget");
        const caption = node("div", "memory-budget-caption");
        const labelNode = node("label", "", t(label)); labelNode.setAttribute("for", "memoryMonthlyTokenBudget"); labelNode.setAttribute("data-i18n", label);
        const toggle = node("label", "memory-budget-toggle");
        refs.monthlyBudgetUnlimited = node("input"); refs.monthlyBudgetUnlimited.type = "checkbox";
        refs.monthlyBudgetUnlimited.setAttribute("aria-label", t("每月整理预算不限")); refs.monthlyBudgetUnlimited.setAttribute("data-i18n-aria-label", "每月整理预算不限");
        const unlimitedText = node("span", "", t("不限")); unlimitedText.setAttribute("data-i18n", "不限"); toggle.append(refs.monthlyBudgetUnlimited, unlimitedText);
        caption.append(labelNode, toggle);
        refs[key] = node("input"); refs[key].type = "number"; refs[key].id = "memoryMonthlyTokenBudget";
        refs[key].setAttribute("aria-label", t(label)); refs[key].setAttribute("data-i18n-aria-label", label);
        wrapper.append(caption, refs[key]); budgets.append(wrapper);
        refs.monthlyBudgetUnlimited.addEventListener("change", () => { refs.monthlyTokenBudget.disabled = refs.monthlyBudgetUnlimited.checked; settingsDirty = true; });
      } else refs[key] = field(budgets, label, "number");
      refs[key].min = min; refs[key].max = max; refs[key].step = 1; refs[key].required = true;
    }
    const save = node("button", "primary-button", t("保存设置")); save.type = "submit"; form.append(save);
    form.addEventListener("input", () => { settingsDirty = true; }); form.addEventListener("change", () => { settingsDirty = true; });
    form.addEventListener("submit", (event) => { event.preventDefault(); if (!config) return; void action("config", save, async () => {
      const input = buildMemoryConfigInput(config, { mode: refs.mode.checked ? "automatic" : "off",
        ...Object.fromEntries(["providerId", "model", ...Object.keys(TOKEN_FIELDS)].map((key) => [key, refs[key === "providerId" ? "provider" : key].value])),
        monthlyTokenBudget: refs.monthlyBudgetUnlimited.checked ? 0 : refs.monthlyTokenBudget.value }, options);
      const lifecycle = generation;
      try { const payload = await requestJson("/memory/config", { method: "PUT", body: JSON.stringify(input) }); if (!active || lifecycle !== generation) return; config = payload.config; settingsDirty = false; renderConfig(); notify(t("记忆设置已保存")); await loadStats(); }
      catch (error) { if (error?.status === 409) { const payload = await requestJson("/memory/config"); if (active && lifecycle === generation) config = payload.config; } throw error; }
    }); });
    selectPanel(view);
  }
  async function load() {
    active = true; const lifecycle = ++generation; listGeneration += 1; jobsGeneration += 1;
    windowRef.clearTimeout(pollTimer);
    if (!refs.error) mount();
    showError(null);
    try {
      const payload = await requestJson("/memory/config");
      if (!active || lifecycle !== generation) return;
      if (!settingsDirty) config = payload.config;
      refs.unavailable.hidden = payload.available !== false;
      refs.unavailable.textContent = payload.available === false ? payload.error || t("记忆服务暂不可用") : "";
      if (refs.header) refs.header.hidden = payload.available === false;
      if (refs.galaxyTrigger) refs.galaxyTrigger.hidden = payload.available === false;
      if (refs.distill) refs.distill.hidden = payload.available === false;

      if (refs.galaxyFilterGroup) refs.galaxyFilterGroup.hidden = payload.available === false || view !== "galaxy";
      galaxy?.setVisible?.(payload.available !== false && view === "galaxy");
      for (const trigger of Object.values(refs.triggers)) trigger.hidden = payload.available === false;
      for (const [key, panel] of Object.entries(refs.panels)) panel.hidden = payload.available === false || key !== view;
      if (payload.available === false) { closeEditor(); return; }
      await loadOptions();
      if (!active || lifecycle !== generation) return;
      if (view === "galaxy") await galaxy.load();
      else if (view === "entries") {
        await loadPage();
        if (refs.activity.open) await Promise.all([loadPage(true), loadStats()]);
      }
    } catch (error) { if (active && lifecycle === generation) showError(error); }
  }
  function deactivate() {
    active = false; generation += 1; listGeneration += 1; jobsGeneration += 1;
    windowRef.clearTimeout(searchTimer); windowRef.clearTimeout(pollTimer); galaxy?.deactivate(); closeEditor();
  }
  return { load, deactivate, render() { if (active && !settingsDirty && !editor) renderConfig(); }, reset() { deactivate(); config = null; options = { providers: [], projects: [] }; settingsDirty = false; offset = 0; jobsOffset = 0; view = "galaxy"; for (const key of Object.keys(refs)) delete refs[key]; root.replaceChildren(); } };
}
