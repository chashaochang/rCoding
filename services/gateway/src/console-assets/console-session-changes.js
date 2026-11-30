import { createSessionDiffState } from "./console-session-diff.js?v=console-session-diff-20260910-schedule-recovery-20261020";

export const SESSION_CHANGE_PAGE_SIZE = 50;
export const SESSION_CHANGE_RENDER_LIMIT = 50;

export function createSessionChangesWorkbenchState() {
  return {
    open: false,
    sessionId: "",
    query: "",
    status: "",
    files: [],
    totalCount: 0,
    cursor: "0",
    nextCursor: null,
    previousCursors: [],
    completeness: "complete",
    loading: false,
    error: "",
    diff: createSessionDiffState(),
  };
}

export function sessionChangesUrl(sessionId, options = {}) {
  const query = new URLSearchParams({
    cursor: String(options.cursor || "0"),
    limit: String(Math.min(200, Math.max(1, Math.trunc(Number(options.limit) || SESSION_CHANGE_PAGE_SIZE)))),
  });
  const search = String(options.query || "").trim();
  const status = String(options.status || "").trim();
  if (search) query.set("query", search);
  if (status) query.set("status", status);
  return `/sessions/${encodeURIComponent(sessionId)}/changes?${query}`;
}

export function visibleSessionChangeFiles(files) {
  return (Array.isArray(files) ? files : []).slice(0, SESSION_CHANGE_RENDER_LIMIT);
}

function fileStatusLabel(status, t) {
  return t({
    added: "新增",
    modified: "修改",
    deleted: "删除",
    renamed: "重命名",
    unknown: "改动",
  }[status] || "改动");
}

function statusBadge(status) {
  return { added: "A", modified: "M", deleted: "D", renamed: "R" }[status] || "•";
}

function clear(node) {
  node?.replaceChildren();
}

// 列表行先显示文件名，目录放到第二行弱化显示；完整路径保留在悬停提示里。
export function splitChangeFilePath(filePath) {
  const normalized = String(filePath || "").replaceAll("\\", "/").replace(/\/+$/g, "");
  const index = normalized.lastIndexOf("/");
  return index >= 0
    ? { name: normalized.slice(index + 1) || normalized, directory: normalized.slice(0, index) }
    : { name: normalized, directory: "" };
}

function createFileRow(document, file, selected, t, onSelect) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `session-change-row is-${file.status || "unknown"}`;
  button.title = file.path || "";
  button.setAttribute("role", "option");
  button.setAttribute("aria-selected", selected ? "true" : "false");
  if (selected) button.classList.add("active");

  const badge = document.createElement("span");
  badge.className = "session-change-status";
  badge.textContent = statusBadge(file.status);
  badge.title = fileStatusLabel(file.status, t);
  const copy = document.createElement("span");
  copy.className = "session-change-row-copy";
  const { name, directory } = splitChangeFilePath(file.path);
  const path = document.createElement("strong");
  path.textContent = name || t("文件");
  const meta = document.createElement("span");
  meta.textContent = [directory, file.language].filter(Boolean).join(" · ");
  copy.append(path, meta);
  const counts = document.createElement("span");
  counts.className = "session-change-counts";
  counts.innerHTML = `<i>+${Number(file.insertions || 0).toLocaleString()}</i><b>−${Number(file.deletions || 0).toLocaleString()}</b>`;
  button.append(badge, copy, counts);
  button.addEventListener("click", () => onSelect(file));
  return button;
}

