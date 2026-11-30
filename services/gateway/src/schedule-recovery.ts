import { isExplicitMemoryWriteRequest } from "./assistant-session-policy.js";
import type { ScheduleDefinition, ScheduleRun } from "./schedule.js";
import type { RemoteSession } from "./session.js";

export function scheduleRecoveryReason(run: ScheduleRun, schedule: ScheduleDefinition,
  session: RemoteSession | undefined): ScheduleRun["recoveryReason"] {
  // 编程、Heartbeat 和写记忆可能有副作用，不因丢失执行连接自动重复。
  if (!run.executionSnapshot || schedule.executionMode !== "assistant"
    || !schedule.providerConfigId || isExplicitMemoryWriteRequest(schedule.prompt)) return undefined;
  if (!session) return "session_missing";
  if (session.runtime === "assistant-api" && session.status === "cancelled"
    && session.interruptionReason === "gateway_restart" && session.scheduleId === run.scheduleId
    && session.scheduleRunId === run.id) return "gateway_restart";
  return undefined;
}

export function remainingScheduleRuntime(run: ScheduleRun, schedule: ScheduleDefinition, now: Date): number {
  const started = Date.parse(run.startedAt ?? run.createdAt);
  return Math.max(0, schedule.maxRuntimeSeconds * 1_000 - Math.max(0, now.getTime() - started));
}
