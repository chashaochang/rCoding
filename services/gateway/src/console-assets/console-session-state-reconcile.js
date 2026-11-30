const TERMINAL_SESSION_STATUSES = new Set([
  "completed",
  "failed",
  "cancelled",
]);

const ACTIVE_SESSION_STATUSES = new Set([
  "starting",
  "running",
  "waiting-approval",
]);

function normalizedStatus(session) {
  return String(session?.status || "").trim().toLowerCase();
}

function timestampMs(value) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function isClearlyNewTurn(current, incoming) {
  const incomingTurnId = String(incoming?.activeTurnId || "").trim();
  if (!incomingTurnId) {
    return false;
  }

  const currentTurnId = String(current?.activeTurnId || "").trim();
  if (currentTurnId && currentTurnId !== incomingTurnId) {
    return true;
  }

  const incomingStartedAt = timestampMs(incoming?.lastTurnStartedAt);
  const currentFinishedAt = timestampMs(
    current?.lastTurnFinishedAt || current?.finishedAt,
  );
  return incomingStartedAt !== null
    && currentFinishedAt !== null
    && incomingStartedAt >= currentFinishedAt;
}

function normalizeRuntimeConfigSnapshot(session) {
  if (typeof session.command !== "string"
    || !Array.isArray(session.args)
    || typeof session.prompt !== "string") {
    return session;
  }
  // Gateway 完整快照会省略 undefined；这里的缺字段表示覆盖已清除。
  // 内部投影和局部状态更新没有完整会话字段，仍保留原有合并语义。
  return {
    ...session,
    modelOverride: session.modelOverride ?? null,
    reasoningEffort: session.reasoningEffort ?? null,
    serviceTier: session.serviceTier ?? null,
  };
}

export function reconcileConsoleSessionSnapshot(current, incoming) {
  if (!incoming || typeof incoming !== "object") {
    return current;
  }
  incoming = normalizeRuntimeConfigSnapshot(incoming);
  if (!current || typeof current !== "object" || current.id !== incoming.id) {
    return incoming;
  }

  const currentUpdatedAt = timestampMs(current.lastUpdatedAt);
  const incomingUpdatedAt = timestampMs(incoming.lastUpdatedAt);
  if (currentUpdatedAt !== null
    && incomingUpdatedAt !== null
    && incomingUpdatedAt < currentUpdatedAt) {
    return current;
  }

  const next = { ...current, ...incoming };
  if (TERMINAL_SESSION_STATUSES.has(normalizedStatus(current))
    && ACTIVE_SESSION_STATUSES.has(normalizedStatus(next))
    && !isClearlyNewTurn(current, incoming)) {
    // 终态通常已经清除 activeTurnId；旧运行态晚到时，必须由新的轮次坐标
    // 证明这是一次真实续聊，不能仅凭状态字段把页面重新推回“进行中”。
    return current;
  }

  return next;
}
