export function createAgentTimelineState(options = {}) {
  return {
    itemsById: new Map(),
    entriesById: new Map(),
    order: [],
    loaded: false,
    hasMore: false,
    nextCursor: "",
    snapshotSequence: 0,
    latestSequence: 0,
    maxItems: Math.max(1, Number(options.maxItems) || 2000),
    maxBytes: Math.max(1, Number(options.maxBytes) || 8 * 1024 * 1024),
    sizesById: new Map(),
    retainedBytes: 0,
    trimRevision: 0,
    trimmedLatest: false,
  };
}

export function resetAgentTimelinePage(state, page) {
  // HTTP 请求发出后 WebSocket 仍在推进；仅丢弃快照已覆盖的旧窗口。
  const watermark = finiteSequence(page?.latestSequence ?? page?.snapshotSequence);
  const newer = [...state.itemsById.values()].filter((item) => item.lastSequence > watermark);
  state.itemsById = new Map();
  state.entriesById = new Map();
  state.sizesById = new Map();
  state.retainedBytes = 0;
  state.trimmedLatest = false;
  state.order = [];
  const items = normalizedItems(page?.items);
  for (const item of items) {
    insertNewItem(state, item, "append");
  }
  for (const item of newer) {
    const entry = state.entriesById.get(item.itemId);
    if (entry) updateExistingEntry(state, entry, item);
    else insertNewItem(state, item, "append");
  }
  sortOrder(state);
  applyPageMetadata(state, page);
  trimTimeline(state);
  state.loaded = true;
  return state;
}

export function prependAgentTimelinePage(state, page, options = {}) {
  const prependedIds = [];
  for (const item of normalizedItems(page?.items)) {
    const existing = state.entriesById.get(item.itemId);
    if (existing) {
      updateExistingEntry(state, existing, item);
      continue;
    }
    insertNewItem(state, item, "none");
    prependedIds.push(item.itemId);
  }
  if (prependedIds.length > 0) {
    state.order = [...prependedIds, ...state.order];
  }
  applyPageMetadata(state, page);
  state.loaded = true;
  sortOrder(state);
  if (options.preserveCurrentWindow !== true) {
    trimTimeline(state, true);
  }
  return state;
}

export function mergeLatestAgentTimelinePage(state, page, options = {}) {
  const keepOlder = options.keepOlder === true;
  for (const item of normalizedItems(page?.items)) {
    const existing = state.entriesById.get(item.itemId);
    if (existing) {
      updateExistingEntry(state, existing, item);
    } else {
      insertNewItem(state, item, "append");
    }
  }
  if (keepOlder) {
    // 浏览历史时保留旧游标和完整工作集，但最新条目仍需追加到尾部。
    state.latestSequence = Math.max(
      state.latestSequence,
      finiteSequence(page?.latestSequence ?? page?.snapshotSequence),
    );
    state.loaded = true;
    sortOrder(state);
    return state;
  }
  applyPageMetadata(state, page);
  state.loaded = true;
  sortOrder(state);
  trimTimeline(state);
  return state;
}

export function applyAgentTimelineMessage(state, message, options = {}) {
  if (message?.type !== "session-timeline") {
    return { changed: false, created: 0, updated: 0 };
  }
  let created = 0;
  let updated = 0;
  for (const item of normalizedItems(message.payload?.items)) {
    const existing = state.entriesById.get(item.itemId);
    if (existing) {
      if (updateExistingEntry(state, existing, item, message.timestamp)) updated += 1;
      continue;
    }
    insertNewItem(state, item, "append", message.timestamp);
    created += 1;
  }
  state.latestSequence = Math.max(
    state.latestSequence,
    finiteSequence(message.payload?.sequence),
  );
  if (created > 0) sortOrder(state);
  if (created > 0 && options.keepOlder !== true) trimTimeline(state, false);
  return { changed: created + updated > 0, created, updated };
}

export function agentTimelineEntries(state) {
  return state.order
    .map((itemId) => state.entriesById.get(itemId))
    .filter(Boolean);
}

export function stripAgentTimelineEntries(entries) {
  return (entries || []).filter((entry) => (
    (entry?.message || entry)?.type !== "session-timeline"
  ));
}

export function mergeAgentTimelineEntries(entries, timelineState) {
  const combined = [
    ...stripAgentTimelineEntries(entries),
    ...agentTimelineEntries(timelineState),
  ];
  return combined
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => compareEntries(left, right))
    .map((value) => value.entry);
}

function normalizedItems(items) {
  return (Array.isArray(items) ? items : [])
    .filter((item) => item && typeof item.itemId === "string" && item.itemId)
    .sort((left, right) => (
      finiteSequence(left.firstSequence) - finiteSequence(right.firstSequence)
      || String(left.itemId).localeCompare(String(right.itemId))
    ));
}

