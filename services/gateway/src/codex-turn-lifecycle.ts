import type { RemoteSession } from "./session.js";

export function normalizeCodexTurnTimestamp(value: unknown): string | undefined {
  const milliseconds = typeof value === "number"
    ? value < 1e12 ? value * 1000 : value
    : typeof value === "string" && value.trim() ? Date.parse(value) : NaN;
  const date = new Date(milliseconds);
  return Number.isFinite(milliseconds) && milliseconds > 0
    && Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export function isObsoleteCodexTurnStart(
  session: RemoteSession,
  turnId: string,
  startedAt: string | undefined,
): boolean {
  if (session.lastCompletedTurnId === turnId) {
    return true;
  }
  if (!startedAt || session.activeTurnId === turnId) {
    return false;
  }
  const boundary = session.activeTurnId
    ? session.lastTurnStartedAt
    : session.lastTurnFinishedAt ?? session.finishedAt;
  // Codex 的轮次时间可能只有秒精度，同秒续轮不能被毫秒终态误判为旧事件。
  return Date.parse(startedAt) + 999 < Date.parse(boundary ?? "");
}

export function markCodexTurnStarted(
  session: RemoteSession,
  turnId: string,
  startedAt: string | undefined,
  observedAt: string,
): RemoteSession {
  const previousFinished = Date.parse(
    session.lastTurnFinishedAt ?? session.finishedAt ?? "",
  );
  const currentStarted = Date.parse(session.lastTurnStartedAt ?? "");
  if (session.activeTurnId === turnId
    && (session.status === "running" || session.status === "waiting-approval")
    && !session.finishedAt && Number.isFinite(currentStarted)
    && (!Number.isFinite(previousFinished) || currentStarted >= previousFinished)) {
    return session;
  }
  // 新轮次的开始时间不得早于已广播的上一轮终态，兼容客户端旧快照保护。
  const startMilliseconds = Math.max(
    Date.parse(startedAt ?? observedAt),
    Number.isFinite(previousFinished) ? previousFinished : 0,
  );
  return {
    ...session,
    status: "running",
    activeTurnId: turnId,
    pendingReconciliationTurnId: undefined,
    lastTurnStartedAt: new Date(startMilliseconds).toISOString(),
    finishedAt: undefined,
    exitCode: undefined,
    lastUpdatedAt: observedAt,
  };
}
