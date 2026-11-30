import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

const IMPORT_SOURCE_PROVIDERS = new Set([
  "codex",
  "claude-code",
  "deepseek-harness",
  "pi-agent",
]);
const IMPORT_SOURCE_STATES = new Set([
  "available",
  "empty",
  "unsupported",
  "disabled",
]);

export function normalizeImportSourceStatuses(payload, limit = 4) {
  const sources = Array.isArray(payload?.sources) ? payload.sources : [];
  const safeLimit = Math.min(4, Math.max(0, Math.floor(Number(limit) || 4)));
  const normalized = [];
  const seen = new Set();
  for (const source of sources.slice(0, 16)) {
    const provider = String(source?.provider || "").trim();
    if (!IMPORT_SOURCE_PROVIDERS.has(provider) || seen.has(provider)) continue;
    seen.add(provider);
    const status = String(source?.status || "").trim();
    const enabled = source?.enabled === true;
    const supported = source?.supported === true;
    const validState = IMPORT_SOURCE_STATES.has(status)
      && (status === "disabled"
        || (status === "unsupported" && enabled && !supported)
        || ((status === "available" || status === "empty") && enabled && supported));
    if (!validState) {
      normalized.push({
        provider,
        enabled: false,
        supported: false,
        status: "disabled",
        itemCount: 0,
      });
    } else {
      normalized.push({
        provider,
        enabled: status === "disabled" ? false : enabled,
        supported,
        status,
        itemCount: status === "available"
          ? Math.min(1_000_000, Math.max(0, Math.floor(Number(source?.itemCount) || 0)))
          : 0,
      });
    }
    if (normalized.length >= safeLimit) break;
  }
  return normalized;
}

export function importSourceStateCopy(source) {
  switch (source?.status) {
    case "available":
      return {
        statusKey: "{count} 个可导入会话",
        detailKey: "可以选择并导入此运行时的历史会话。",
        tone: "ok",
      };
    case "empty":
      return {
        statusKey: "暂无历史",
        detailKey: "当前没有可导入的历史会话。",
        tone: "muted",
      };
    case "unsupported":
      return {
        statusKey: "暂不支持导入",
        detailKey: "当前不支持导入此运行时的外部历史会话。",
        tone: "attention",
      };
    default:
      return {
        statusKey: "未启用",
        detailKey: "请先在模型管理中启用此 Provider。",
        tone: "muted",
      };
  }
}