function insertNewItem(state, item, placement, fallbackTimestamp = "") {
  const cloned = structuredClone(item);
  const entry = timelineEntry(cloned, fallbackTimestamp);
  state.itemsById.set(cloned.itemId, cloned);
  state.entriesById.set(cloned.itemId, entry);
  accountItem(state, cloned);
  if (placement === "append") {
    state.order.push(cloned.itemId);
  }
}

function updateExistingEntry(state, entry, item, fallbackTimestamp = "") {
  if (finiteSequence(item.lastSequence) < finiteSequence(entry.message.payload.sequence)) return false;
  const cloned = structuredClone(item);
  state.itemsById.set(cloned.itemId, cloned);
  entry.message.timestamp = cloned.createdAt || fallbackTimestamp || entry.message.timestamp;
  entry.message.payload.sequence = finiteSequence(cloned.lastSequence);
  entry.message.payload.items = [cloned];
  accountItem(state, cloned);
  return true;
}

function accountItem(state, item) {
  // 按 UTF-16 上界计量序列化体积；不扫描其他条目，不截断正文。
  const bytes = JSON.stringify(item).length * 2;
  state.retainedBytes += bytes - (state.sizesById.get(item.itemId) || 0);
  state.sizesById.set(item.itemId, bytes);
}

function sortOrder(state) {
  state.order.sort((a, b) => finiteSequence(state.itemsById.get(a)?.firstSequence)
    - finiteSequence(state.itemsById.get(b)?.firstSequence));
}

function trimTimeline(state, keepOlder = false) {
  let count = 0;
  while (state.order.length - count > 1 && (state.order.length - count > state.maxItems
    || state.retainedBytes > state.maxBytes)) {
    const id = state.order[keepOlder ? state.order.length - 1 - count : count];
    state.retainedBytes -= state.sizesById.get(id) || 0;
    state.sizesById.delete(id);
    state.itemsById.delete(id);
    state.entriesById.delete(id);
    count += 1;
  }
  if (count) {
    state.order = keepOlder ? state.order.slice(0, -count) : state.order.slice(count);
    state.trimRevision += 1;
    if (keepOlder) state.trimmedLatest = true;
    else markEarlierBoundary(state);
  }
}

// 展示层还有传统事件；两者合并裁剪后同步释放被移出窗口的时间线引用。
export function retainAgentTimelineEntries(state, entries) {
  const first = state.order[0];
  const retained = new Set((entries || []).filter((entry) => entry?.message?.type === "session-timeline")
    .map((entry) => entry.message.payload?.items?.[0]?.itemId));
  for (const id of state.order) {
    if (retained.has(id)) continue;
    state.retainedBytes -= state.sizesById.get(id) || 0;
    state.sizesById.delete(id);
    state.itemsById.delete(id);
    state.entriesById.delete(id);
  }
  state.order = state.order.filter((id) => retained.has(id));
  if (first && first !== state.order[0]) markEarlierBoundary(state);
}

function markEarlierBoundary(state) {
  const sequence = state.itemsById.get(state.order[0])?.firstSequence;
  if (sequence > 1) {
    state.hasMore = true;
    state.nextCursor = `before:${sequence}`;
  }
}

function timelineEntry(item, fallbackTimestamp) {
  return {
    message: {
      type: "session-timeline",
      sessionId: item.sessionId || "",
      timestamp: item.createdAt || fallbackTimestamp || "",
      payload: {
        sessionId: item.sessionId || "",
        sequence: finiteSequence(item.lastSequence),
        items: [item],
      },
    },
  };
}

function applyPageMetadata(state, page) {
  state.hasMore = page?.hasMore === true && Boolean(String(page?.nextCursor || "").trim());
  state.nextCursor = state.hasMore ? String(page.nextCursor).trim() : "";
  state.snapshotSequence = finiteSequence(page?.snapshotSequence);
  state.latestSequence = Math.max(
    state.latestSequence,
    finiteSequence(page?.latestSequence),
  );
}

function compareEntries(left, right) {
  const leftMessage = left.entry?.message || left.entry;
  const rightMessage = right.entry?.message || right.entry;
  const leftSequence = timelineSequence(leftMessage);
  const rightSequence = timelineSequence(rightMessage);
  // 两个 timeline 条目之间按 firstSequence 排序（确定性，避免时间戳精度导致排序不稳定）。
  if (leftSequence > 0 && rightSequence > 0) {
    return leftSequence - rightSequence || left.index - right.index;
  }
  const leftTime = Date.parse(leftMessage?.timestamp || "");
  const rightTime = Date.parse(rightMessage?.timestamp || "");
  if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
    return leftTime - rightTime;
  }
  if (Number.isFinite(leftTime) !== Number.isFinite(rightTime)) {
    return Number.isFinite(leftTime) ? -1 : 1;
  }
  return leftSequence - rightSequence || left.index - right.index;
}

function timelineSequence(message) {
  if (message?.type !== "session-timeline") {
    return 0;
  }
  return finiteSequence(message.payload?.items?.[0]?.firstSequence);
}

function finiteSequence(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
}
