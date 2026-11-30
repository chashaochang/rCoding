import type { SessionSubagent, SessionSubagentsUpdatedPayload } from "./protocol.js";

export function isTerminalSubagentStatus(status: SessionSubagent["status"]): boolean {
  return status === "completed" || status === "failed";
}

/** SDK 累计快照只接受非负安全整数；不把缺失、字符串或非法值当成 0。 */
export function normalizeSubagentToolCallCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function toolActivityTime(value: string | undefined): string | undefined {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined;
}

function comparable(agent: SessionSubagent): string {
  // 活动时间与状态观察时间分开；相同的后台刷新结果无需再次广播。
  return JSON.stringify({ ...agent, revision: undefined, updatedAt: undefined });
}

export function mergeSessionSubagentPayload(
  previous: SessionSubagentsUpdatedPayload | undefined,
  next: SessionSubagentsUpdatedPayload,
  limit: number,
): SessionSubagentsUpdatedPayload {
  const byId = new Map<string, SessionSubagent>();
  if (previous?.sessionId === next.sessionId) {
    for (const agent of previous.agents) byId.set(agent.id, agent);
  }
  for (const agent of next.agents) {
    const existing = byId.get(agent.id);
    if (existing && Date.parse(agent.updatedAt) < Date.parse(existing.updatedAt)) continue;
    const restarted = existing
      && (isTerminalSubagentStatus(existing.status) || existing.status === "interrupted")
      && (agent.status === "running" || agent.status === "waitingApproval");
    const newRun = restarted || !!existing && (
      (!!agent.threadId && agent.threadId !== existing.threadId)
      || (!!agent.turnId && agent.turnId !== existing.turnId)
    );
    // 子 turn 变化或终态恢复不代表父线程重新发起；父锚只随线程或明确的新发起重绑。
    const rebindOrigin = !!existing && (
      (!!agent.threadId && agent.threadId !== existing.threadId)
      || (!!agent.parentTurnId && !!existing.parentTurnId && agent.parentTurnId !== existing.parentTurnId)
      || (!!agent.originToolCallId && !!existing.originToolCallId && agent.originToolCallId !== existing.originToolCallId)
    );
    const previousCount = newRun ? undefined : normalizeSubagentToolCallCount(existing?.toolCallCount);
    const incomingCount = normalizeSubagentToolCallCount(agent.toolCallCount);
    const previousToolAt = newRun ? undefined : toolActivityTime(existing?.lastToolActivityAt);
    const incomingToolAt = toolActivityTime(agent.lastToolActivityAt);
    const merged: SessionSubagent = {
      ...existing,
      ...agent,
      parentTurnId: agent.parentTurnId || (rebindOrigin ? undefined : existing?.parentTurnId),
      originToolCallId: agent.originToolCallId || (rebindOrigin ? undefined : existing?.originToolCallId),
      name: agent.name || existing?.name || `Agent ${agent.id.slice(0, 6)}`,
      // 累计值不是增量；缺失观测保留同 run 已知值，新 run 不继承旧指标。
      toolCallCount: incomingCount === undefined ? previousCount
        : previousCount === undefined ? incomingCount : Math.max(previousCount, incomingCount),
      lastToolActivityAt: incomingToolAt === undefined ? previousToolAt
        : previousToolAt === undefined || Date.parse(incomingToolAt) > Date.parse(previousToolAt)
          ? incomingToolAt : previousToolAt,
      ...(restarted ? { result: undefined, error: undefined } : {}),
    };
    if (merged.awaitingTurnStart && (isTerminalSubagentStatus(merged.status) || merged.status === "interrupted")) {
      merged.awaitingTurnStart = false;
    }
    if (existing && comparable(existing) === comparable(merged)) continue;
    // 终态属于一次轮次，不能永久锁定整个子线程。原生乱序在入口按轮次过滤，
    // 客户端按此序号接受新的权威快照；不拿历史活动时间当作状态版本。
    byId.set(agent.id, {
      ...merged,
      revision: (existing?.revision ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    });
  }
  return { ...previous, ...next, agents: [...byId.values()].slice(-limit) };
}
