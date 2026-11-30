import { reconcileConsoleSessionSnapshot } from "./console-session-state-reconcile.js?v=console-session-state-20260927-console-runtime-config-20261009-schedule-recovery-20261020";

export const CONSOLE_SESSION_PAGE_LIMIT = 50;

const SESSION_VISIBILITIES = new Set(["active", "hidden"]);

function emptySummary() {
  return {
    totalCount: 0,
    waitingApprovalCount: 0,
    runningCount: 0,
    resumableCount: 0,
    historyOnlyCount: 0,
    assistantCount: 0,
    developmentCount: 0,
  };
}

function createPageSlot(visibility) {
  return {
    visibility,
    items: [],
    nextCursor: null,
    hasMore: true,
    summary: emptySummary(),
    loading: false,
    initialized: false,
    refresh: null,
    error: "",
    requestId: 0,
  };
}

function pageSlot(state, visibility) {
  if (!SESSION_VISIBILITIES.has(visibility)) {
    return null;
  }
  return state?.[visibility] || null;
}

function validSession(item) {
  return item && typeof item.id === "string" && item.id.trim();
}

function mergePageItems(currentItems, pageItems, options = {}) {
  const next = [];
  const indexes = new Map();
  const current = Array.isArray(currentItems) ? currentItems : [];
  const currentById = new Map(
    current.filter(validSession).map((item) => [item.id, item]),
  );
  for (const item of options.reset === true ? [] : current) {
    if (!validSession(item)) {
      continue;
    }
    if (indexes.has(item.id)) {
      const index = indexes.get(item.id);
      next[index] = reconcileConsoleSessionSnapshot(next[index], item);
      continue;
    }
    indexes.set(item.id, next.length);
    next.push(item);
  }
  for (const item of Array.isArray(pageItems) ? pageItems : []) {
    if (!validSession(item)) {
      continue;
    }
    if (indexes.has(item.id)) {
      const index = indexes.get(item.id);
      next[index] = reconcileConsoleSessionSnapshot(next[index], item);
      continue;
    }
    indexes.set(item.id, next.length);
    next.push(reconcileConsoleSessionSnapshot(currentById.get(item.id), item));
  }
  return next;
}

function currentRequest(state, request) {
  const slot = pageSlot(state, request?.visibility);
  return slot
    && request.generation === state.generation
    && request.requestId === slot.requestId
    ? slot
    : null;
}

function hiddenSession(session) {
  return typeof session?.hiddenAt === "string" && session.hiddenAt.trim();
}

function normalizedSearch(value) {
  return String(value || "").trim().toLocaleLowerCase();
}

export function consoleSessionMatchesSearch(session, search) {
  const query = normalizedSearch(search);
  if (!query) {
    return true;
  }
  return [
    session?.displayName,
    session?.title,
    session?.latestPrompt,
    session?.prompt,
    session?.workspacePath,
    session?.modelLabel,
    session?.provider,
  ]
    .join(" ")
    .toLocaleLowerCase()
    .includes(query);
}

export function createConsoleSessionPaginationState() {
  return {
    generation: 0,
    search: "",
    active: createPageSlot("active"),
    hidden: createPageSlot("hidden"),
  };
}

export function resetConsoleSessionPagination(state, search = "") {
  state.generation += 1;
  state.search = String(search || "").trim();
  for (const visibility of SESSION_VISIBILITIES) {
    const slot = pageSlot(state, visibility);
    slot.loading = false;
    slot.initialized = false;
    slot.refresh = null;
    slot.nextCursor = null;
    slot.hasMore = true;
    slot.error = "";
    slot.requestId += 1;
  }
  return state.generation;
}

export function beginConsoleSessionPageRequest(
  state,
  visibility,
  options = {},
) {
  const slot = pageSlot(state, visibility);
  const reset = options.reset === true;
  if (!slot || slot.loading || (!reset && slot.initialized && !slot.hasMore)) {
    return null;
  }
  slot.requestId += 1;
  if (reset) {
    slot.refresh = slot.initialized && slot.items.length
      ? { pages: new Map(), changes: new Map() }
      : null;
  }
  slot.loading = true;
  slot.error = "";
  return {
    visibility,
    generation: state.generation,
    requestId: slot.requestId,
    reset,
    limit: Math.max(1, Math.trunc(options.limit || CONSOLE_SESSION_PAGE_LIMIT)),
    cursor: reset ? null : slot.nextCursor,
    search: state.search,
  };
}

export function consoleSessionPageUrl(request) {
  const params = new URLSearchParams({
    visibility: request.visibility,
    limit: String(request.limit || CONSOLE_SESSION_PAGE_LIMIT),
  });
  if (request.cursor) {
    params.set("cursor", request.cursor);
  }
  if (request.search) {
    params.set("search", request.search);
  }
  return `/sessions?${params.toString()}`;
}