export function createImportPanelController({
  state,
  elements,
  requestJson,
  requestBlob,
  createWorkspacePathLabel,
  loadSessions,
  providerLabel,
  renderSessionWorkbench,
  upsertConsoleSession,
  importableThreadKey,
  importableThreadGroups,
  compactEventText,
  runWithConcurrency,
  formatDateTime,
  el,
  clearNode,
  emptyState,
  tag,
  SESSION_IMPORT_CONCURRENCY,
  SESSION_IMPORT_POLL_INTERVAL_MS,
  SESSION_IMPORT_MAX_POLL_ERRORS,
}) {
  const selected = new Map();
  let worker = null, controller = null, ready = false, revision = 0;
  let searchTimer = 0, expiryTimer = 0, page = 0, pages = 0, listDirty = true;

  function visibleImportableThreads() {
    return state.importableThreadGroups.flatMap((group) => group.threads);
  }

  function select(thread, checked) {
    const key = importableThreadKey(thread);
    if (checked) { selected.set(key, thread); state.sessionImportSelectedKeys.add(key); }
    else { selected.delete(key); state.sessionImportSelectedKeys.delete(key); }
  }

  function togglePageSelection() {
    if (state.sessionImportLoading || state.sessionImportActionLoading) return;
    const threads = visibleImportableThreads();
    const check = !threads.every(thread => selected.has(importableThreadKey(thread)));
    for (const thread of threads) select(thread, check);
    renderSessionImportPanel(true);
  }

  function copyImportableWorkspacePath(path, button) {
    const use = button.querySelector("use");
    const href = use?.getAttribute("href");
    const label = (text) => { button.title = text; button.setAttribute("aria-label", text); };
    if (!navigator.clipboard) { label(t("复制失败，请手动选择完整路径")); return; }
    navigator.clipboard.writeText(path).then(() => {
      label(t("已复制"));
      if (href) use.setAttribute("href", href.replace(/#.*$/, "#check"));
      window.setTimeout(() => {
        if (!button.isConnected) return;
        label(t("复制路径"));
        if (href) use.setAttribute("href", href.replace(/#.*$/, "#copy"));
      }, 1800);
    }).catch(() => label(t("复制失败，请手动选择完整路径")));
  }

  function sessionImportStageLabel(status) {
    if (status === "reading") return t("读取历史");
    if (status === "persisting") return t("写入历史");
    if (status === "completed") return t("导入完成");
    if (status === "failed") return t("导入失败");
    return t("等待导入");
  }

  function normalizedSessionImportPercent(job) {
    const value = Number(job?.progress || 0);
    return Math.max(0, Math.min(100, Number.isFinite(value) ? Math.round(value) : 0));
  }

  function updateSessionImportProgressRow(key, job) {
    if (!elements.sessionImportList) return;
    const row = [...elements.sessionImportList.querySelectorAll(".session-import-row")]
      .find((candidate) => candidate.dataset.importKey === key);
    if (!row) return;
    const percent = normalizedSessionImportPercent(job);
    const progress = row.querySelector(".session-import-row-progress");
    const fill = row.querySelector(".session-import-row-progress-fill");
    const label = row.querySelector(".session-import-row-progress-label");
    if (progress) progress.setAttribute("aria-valuenow", String(percent));
    if (fill) fill.style.width = `${percent}%`;
    if (label) label.textContent = `${sessionImportStageLabel(job?.status)} · ${percent}%`;
    row.classList.toggle("failed", job?.status === "failed");
    row.classList.toggle("completed", job?.status === "completed");
  }

  function rememberSessionImportJob(key, job) {
    state.sessionImportJobs.set(key, job);
    updateSessionImportProgressRow(key, job);
    renderSessionImportControls();
  }

  function renderSessionImportControls() {
    const selectedCount = state.sessionImportSelectedKeys.size;
    const threads = visibleImportableThreads();
    const allVisibleSelected = threads.length > 0 && threads.every((thread) =>
      state.sessionImportSelectedKeys.has(importableThreadKey(thread))
    );
    const busy = state.sessionImportLoading || state.sessionImportActionLoading;
    if (elements.sessionImportRefreshButton) {
      elements.sessionImportRefreshButton.disabled = busy;
      elements.sessionImportRefreshButton.textContent = t(state.sessionImportLoading ? "加载中" : ready ? "刷新" : "读取历史会话");
    }
    if (elements.sessionImportSelectAllButton) {
      elements.sessionImportSelectAllButton.disabled = busy || threads.length === 0;
      elements.sessionImportSelectAllButton.hidden = !threads.length;
      elements.sessionImportSelectAllButton.textContent = t(allVisibleSelected ? "取消全选" : "全选本页");
    }
    if (elements.sessionImportSearchInput) elements.sessionImportSearchInput.disabled = state.sessionImportActionLoading;
    if (elements.sessionImportClose) elements.sessionImportClose.disabled = state.sessionImportActionLoading;
    if (elements.sessionImportSelectionStatus) {
      const aggregatePercent = state.sessionImportProgress.total > 0
        ? Math.round(
            [...state.sessionImportSelectedKeys]
              .reduce((sum, key) => sum + normalizedSessionImportPercent(state.sessionImportJobs.get(key)), 0)
            / state.sessionImportProgress.total,
          )
        : 0;
      elements.sessionImportSelectionStatus.textContent = state.sessionImportActionLoading
        ? tf("正在导入 {completed}/{total} · {percent}%", { completed: state.sessionImportProgress.completed, total: state.sessionImportProgress.total, percent: aggregatePercent })
        : selectedCount > 0
          ? tf("已选择 {count} 个会话", { count: selectedCount })
          : "";
    }
    if (elements.sessionImportSubmitButton) {
      elements.sessionImportSubmitButton.closest("footer").hidden = !ready && !selectedCount;
      elements.sessionImportSubmitButton.disabled = busy || selectedCount === 0;
      elements.sessionImportSubmitButton.textContent = t("导入");
    }
  }

  function renderSessionImportPanel(force = false) {
    elements.sessionImportDialog?.classList.toggle("hidden", !state.sessionImportOpen);
    elements.sessionImportDialog?.setAttribute("aria-hidden", state.sessionImportOpen ? "false" : "true");
    elements.sessionImportToggle?.setAttribute("aria-expanded", state.sessionImportOpen ? "true" : "false");
    if (!state.sessionImportOpen) return;
    renderSessionImportControls();
    if (listDirty || force) { listDirty = false; renderImportableThreads(); }
  }

  function renderImportableThreads() {
    if (!elements.sessionImportList) return;
    clearNode(elements.sessionImportList);
    if (state.sessionImportLoading) {
      elements.sessionImportList.append(emptyState(t("正在加载可导入会话")));
      return;
    }
    if (!ready) return;
    const groups = state.importableThreadGroups;
    if (groups.length === 0) {
      elements.sessionImportList.append(emptyState(t(state.importSearch.trim() ? "暂无匹配会话" : "当前没有可导入的已有会话")));
      return;
    }
    for (const group of groups) {
      const path = String(group.workspacePath || "");
      const expanded = state.importableThreadExpandedPaths.has(path);
      const section = el("section", "session-import-group");
      const heading = el("div", "session-import-group-heading");
      const toggle = el("button", "session-import-group-toggle");
      toggle.type = "button";
      toggle.title = path || t("未指定目录");
      toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
      toggle.append(
        el("span", "session-import-group-chevron", expanded ? "▾" : "▸"),
        createWorkspacePathLabel("session-import-group-path", path, "未指定目录"),
        el("span", "session-import-group-count", tf("{count} 个", { count: group.totalCount })),
      );
      toggle.addEventListener("click", () => {
        if (state.importableThreadExpandedPaths.has(path)) state.importableThreadExpandedPaths.delete(path);
        else state.importableThreadExpandedPaths.add(path);
        renderImportableThreads();
      });
      heading.append(toggle);
      if (path) {
        const copy = el("button", "ghost-button session-import-path-copy");
        copy.type = "button";
        copy.title = t("复制路径");
        copy.setAttribute("aria-label", copy.title);
        copy.append(document.getElementById("sessionImportCopyIcon").content.cloneNode(true));
        copy.addEventListener("click", () => copyImportableWorkspacePath(path, copy));
        heading.append(copy);
      }
      section.append(heading);
      if (expanded) {
        const body = el("div", "session-import-group-body");
        const threads = group.threads || [];
        for (const thread of threads) {
          const key = importableThreadKey(thread);
          const checkbox = document.createElement("input");
          checkbox.className = "session-import-checkbox";
          checkbox.type = "checkbox";
          checkbox.checked = state.sessionImportSelectedKeys.has(key);
          checkbox.disabled = state.sessionImportActionLoading;
          checkbox.setAttribute("aria-label", tf("选择 {name}", { name: thread.title || thread.preview || thread.id }));
          const card = el("label", `session-import-row${checkbox.checked ? " selected" : ""}`);
          card.dataset.importKey = key;
          const main = el("div", "session-import-row-main");
          const title = String(thread.title || thread.preview || thread.id).trim();
          const titleNode = el("span", "item-title", title);
          titleNode.title = title;
          const summary = el("div", "session-import-summary");
          summary.append(titleNode);
          // 历史来源可能用首条消息兼作标题；目录、ID 和重复首句不再占第二行。
          const preview = thread.preview?.trim() ? compactEventText(thread.preview, 110) : "";
          if (preview && [title, path, thread.id].every(value => !value || compactEventText(value, 110) !== preview)) {
            summary.append(el("span", "session-import-row-preview", preview));
          }
          const meta = el("div", "session-import-meta");
          meta.append(el("span", "", providerLabel(thread.provider)));
          if (!thread.hasReplayableHistory) meta.append(el("span", "session-import-history-limit", t("暂无历史")));
          const time = formatDateTime(thread.updatedAt || thread.createdAt);
          if (time !== "--") meta.append(el("span", "session-import-row-time", time));
          checkbox.addEventListener("change", () => {
            select(thread, checkbox.checked);
            card.classList.toggle("selected", checkbox.checked);
            renderSessionImportControls();
          });
          main.append(summary, meta);
          if (state.sessionImportActionLoading && state.sessionImportSelectedKeys.has(key)) {
            const job = state.sessionImportJobs.get(key);
            const percent = normalizedSessionImportPercent(job);
            const progressRow = el("div", "session-import-row-progress-wrap");
            const progress = el("div", "session-import-row-progress");
            progress.setAttribute("role", "progressbar");
            progress.setAttribute("aria-valuemin", "0");
            progress.setAttribute("aria-valuemax", "100");
            progress.setAttribute("aria-valuenow", String(percent));
            const fill = el("span", "session-import-row-progress-fill");
            fill.style.width = `${percent}%`;
            progress.append(fill);
            progressRow.append(progress, el("span", "session-import-row-progress-label", `${sessionImportStageLabel(job?.status)} · ${percent}%`));
            main.append(progressRow);
          }
          card.append(checkbox, main);
          body.append(card);
        }
        section.append(body);
      }
      elements.sessionImportList.append(section);
    }
    if (pages > 1) {
      const nav = el("div", "session-import-pagination");
      const step = (direction, name, disabled) => {
        const button = el("button", "ghost-button", direction < 0 ? "‹" : "›");
        button.type = "button"; button.title = t(name); button.setAttribute("aria-label", button.title);
        button.disabled = disabled || state.sessionImportActionLoading;
        button.addEventListener("click", () => requestPage(page + direction));
        return button;
      };
      nav.append(step(-1, "上一页", page === 0), el("span", "", `${page + 1} / ${pages}`),
        step(1, "下一页", page + 1 >= pages));
      elements.sessionImportList.append(nav);
    }
  }

  function requestPage(number = 0) {
    if (!ready || !state.sessionImportOpen) return;
    worker.postMessage({ type: "page", query: state.importSearch, page: number, revision: ++revision });
  }

  function discardCatalog() {
    clearTimeout(searchTimer); clearTimeout(expiryTimer); revision++;
    controller?.abort(); controller = null; worker?.terminate(); worker = null;
    ready = false; listDirty = true; page = pages = 0;
    state.sessionImportLoading = false;
    state.importableThreadGroups = [];
  }

  function changeSearch(value) {
    state.importSearch = value;
    clearTimeout(searchTimer); revision++;
    searchTimer = setTimeout(() => {
      if (!state.sessionImportOpen || state.sessionImportActionLoading) return;
      if (ready) requestPage();
      else if (value.trim() && !state.sessionImportLoading) void loadImportableThreads();
    }, 150);
  }

  async function loadImportableThreads() {
    if (state.sessionImportLoading || state.sessionImportActionLoading || !state.sessionImportOpen) return;
    discardCatalog();
    selected.clear(); state.sessionImportSelectedKeys.clear();
    const current = new AbortController();
    controller = current;
    state.sessionImportLoading = true;
    elements.sessionImportError.textContent = "";
    const fail = (message) => {
      if (controller !== current) return;
      discardCatalog(); elements.sessionImportError.textContent = message || t("加载可导入会话失败");
      renderSessionImportPanel(true);
    };
    renderSessionImportPanel(true);
    try {
      const blob = await requestBlob("/importable-threads", { accept: "application/json", signal: current.signal });
      if (controller !== current) return;
      if (blob.size > 128 * 1024 * 1024) throw new Error(t("历史目录过大，暂时无法读取"));
      worker = new Worker(new URL("./console-import-catalog-worker.js?v=catalog-20261120", import.meta.url), { type: "module" });
      worker.onerror = () => fail();
      worker.onmessage = ({ data }) => {
        if (controller !== current) return;
        if (data.type === "error") return fail();
        if (data.type === "ready") { ready = true; requestPage(); return; }
        if (data.type !== "page" || data.revision !== revision || !state.sessionImportOpen) return;
        state.sessionImportLoading = false;
        page = data.page; pages = data.pages;
        state.importableThreadGroups = importableThreadGroups({ threads: data.threads });
        state.importableThreadExpandedPaths = new Set(state.importableThreadGroups.map(group => group.workspacePath));
        renderSessionImportPanel(true);
        elements.sessionImportList.scrollTop = 0;
      };
      worker.postMessage({ type: "load", blob });
    } catch (error) {
      fail(error instanceof Error ? error.message : "");
    }
  }

  function openSessionImportPanel() {
    clearTimeout(expiryTimer);
    state.sessionImportOpen = true;
    state.sessionCreateOpen = false;
    elements.sessionImportError.textContent = "";
    renderSessionWorkbench();
    elements.sessionImportSearchInput?.focus();
    listDirty = true;
    if (ready) requestPage();
  }

  function closeSessionImportPanel({ restoreFocus = true } = {}) {
    if (state.sessionImportActionLoading) return;
    state.sessionImportOpen = false;
    clearTimeout(searchTimer); revision++;
    if (state.sessionImportLoading) discardCatalog();
    else if (ready) expiryTimer = setTimeout(discardCatalog, 120_000);
    selected.clear();
    state.sessionImportSelectedKeys = new Set();
    state.sessionImportProgress = { completed: 0, total: 0 };
    state.sessionImportJobs = new Map();
    elements.sessionImportError.textContent = "";
    renderSessionImportPanel();
    if (restoreFocus) elements.sessionImportToggle?.focus({ preventScroll: true });
  }

  function waitForSessionImportPoll() {
    return new Promise((resolve) => { window.setTimeout(resolve, SESSION_IMPORT_POLL_INTERVAL_MS); });
  }

  async function waitForSessionImportJob(initialJob, key) {
    let job = initialJob;
    let consecutiveErrors = 0;
    rememberSessionImportJob(key, job);
    while (job.status !== "completed" && job.status !== "failed") {
      await waitForSessionImportPoll();
      try {
        const result = await requestJson(`/sessions/import/jobs/${encodeURIComponent(job.id)}`);
        if (!result.job?.id) throw new Error(t("导入任务进度不可用"));
        job = result.job;
        consecutiveErrors = 0;
        rememberSessionImportJob(key, job);
      } catch (error) {
        consecutiveErrors += 1;
        if (consecutiveErrors >= SESSION_IMPORT_MAX_POLL_ERRORS) throw error;
      }
    }
    return job;
  }

  async function importSelectedThreads() {
    if (state.sessionImportActionLoading) return;
    const selectedThreads = [...selected.values()];
    if (selectedThreads.length === 0) return;
    state.sessionImportActionLoading = true;
    state.sessionImportProgress = { completed: 0, total: selectedThreads.length };
    state.sessionImportJobs = new Map();
    elements.sessionImportError.textContent = "";
    renderSessionImportPanel(true);
    const results = await runWithConcurrency(selectedThreads, SESSION_IMPORT_CONCURRENCY, async (thread) => {
      const key = importableThreadKey(thread);
      try {
        const result = await requestJson("/sessions/import", {
          method: "POST",
          body: JSON.stringify({ threadId: thread.id, provider: thread.provider || "codex", title: thread.title || undefined, async: true }),
        });
        if (result.session?.id) return { ok: true, thread, session: result.session };
        if (!result.job?.id) throw new Error(t("导入结果缺少会话 ID"));
        const job = await waitForSessionImportJob(result.job, key);
        if (job.status === "failed") throw new Error(job.error || t("导入已有会话失败"));
        if (!job.session?.id) throw new Error(t("导入结果缺少会话 ID"));
        return { ok: true, thread, session: job.session };
      } catch (error) {
        return { ok: false, thread, message: error instanceof Error ? error.message : t("导入已有会话失败") };
      } finally {
        state.sessionImportProgress.completed += 1;
        renderSessionImportControls();
      }
    });

    const successful = results.filter((result) => result.ok);
    const failed = results.filter((result) => !result.ok);
    const importedKeys = new Set(successful.map((result) => importableThreadKey(result.thread)));
    for (const result of successful) upsertConsoleSession(result.session);
    worker?.postMessage({ type: "remove", keys: [...importedKeys] });
    for (const key of importedKeys) selected.delete(key);
    state.sessionImportSelectedKeys = new Set(failed.map((result) => importableThreadKey(result.thread)));
    state.sessionImportActionLoading = false;
    state.sessionImportProgress = { completed: 0, total: 0 };
    state.sessionImportJobs = new Map();
    if (failed.length > 0) {
      const firstFailure = failed[0]?.message || "";
      elements.sessionImportError.textContent = tf("已成功导入 {success} 个，失败 {failed} 个。{message}", { success: successful.length, failed: failed.length, message: firstFailure });
      requestPage(page);
      renderSessionImportPanel(true);
    } else {
      closeSessionImportPanel({ restoreFocus: false });
      renderSessionWorkbench();
      elements.sessionImportToggle?.focus({ preventScroll: true });
    }
    if (successful.length > 0) await loadSessions({ listOnly: true, skipAutoSelect: true });
  }

  return {
    togglePageSelection, changeSearch,
    loadImportableThreads,
    openSessionImportPanel,
    closeSessionImportPanel,
    renderSessionImportPanel,
    importSelectedThreads,
    reset() { discardCatalog(); selected.clear(); state.sessionImportOpen = false; state.sessionImportSelectedKeys.clear(); },
  };
}
