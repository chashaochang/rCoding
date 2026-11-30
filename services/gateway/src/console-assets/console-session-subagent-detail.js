export const SUBAGENT_DETAIL_FETCH_LIMIT = 120;
export const SUBAGENT_DETAIL_EVENT_LIMIT = 500;
export const SUBAGENT_DETAIL_BYTE_LIMIT = 2 * 1024 * 1024;

function eventMessage(entry) {
  return entry?.message || entry || null;
}

function eventKey(entry) {
  const message = eventMessage(entry);
  if (!message) {
    return "";
  }
  return [
    message.type || "",
    message.sessionId || "",
    message.timestamp || "",
    JSON.stringify(message.payload || {}),
  ].join("\u0000");
}

function eventTimestamp(entry) {
  const value = Date.parse(String(eventMessage(entry)?.timestamp || ""));
  return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
}

function estimateEventBytes(entry) {
  try {
    const source = JSON.stringify(entry);
    if (typeof TextEncoder === "function") {
      return new TextEncoder().encode(source).length;
    }
    return source.length * 2;
  } catch {
    return 256;
  }
}

export function normalizeSubagentDetailEntry(entry) {
  const message = eventMessage(entry);
  if (!message || message.type !== "session-subagent-output") {
    return entry;
  }
  const normalizedMessage = { ...message, type: "session-output" };
  return entry?.message
    ? { ...entry, message: normalizedMessage }
    : { message: normalizedMessage };
}

export function isSubagentDetailEventFor(message, sessionId, threadId) {
  return message?.type === "session-subagent-output"
    && String(message.sessionId || "") === String(sessionId || "")
    && String(message.payload?.threadId || "") === String(threadId || "");
}

export function mergeSubagentDetailEvents(earlierEntries, laterEntries, options = {}) {
  const maxEvents = Math.max(1, Number(options.maxEvents) || SUBAGENT_DETAIL_EVENT_LIMIT);
  const maxBytes = Math.max(1, Number(options.maxBytes) || SUBAGENT_DETAIL_BYTE_LIMIT);
  const retention = options.retention === "earliest" ? "earliest" : "latest";
  const merged = [];
  const seen = new Set();
  let order = 0;

  for (const entry of [...(earlierEntries || []), ...(laterEntries || [])]) {
    const normalized = normalizeSubagentDetailEntry(entry);
    const key = eventKey(normalized);
    if (key && seen.has(key)) {
      continue;
    }
    if (key) {
      seen.add(key);
    }
    merged.push({ entry: normalized, order, timestamp: eventTimestamp(normalized) });
    order += 1;
  }

  // 历史页与实时消息可能并发返回，按服务端时间稳定排序，避免结论插到过程之前。
  merged.sort((left, right) => left.timestamp - right.timestamp || left.order - right.order);
  const result = merged.map((item) => item.entry);
  const sizes = result.map(estimateEventBytes);
  let totalBytes = sizes.reduce((sum, size) => sum + size, 0);
  let start = 0;
  let end = result.length;
  while (
    end > start
    && (end - start > maxEvents || totalBytes > maxBytes)
  ) {
    if (retention === "earliest") {
      end -= 1;
      totalBytes -= sizes[end];
    } else {
      totalBytes -= sizes[start];
      start += 1;
    }
  }
  return result.slice(start, end);
}
