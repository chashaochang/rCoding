export const CONSOLE_SUMMARY_REFRESH_INTERVAL_MS = 5000;
export const MAX_CONSOLE_EVENT_KEYS = 500;

function validSession(item) {
  return item && typeof item.id === "string" && item.id.trim();
}

export function mergeConsoleSessionUpdates(currentSessions, updates) {
  const nextById = new Map();
  const existingIds = [];
  const seenExistingIds = new Set();
  for (const session of Array.isArray(currentSessions) ? currentSessions : []) {
    if (!validSession(session)) {
      continue;
    }
    // 历史异常重复 ID 保留首次位置，但字段沿用最后一个当前对象。
    if (!seenExistingIds.has(session.id)) {
      seenExistingIds.add(session.id);
      existingIds.push(session.id);
    }
    nextById.set(session.id, session);
  }

  const newIds = [];
  for (const update of Array.isArray(updates) ? updates : []) {
    if (!validSession(update)) {
      continue;
    }
    if (!nextById.has(update.id)) {
      newIds.push(update.id);
    }
    nextById.set(update.id, {
      ...(nextById.get(update.id) || {}),
      ...update,
    });
  }
  return [...newIds, ...existingIds]
    .map((id) => nextById.get(id));
}

export function mergeConsoleEventNotices(seenKeys, events, maxKeys = MAX_CONSOLE_EVENT_KEYS) {
  const nextEvents = [];
  for (const event of Array.isArray(events) ? events : []) {
    const key = typeof event?.key === "string" ? event.key.trim() : "";
    if (!key || seenKeys.has(key)) {
      continue;
    }
    seenKeys.add(key);
    nextEvents.push(event);
  }
  const overflow = Math.max(0, seenKeys.size - Math.max(1, maxKeys));
  if (overflow > 0) {
    const iterator = seenKeys.values();
    for (let index = 0; index < overflow; index += 1) {
      const oldest = iterator.next();
      if (!oldest.done) {
        seenKeys.delete(oldest.value);
      }
    }
  }
  return nextEvents;
}

export function applyConsoleSessionsUpdate(input, payload) {
  const previousRevision = Math.max(0, Math.trunc(input.revision || 0));
  const revision = Math.max(0, Math.trunc(payload?.revision || 0));
  const revisionGap = previousRevision > 0 && revision !== previousRevision + 1;
  return {
    sessions: mergeConsoleSessionUpdates(input.sessions, payload?.sessions),
    revision: revision || previousRevision,
    events: mergeConsoleEventNotices(input.seenEventKeys, payload?.events),
    requiresReconcile: Boolean(payload?.requiresReconcile) || revision <= 0 || revisionGap,
  };
}

export function shouldRefreshConsoleSummary(input) {
  if (!input.dirty || input.view === "sessions") {
    return false;
  }
  if (input.force) {
    return true;
  }
  const elapsed = Math.max(0, Number(input.now || 0) - Number(input.lastRefreshAt || 0));
  return elapsed >= CONSOLE_SUMMARY_REFRESH_INTERVAL_MS;
}

export function consoleSummaryRefreshDelay(input) {
  if (!input.dirty || input.view === "sessions") {
    return null;
  }
  if (input.force) {
    return 0;
  }
  const elapsed = Math.max(0, Number(input.now || 0) - Number(input.lastRefreshAt || 0));
  return Math.max(0, CONSOLE_SUMMARY_REFRESH_INTERVAL_MS - elapsed);
}
