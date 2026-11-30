import { createSessionFileTreeState } from "./console-file-tree.js";
import { createAgentTimelineState } from "./console-agent-timeline-state.js?v=console-session-history-live-20260928-schedule-recovery-20261020";
import { createSessionChangesWorkbenchState } from "./console-session-changes.js?v=console-session-diff-20260910-schedule-recovery-20261020";
import { createSessionCreateDraft } from "./console-session-create-draft.js?v=create-draft-20261029-context-create-20261029";

export const CREATE_DRAFT_TAB_ID = "__create_session_draft__";
export const SESSION_TABS_KEY = "rcodexConsoleSessionTabs";

const PROTECTED_SESSION_STATUSES = new Set([
  "starting",
  "running",
  "pending",
  "waiting-approval",
  "waiting_approval",
  "waiting_input",
]);

function normalizedSessionId(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function isCreateDraftTab(tab) {
  return Boolean(tab && (tab.kind === "draft" || tab.id === CREATE_DRAFT_TAB_ID));
}

function emptySessionTab(session, now) {
  return {
    kind: session ? "session" : "draft",
    id: session?.id || CREATE_DRAFT_TAB_ID,
    session: session ? { ...session } : null,
    lastActiveAt: now,
    loaded: false,
    loading: false,
    requestGeneration: 0,
    events: [],
    agentTimeline: createAgentTimelineState(),
    agentContentDisplays: new Map(),
    hasMoreOlderEvents: false,
    nextBefore: "",
    loadingOlderEvents: false,
    olderEventsError: "",
    trimmedLatestEvents: false,
    historyMode: false,
    planSnapshot: null,
    planCollapsed: true,
    subagentSnapshot: null,
    agentCollapsed: true,
    agentExpandedId: "",
    summary: null,
    overview: null,
    changes: null,
    turnFileCounts: Object.create(null),
    turnFileChanges: Object.create(null),
    expandedTurnFileLists: new Set(),
    approvals: [],
    inputRequests: [],
    tokenUsage: null,
    messageFilter: "all",
    messageSearch: "",
    messageSearchOpen: false,
    messageSearchCurrentKey: "",
    expandedEventIds: new Set(),
    collapsedEventIds: new Set(),
    expandedStageIds: new Set(),
    collapsedStageIds: new Set(),
    draft: "",
    scrollTop: 0,
    scrollHeight: 0,
    unreadCount: 0,
    fileTree: createSessionFileTreeState(),
    fileSearch: "",
    fileSearchResults: [],
    fileSearchLoading: false,
    fileSearchError: "",
    fileLineWrapping: false,
    fileDownloadLoading: false,
    fileDownloadProgress: null,
    fileLoading: false,
    fileError: "",
    fileRequestId: 0,
    filePreview: null,
    filePreviewLoading: false,
    filePreviewError: "",
    filePreviewRequestId: 0,
    filePreviewUrl: "",
    sidePanel: session ? "details" : null,
    diffDialog: {
      open: false,
      filePath: "",
      content: "",
      cursor: 0,
      nextCursor: null,
      loading: false,
      error: "",
    },
    changesWorkbench: createSessionChangesWorkbenchState(),
    pendingAttachments: [],
    imageFeedback: null,
    pendingWorkspaceFileRefs: [],
    socket: null,
    reconnect: null,
    refreshTimer: 0,
    overviewRefreshTimer: 0,
    overviewRequestGeneration: 0,
    connectionStatus: "idle",
  };
}

function preferenceFromStorage(storage) {
  try {
    const raw = storage?.getItem?.(SESSION_TABS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || !Array.isArray(parsed.order)) {
      return { order: [], activeId: "" };
    }
    const seen = new Set();
    const order = parsed.order
      .map(normalizedSessionId)
      .filter((id) => {
        if (!id || id === CREATE_DRAFT_TAB_ID || seen.has(id)) {
          return false;
        }
        seen.add(id);
        return true;
      });
    const activeId = normalizedSessionId(parsed.activeId);
    return {
      order,
      activeId: order.includes(activeId) ? activeId : (order[0] || ""),
      closedDetails: new Set(Array.isArray(parsed.closedDetails) ? parsed.closedDetails.filter(id => seen.has(id)) : []),
    };
  } catch {
    return { order: [], activeId: "" };
  }
}

export function createSessionTabsState(storage) {
  const preference = preferenceFromStorage(storage);
  const byId = new Map();
  preference.order.forEach((id, index) => {
    const tab = emptySessionTab({ id, status: "" }, index);
    if (preference.closedDetails?.has(id)) tab.sidePanel = null;
    byId.set(id, tab);
  });
  return {
    order: preference.order,
    activeId: preference.activeId,
    byId,
  };
}

export function shouldMaskInitialSessionRestore(tabs, restorePending) {
  if (!restorePending) {
    return false;
  }
  const activeId = normalizedSessionId(tabs?.activeId);
  const activeTab = activeId ? tabs?.byId?.get?.(activeId) : null;
  return Boolean(activeTab && !isCreateDraftTab(activeTab));
}

export function sessionTabPreferenceValue(tabs) {
  // 标签数量不设限，用 Set 线性去重，避免大量标签保存时反复扫描数组。
  const seen = new Set();
  const order = tabs.order.map(normalizedSessionId).filter((id) => {
    if (!id || id === CREATE_DRAFT_TAB_ID || seen.has(id)
      || !tabs.byId.has(id) || isCreateDraftTab(tabs.byId.get(id))) return false;
    seen.add(id);
    return true;
  });
  // 只恢复明确收起的选择；刷新不自动读取上次打开的 Git 或目录。
  const closedDetails = order.filter(id => tabs.byId.get(id)?.sidePanel === null);
  return {
    order,
    activeId: order.includes(tabs.activeId) ? tabs.activeId : (order[0] || ""),
    ...(closedDetails.length ? { closedDetails } : {}),
  };
}

export function saveSessionTabPreference(storage, tabs) {
  try {
    storage?.setItem?.(SESSION_TABS_KEY, JSON.stringify(sessionTabPreferenceValue(tabs)));
  } catch {
    // 隐私模式或存储空间不足时只影响刷新恢复，不影响当前页面。
  }
}

export function openSessionTab(tabs, inputSession, now = Date.now(), options = {}) {
  const id = normalizedSessionId(inputSession?.id);
  if (!id || id === CREATE_DRAFT_TAB_ID) {
    return { ok: false, reason: "invalid" };
  }
  const session = { ...inputSession, id };
  const existing = tabs.byId.get(id);
  if (existing) {
    if (isCreateDraftTab(existing)) return { ok: false, reason: "invalid" };
    existing.kind = "session";
    existing.session = { ...existing.session, ...session };
    existing.lastActiveAt = now;
    tabs.activeId = id;
    return { ok: true, created: false, tab: existing, evictedId: "", evictedTab: null };
  }

  const tab = emptySessionTab(session, now);
  tabs.byId.set(id, tab);
  tabs.order.push(id);
  tabs.activeId = id;
  return { ok: true, created: true, tab, evictedId: "", evictedTab: null };
}

export function openCreateDraftTab(tabs, now = Date.now()) {
  const existing = tabs.byId.get(CREATE_DRAFT_TAB_ID);
  if (existing) {
    existing.lastActiveAt = now;
    tabs.activeId = existing.id;
    return { ok: true, created: false, tab: existing, evictedId: "", evictedTab: null };
  }
  // 只复用清理所需的空字段，不构造虚假会话，也不触发详情加载或连接。
  const tab = emptySessionTab(null, now);
  tab.loaded = true;
  tab.createDraft = createSessionCreateDraft();
  tabs.byId.set(tab.id, tab);
  tabs.order.push(tab.id);
  tabs.activeId = tab.id;
  return { ok: true, created: true, tab, evictedId: "", evictedTab: null };
}

export function replaceCreateDraftTab(tabs, draftTab, inputSession, now = Date.now()) {
  const index = tabs.order.indexOf(CREATE_DRAFT_TAB_ID);
  // 固定 ID 会复用；必须核对对象身份，防止已关闭请求覆盖后来重新打开的草稿。
  if (!isCreateDraftTab(draftTab) || index < 0
    || tabs.byId.get(CREATE_DRAFT_TAB_ID) !== draftTab) {
    return { ok: false, reason: "stale" };
  }
  const id = normalizedSessionId(inputSession?.id);
  if (!id || id === CREATE_DRAFT_TAB_ID) return { ok: false, reason: "invalid" };
  const existing = tabs.byId.get(id);
  if (isCreateDraftTab(existing)) return { ok: false, reason: "invalid" };
  const session = { ...inputSession, id };
  const tab = existing || emptySessionTab(session, now);
  tab.kind = "session";
  tab.session = { ...tab.session, ...session };
  const wasActive = tabs.activeId === CREATE_DRAFT_TAB_ID;
  if (!existing || wasActive) tab.lastActiveAt = now;
  // 移除其他同 ID 标签后在草稿位置替换；已有会话保留消息、连接和输入草稿。
  tabs.order = tabs.order.filter((tabId) => tabId !== id);
  const draftIndex = tabs.order.indexOf(CREATE_DRAFT_TAB_ID);
  tabs.order[draftIndex] = id;
  tabs.byId.delete(CREATE_DRAFT_TAB_ID);
  tabs.byId.set(id, tab);
  if (wasActive) tabs.activeId = id;
  return { ok: true, created: !existing, tab, evictedId: "", evictedTab: null };
}

export function closeSessionTab(tabs, sessionId) {
  const id = normalizedSessionId(sessionId);
  const index = tabs.order.indexOf(id);
  const tab = tabs.byId.get(id) || null;
  if (index < 0) {
    return { closed: false, tab: null, nextActiveId: tabs.activeId || "" };
  }

  tabs.order.splice(index, 1);
  tabs.byId.delete(id);
  if (tabs.activeId === id) {
    tabs.activeId = tabs.order[index] || tabs.order[index - 1] || "";
  }
  return { closed: true, tab, nextActiveId: tabs.activeId };
}

export function isProtectedSessionTab(tab) {
  return isCreateDraftTab(tab) || PROTECTED_SESSION_STATUSES.has(tab?.session?.status);
}