export function createSessionChangesController({
  elements,
  requestJson,
  getSession,
  getState,
  diffController,
  document = globalThis.document,
  timerScope = globalThis,
  t = (value) => value,
  onLayoutChange = () => {},
  onCloseFocus = () => {},
} = {}) {
  let requestGeneration = 0;
  let requestController = null;
  let searchTimer = 0;
  let activeState = null;

  function state() {
    return getState?.();
  }

  function abortRequest() {
    requestGeneration += 1;
    requestController?.abort();
    requestController = null;
  }

  function syncActiveState(current) {
    if (activeState === current) return;
    timerScope.clearTimeout(searchTimer);
    searchTimer = 0;
    abortRequest();
    diffController.close();
    activeState = current;
  }

  function render() {
    const current = state();
    syncActiveState(current);
    const session = getSession?.();
    const open = Boolean(current?.open && session);
    elements.workbench?.classList.toggle("hidden", !open);
    elements.workbench?.setAttribute("aria-hidden", open ? "false" : "true");
    onLayoutChange(open);
    if (!current || !open) return;

    elements.heading.textContent = t("改动审阅");
    elements.sessionTitle.textContent = session.displayName || session.title || t("当前会话");
    elements.search.value = current.query;
    elements.error.textContent = current.error || "";
    elements.summary.textContent = `${Number(current.totalCount || 0).toLocaleString()} ${t("个文件")}`;
    for (const button of elements.filters.querySelectorAll("[data-change-status]")) {
      const active = (button.dataset.changeStatus || "") === current.status;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    }

    clear(elements.list);
    if (current.loading && current.files.length === 0) {
      const loading = document.createElement("p");
      loading.className = "session-change-list-state";
      loading.textContent = t("正在加载改动文件...");
      elements.list.append(loading);
    } else if (!current.loading && current.files.length === 0) {
      const empty = document.createElement("p");
      empty.className = "session-change-list-state";
      empty.textContent = current.query || current.status ? t("没有匹配的改动文件") : t("暂无代码改动");
      elements.list.append(empty);
    } else {
      for (const file of visibleSessionChangeFiles(current.files)) {
        elements.list.append(createFileRow(
          document,
          file,
          current.diff.path === file.path,
          t,
          (selected) => {
            diffController.open(selected);
            render();
          },
        ));
      }
    }
    const cursor = Math.max(0, Number.parseInt(current.cursor || "0", 10) || 0);
    const start = current.totalCount > 0 ? cursor + 1 : 0;
    const end = Math.min(current.totalCount, cursor + current.files.length);
    elements.pageStatus.textContent = current.loading ? t("加载中") : `${start}–${end} / ${current.totalCount}`;
    elements.previous.disabled = current.loading || current.previousCursors.length === 0;
    elements.next.disabled = current.loading || !current.nextCursor;
    diffController.render();
  }

  async function loadPage(cursor = "0", options = {}) {
    const current = state();
    const session = getSession?.();
    if (!current || !session) return;
    // 搜索防抖触发时应以最新条件取代旧请求，避免慢请求期间输入的新条件被静默丢弃。
    abortRequest();
    const generation = requestGeneration;
    requestController = new AbortController();
    current.loading = true;
    current.error = "";
    if (options.resetHistory) current.previousCursors = [];
    render();
    try {
      const payload = await requestJson(
        sessionChangesUrl(session.id, {
          cursor,
          query: current.query,
          status: current.status,
        }),
        { signal: requestController.signal },
      );
      if (generation !== requestGeneration || state() !== current) return;
      const page = payload.changes || {};
      current.files = Array.isArray(page.files) ? page.files : [];
      current.totalCount = Number(page.totalCount || 0);
      current.cursor = String(page.cursor || cursor || "0");
      current.nextCursor = page.nextCursor ? String(page.nextCursor) : null;
      current.completeness = page.completeness || "complete";
      const initialPath = String(options.initialPath || "");
      const selected = current.files.find((file) => file.path === initialPath)
        || current.files.find((file) => file.path === current.diff.path)
        || current.files[0];
      if (selected) await diffController.open(selected);
    } catch (error) {
      if (error?.name === "AbortError" || generation !== requestGeneration || state() !== current) return;
      current.error = error instanceof Error ? error.message : t("加载改动文件失败");
    } finally {
      if (generation === requestGeneration && state() === current) {
        current.loading = false;
        requestController = null;
        render();
      }
    }
  }

  async function open(initialPath = "") {
    const current = state();
    const session = getSession?.();
    if (!current || !session) return;
    const sessionChanged = current.sessionId !== session.id;
    current.open = true;
    if (sessionChanged) {
      const preferences = {
        mode: current.diff.mode,
        lineWrapping: current.diff.lineWrapping,
        ignoreWhitespace: current.diff.ignoreWhitespace,
      };
      Object.assign(current, createSessionChangesWorkbenchState(), {
        open: true,
        sessionId: session.id,
      });
      Object.assign(current.diff, preferences);
    }
    render();
    if (sessionChanged || current.files.length === 0 || initialPath) {
      await loadPage("0", { resetHistory: true, initialPath });
    } else if (current.diff.path) {
      diffController.render();
    }
  }

  function close() {
    const current = state();
    if (current) current.open = false;
    timerScope.clearTimeout(searchTimer);
    searchTimer = 0;
    abortRequest();
    diffController.close();
    render();
    onCloseFocus();
  }

  function restore() {
    const current = state();
    if (!current?.open) {
      diffController.close();
      render();
      return;
    }
    render();
    if (current.diff.path && current.diff.chunk) diffController.render();
    else if (current.files.length === 0) void loadPage(current.cursor || "0", { resetHistory: true });
  }

  elements.close?.addEventListener("click", close);
  elements.search?.addEventListener("input", () => {
    const current = state();
    if (!current) return;
    current.query = elements.search.value;
    timerScope.clearTimeout(searchTimer);
    searchTimer = timerScope.setTimeout(() => void loadPage("0", { resetHistory: true }), 200);
  });
  elements.filters?.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("[data-change-status]") : null;
    const current = state();
    if (!button || !current || current.loading) return;
    current.status = button.dataset.changeStatus || "";
    void loadPage("0", { resetHistory: true });
  });
  elements.previous?.addEventListener("click", () => {
    const current = state();
    const cursor = current?.previousCursors.pop();
    if (cursor === undefined) return;
    void loadPage(cursor);
  });
  elements.next?.addEventListener("click", () => {
    const current = state();
    if (!current?.nextCursor) return;
    current.previousCursors.push(current.cursor);
    void loadPage(current.nextCursor);
  });

  return { open, close, restore, render, loadPage, destroy: close };
}
