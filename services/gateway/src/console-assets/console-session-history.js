import {
  mergeSessionEventEntries,
  sessionEventMessageKey,
} from "./console-utils.js?v=console-history-event-merge-20260928-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126-acp-context-snapshot-20261130";


export const SESSION_OLDER_EVENT_FETCH_LIMIT = 400;
export const SESSION_EVENT_WINDOW_LIMIT = 2000;
export const SESSION_HISTORY_TOP_THRESHOLD_PX = 160;
export const SESSION_HISTORY_REALTIME_DEDUPE_WINDOW = 500;
export const SESSION_HISTORY_AUTO_CHAIN_PAGE_LIMIT = 5;
export const SESSION_HISTORY_SCROLL_COOLDOWN_MS = 300;

/**
 * 压缩事件窗口：同一个 itemId 的连续 outputDelta / agentMessage delta
 * 合并为一条（chunk 拼接），大幅缩减条目数，让 2000 条窗口能容纳更多有意义的内容。
 * 仅对已落盘的历史事件安全；实时流式事件不经过此路径。
 */
const COMPACTABLE_EVENT_TYPES = new Set([
  "item/commandExecution/outputDelta",
  "item/agentMessage/delta",
]);

function compactSessionEvents(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return entries;
  }
  const result = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const message = entry?.message;
    const payload = message?.payload;
    const eventType = payload?.eventType || "";
    if (message?.type !== "session-output" || !COMPACTABLE_EVENT_TYPES.has(eventType)) {
      result.push(entry);
      continue;
    }
    const itemId = payload?.jsonPayload?.itemId || "";
    if (!itemId) {
      result.push(entry);
      continue;
    }
    // 向前扫描同 itemId + 同 eventType 的连续 delta，拼接 chunk。
    const chunks = [payload.chunk || payload.jsonPayload?.delta || ""];
    let last = i;
    while (last + 1 < entries.length) {
      const next = entries[last + 1];
      const nm = next?.message;
      const np = nm?.payload;
      if (
        nm?.type !== "session-output"
        || (np?.eventType || "") !== eventType
        || (np?.jsonPayload?.itemId || "") !== itemId
      ) {
        break;
      }
      chunks.push(np.chunk || np.jsonPayload?.delta || "");
      last += 1;
    }
    if (last === i) {
      // 无连续同类，直接保留。
      result.push(entry);
      continue;
    }
    // 合并为一条：保留最后一条的 timestamp，拼接所有 chunk。
    const lastEntry = entries[last];
    const mergedChunk = chunks.join("");
    result.push({
      message: {
        ...lastEntry.message,
        payload: {
          ...lastEntry.message.payload,
          chunk: mergedChunk,
          jsonPayload: {
            ...(lastEntry.message.payload.jsonPayload || {}),
            delta: mergedChunk,
          },
        },
      },
    });
    i = last; // 跳过已合并的条目
  }
  return result;
}

export function mergeOlderSessionEvents(currentEntries, olderEntries, options = {}) {
  const merged = compactSessionEvents(
    mergeSessionEventEntries(olderEntries || [], currentEntries || []),
  );
  return {
    events: merged,
    trimmedLatest: false,
  };
}

/**
 * 历史模式中的实时/后台数据只能追加或更新当前工作集，不能重新套用 latest 窗口上限。
 * 回到底部只恢复实时跟随；已加载历史在关闭或淘汰 Tab 后释放。
 */
export function mergeHistorySessionEvents(currentEntries, incomingEntries) {
  return {
    events: compactSessionEvents(
      mergeSessionEventEntries(currentEntries || [], incomingEntries || []),
    ),
  };
}

/**
 * 历史模式保留的工作集可能超过 latest 上限，实时单事件不能每次重扫整份历史。
 * Gateway 已按连接保留 500 条去重窗口；Console 同步检查尾部窗口，覆盖快照与
 * WebSocket 的交叠竞态，然后原地追加，避免复制和 stringify 全部历史事件。
 */
export function appendHistorySessionEvent(currentEntries, incomingEntry, options = {}) {
  const events = Array.isArray(currentEntries) ? currentEntries : [];
  if (!incomingEntry) {
    return { events, appended: false };
  }
  const key = sessionEventMessageKey(incomingEntry);
  const dedupeWindow = Math.max(
    1,
    Number(options.dedupeWindow) || SESSION_HISTORY_REALTIME_DEDUPE_WINDOW,
  );
  if (key) {
    const firstIndex = Math.max(0, events.length - dedupeWindow);
    for (let index = events.length - 1; index >= firstIndex; index -= 1) {
      if (sessionEventMessageKey(events[index]) === key) {
        return { events, appended: false };
      }
    }
  }
  events.push(incomingEntry);
  return { events, appended: true };
}

export function mergeLatestSessionEvents(currentEntries, latestEntries, options = {}) {
  const maxEntries = Math.max(1, Number(options.maxEntries) || SESSION_EVENT_WINDOW_LIMIT);
  const merged = compactSessionEvents(
    mergeSessionEventEntries(currentEntries || [], latestEntries || []),
  );
  const trimmedOlder = merged.length > maxEntries;
  return {
    events: trimmedOlder ? merged.slice(-maxEntries) : merged,
    trimmedOlder,
  };
}

export function limitLatestSessionEvents(entries, options = {}) {
  const maxEntries = Math.max(1, Number(options.maxEntries) || SESSION_EVENT_WINDOW_LIMIT);
  const source = compactSessionEvents(Array.isArray(entries) ? entries : []);
  const trimmedOlder = source.length > maxEntries;
  return {
    events: trimmedOlder ? source.slice(-maxEntries) : source,
    trimmedOlder,
  };
}

export function olderSessionPageState(currentCursorValue, payload) {
  const currentCursor = String(currentCursorValue || "").trim();
  const nextBefore = String(payload?.nextBefore || "").trim();
  const hasMore = payload?.hasMore === true
    && nextBefore.length > 0
    && nextBefore !== currentCursor;
  return {
    hasMore,
    nextBefore: hasMore ? nextBefore : "",
  };
}

export function compensatedHistoryScrollTop(before, afterScrollHeightValue) {
  const scrollTop = Math.max(0, Number(before?.scrollTop) || 0);
  const beforeScrollHeight = Math.max(0, Number(before?.scrollHeight) || 0);
  const afterScrollHeight = Math.max(0, Number(afterScrollHeightValue) || 0);
  return Math.max(0, scrollTop + afterScrollHeight - beforeScrollHeight);
}

/**
 * 自动续页只在当前 Tab 仍活跃、用户仍停留在顶部且本批未达到上限时继续。
 * 每批最多 5 页，每页最多 400 条传统事件，避免长 delta 历史形成无界请求链。
 */
export function shouldContinueSessionHistoryBatch(options = {}) {
  const loadedPages = Math.max(0, Number(options.loadedPages) || 0);
  const scrollTop = Math.max(0, Number(options.scrollTop) || 0);
  return options.active === true
    && options.hasMore === true
    && options.hasCursor === true
    && loadedPages < SESSION_HISTORY_AUTO_CHAIN_PAGE_LIMIT
    && scrollTop <= SESSION_HISTORY_TOP_THRESHOLD_PX;
}