export function applyConsoleSessionPage(state, request, payload) {
  const slot = currentRequest(state, request);
  if (!slot) {
    return false;
  }
  const items = Array.isArray(payload?.items)
    ? payload.items.filter(validSession)
    : [];
  if (slot.refresh) {
    // 对账期间保留完整旧列表。首批 200 条若替换当前 DOM，浏览器会夹紧深处的滚动位置。
    const { pages, changes } = slot.refresh;
    for (const item of items) {
      pages.set(item.id, reconcileConsoleSessionSnapshot(pages.get(item.id), item));
    }
    if (payload?.hasMore !== true) {
      for (const [id, item] of changes) {
        if (item) pages.set(id, reconcileConsoleSessionSnapshot(pages.get(id), item));
        else pages.delete(id);
      }
      slot.items = mergePageItems(slot.items, [...pages.values()], { reset: true });
      slot.refresh = null;
    }
  } else {
    slot.items = mergePageItems(slot.items, items, { reset: request.reset });
  }
  slot.nextCursor = typeof payload?.nextCursor === "string" && payload.nextCursor
    ? payload.nextCursor
    : null;
  slot.hasMore = payload?.hasMore === true;
  slot.summary = payload?.summary && typeof payload.summary === "object"
    ? { ...emptySummary(), ...payload.summary }
    : slot.summary;
  slot.loading = false;
  slot.initialized = true;
  slot.error = "";
  return true;
}

export function removeConsolePaginatedSession(state, sessionId) {
  const id = String(sessionId || "").trim();
  if (!id) {
    return false;
  }
  state.active.refresh?.changes.set(id, null);
  state.hidden.refresh?.changes.set(id, null);
  const active = removeSessionFromSlot(state.active, id);
  const hidden = removeSessionFromSlot(state.hidden, id);
  return Boolean(active || hidden);
}

export function failConsoleSessionPage(state, request, error) {
  const slot = currentRequest(state, request);
  if (!slot) {
    return false;
  }
  if (slot.refresh) {
    slot.refresh = null;
    slot.reloadAll = true;
  }
  slot.loading = false;
  slot.error = error instanceof Error ? error.message : String(error || t("加载失败"));
  return true;
}

function removeSessionFromSlot(slot, sessionId) {
  const index = slot.items.findIndex((item) => item?.id === sessionId);
  if (index < 0) {
    return null;
  }
  const [removed] = slot.items.splice(index, 1);
  return removed || null;
}

function prependSession(slot, session) {
  removeSessionFromSlot(slot, session.id);
  slot.items.unshift(session);
}

export function applyConsolePaginatedSessionUpdates(state, updates) {
  let changed = false;
  let requiresRefresh = false;
  for (const update of Array.isArray(updates) ? updates : []) {
    if (!validSession(update)) {
      continue;
    }
    const activeCurrent = removeSessionFromSlot(state.active, update.id);
    const hiddenCurrent = removeSessionFromSlot(state.hidden, update.id);
    const current = activeCurrent || hiddenCurrent;
    const next = reconcileConsoleSessionSnapshot(current, update);
    const matches = consoleSessionMatchesSearch(next, state.search);
    const hidden = hiddenSession(next);
    // 新快照不能覆盖分页期间的恢复、隐藏和新会话。
    state.active.refresh?.changes.set(update.id, matches && !hidden ? next : null);
    state.hidden.refresh?.changes.set(update.id, matches && hidden ? next : null);
    if (matches) {
      prependSession(hidden ? state.hidden : state.active, next);
    }
    changed = true;
    if (!current
      || Boolean(activeCurrent) !== !hiddenSession(next)
      || !matches) {
      requiresRefresh = true;
    }
  }
  return { changed, requiresRefresh };
}

export function projectConsolePaginatedSessions(state, tabSessions = []) {
  const ordered = [
    ...(Array.isArray(state?.active?.items) ? state.active.items : []),
    ...(Array.isArray(state?.hidden?.items) ? state.hidden.items : []),
  ];
  const next = [];
  const indexes = new Map();
  for (const session of ordered) {
    if (!validSession(session)) {
      continue;
    }
    if (indexes.has(session.id)) {
      const index = indexes.get(session.id);
      next[index] = reconcileConsoleSessionSnapshot(next[index], session);
      continue;
    }
    indexes.set(session.id, next.length);
    next.push(session);
  }
  for (const session of (Array.isArray(tabSessions) ? tabSessions : [])) {
    if (!validSession(session)) {
      continue;
    }
    if (indexes.has(session.id)) {
      const index = indexes.get(session.id);
      next[index] = reconcileConsoleSessionSnapshot(next[index], session);
      continue;
    }
    indexes.set(session.id, next.length);
    next.push(session);
  }
  return next;
}
import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
