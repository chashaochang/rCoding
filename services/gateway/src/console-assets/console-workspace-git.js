import { mergeWorkspaceGitEntries } from "./console-workspace-git-data.js?v=console-workspace-git-20261008-schedule-recovery-20261020-git-navigation-20261105-tool-floats-20261120";

const CACHE_LIMIT = 8;
const FRESH_MS = 10000;

function emptyEntry(workspacePath) {
  return {
    workspacePath, files: null, history: null,
    filesLoading: false, historyLoading: false,
    filesMoreLoading: false, historyMoreLoading: false,
    filesError: "", historyError: "", filesRefreshRequired: false, historyRefreshRequired: false,
    filesErrorMore: false, historyErrorMore: false,
    filesUpdatedAt: null, historyUpdatedAt: null,
  };
}

/** 只读请求与消息渲染隔离：只在主动打开、刷新和滚动追加时访问 Git。 */
export function createWorkspaceGitController({ requestJson, onChange = () => {}, now = Date.now }) {
  const cache = new Map();
  const pending = new Map();
  let active = false;
  let authKey = null;
  let workspacePath = "";
  let entry = emptyEntry("");
  let generation = 0;

  function notify() { if (active) onChange(getView()); }
  function getView() { return { ...entry, active }; }
  function cancel() {
    generation++;
    for (const request of pending.values()) {
      request.abort.abort();
      request.entry[request.kind + "Loading"] = false;
      request.entry[request.kind + "MoreLoading"] = false;
    }
    pending.clear();
  }
  function deactivate() {
    if (!active) return;
    active = false;
    cancel();
    onChange(getView());
  }
  function clear() {
    deactivate();
    cancel();
    cache.clear();
    authKey = null;
    workspacePath = "";
    entry = emptyEntry("");
  }

  function read(kind, more = false) {
    if (!active || !workspacePath) return Promise.resolve();
    if (pending.has(kind)) return pending.get(kind).task;
    const page = entry[kind];
    if (more && (!page?.hasMore || entry[kind + "RefreshRequired"])) return Promise.resolve();
    const params = new URLSearchParams({ workspacePath });
    if (kind === "files") {
      params.set("offset", String(more ? page.nextOffset : 0));
      params.set("limit", "50");
    } else {
      params.set("limit", more ? "20" : "10");
      if (more) params.set("cursor", page.nextCursor);
    }
    const expectedGeneration = generation;
    const target = entry;
    const abort = new AbortController();
    const loading = kind + (more ? "MoreLoading" : "Loading");
    const isCurrent = () => active && generation === expectedGeneration && target === entry;
    target[loading] = true;
    target[kind + "Error"] = "";
    notify();
    const task = (async () => {
      try {
        const route = kind === "files" ? "git-status" : "git-history";
        const result = await Promise.resolve().then(() => requestJson(
          "/filesystem/workspace/" + route + "?" + params,
          { method: "GET", signal: abort.signal },
        ));
        if (!isCurrent()) return;
        if (!result || !["repository", "not-repository"].includes(result.state)
          || !Array.isArray(result.entries)) throw new Error("无法读取 Git 数据，请重试。");
        if (more) {
          const identity = kind === "files" ? "snapshotId" : "snapshotHead";
          // 文件 offset 和历史 cursor 都只能追加在同一快照上，变化后保留旧内容。
          if (result[identity] !== page[identity] || result.state !== page.state) {
            target[kind + "RefreshRequired"] = true;
            throw new Error(kind === "files" ? "文件状态已变化，请刷新。" : "提交记录已变化，请刷新。");
          }
        }
        const entries = mergeWorkspaceGitEntries(more ? page.entries : [], result.entries,
          kind === "files" ? "path" : "hash");
        const invalidNext = result.hasMore && (kind === "files"
          ? !Number.isInteger(result.nextOffset) || result.nextOffset <= (more ? page.nextOffset : 0)
          : typeof result.nextCursor !== "string" || !result.nextCursor
            || (more && result.nextCursor === page.nextCursor));
        target[kind] = { ...result, entries,
          hasMore: Boolean(result.hasMore && !invalidNext),
          truncated: Boolean(result.truncated || invalidNext) };
        target[kind + "UpdatedAt"] = now();
        // 当前工作区可持续浏览；超过总量预算时只回收不活动的工作区缓存。
        const cacheEntries = () => [...cache.values()].reduce((sum, item) =>
          sum + (item.files?.entries.length || 0) + (item.history?.entries.length || 0), 0);
        for (const [key, item] of cache) {
          if (cacheEntries() <= 50000) break;
          if (item !== entry) cache.delete(key);
        }
        target[kind + "RefreshRequired"] = false;
      } catch (error) {
        if (!isCurrent() || abort.signal.aborted) return;
        if (error?.code === "workspace_git_history_expired"
          || error?.code === "workspace_git_invalid_cursor") target[kind + "RefreshRequired"] = true;
        target[kind + "Error"] = String(error?.message || "无法读取 Git 数据，请重试。").slice(0, 400);
        target[kind + "ErrorMore"] = more;
      } finally {
        if (isCurrent()) {
          target[loading] = false;
          pending.delete(kind);
          notify();
        }
      }
    })();
    pending.set(kind, { task, abort, entry: target, kind });
    return task;
  }

  function refresh() {
    if (!active || !workspacePath) return Promise.resolve();
    // 追加中刷新会混合旧快照；按钮禁用，控制器仍独立守住重入边界。
    if (pending.size) return Promise.all([...pending.values()].map((item) => item.task));
    return Promise.all([read("files"), read("history")]);
  }
  function activate(context) {
    if (authKey !== context.authKey) {
      clear();
      authKey = context.authKey;
    }
    const requestedPath = typeof context.workspacePath === "string" ? context.workspacePath.trim() : "";
    if (!context.active || !requestedPath || !context.authKey) {
      deactivate();
      return Promise.resolve();
    }
    if (active && workspacePath === requestedPath) return Promise.resolve();
    deactivate();
    generation++;
    workspacePath = requestedPath;
    entry = cache.get(workspacePath) || emptyEntry(workspacePath);
    cache.delete(workspacePath);
    cache.set(workspacePath, entry);
    while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
    active = true;
    notify();
    return Promise.all(["files", "history"].map((kind) =>
      entry[kind] && now() - entry[kind + "UpdatedAt"] < FRESH_MS
        ? Promise.resolve() : read(kind)));
  }

  function reload() {
    cancel();
    entry.files = entry.history = null;
    notify();
    return refresh();
  }
  function invalidate(path) {
    cache.delete(path);
    if (entry.workspacePath === path) entry.filesUpdatedAt = entry.historyUpdatedAt = 0;
  }
  return { activate, deactivate, clear, refresh, reload, invalidate, getView, loadMore: (kind) =>
    ["files", "history"].includes(kind) ? read(kind, true) : Promise.resolve(),
    get cacheSize() { return cache.size; } };
}
