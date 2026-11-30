import { createHash } from "node:crypto";
import type { ScheduleRun } from "./schedule.js";
import type { SessionTimelineEntry } from "./session-history.js";
import { finalAnswerFromSessionEvents } from "./session-final-answer.js";

export const MAX_SCHEDULE_OUTPUT_BYTES = 64 * 1024;
export interface ScheduleRunOutput { content: string; truncated: boolean }
export type ReadScheduleRunOutput = (run: ScheduleRun) => ScheduleRunOutput | undefined;

export function boundScheduleRunOutput(content: string): ScheduleRunOutput {
  const bytes = Buffer.from(content, "utf8");
  if (bytes.length <= MAX_SCHEDULE_OUTPUT_BYTES) return { content, truncated: false };
  let end = MAX_SCHEDULE_OUTPUT_BYTES;
  // UTF-8 续字节不能作为截断后的开头，回退到完整字符边界。
  while ((bytes[end]! & 0xc0) === 0x80) end--;
  return { content: bytes.subarray(0, end).toString("utf8"), truncated: true };
}

export function finalAnswerForScheduleRun(run: ScheduleRun, entries: SessionTimelineEntry[]): string | undefined {
  const start = Date.parse(run.sessionStartedAt ?? run.startedAt ?? run.createdAt);
  const end = run.finishedAt ? Date.parse(run.finishedAt) : Infinity;
  return finalAnswerFromSessionEvents(entries.filter(({ message }) => {
    if (message.type !== "session-output" || (run.sessionId && message.sessionId !== run.sessionId)) return false;
    const turnId = message.payload.jsonPayload?.turnId;
    if (run.executionTurnId && typeof turnId === "string") return turnId === run.executionTurnId;
    // 老事件没有轮次 ID 时使用本次执行窗口，不能把后来对话或上次输出当成本次结果。
    const time = Date.parse(message.timestamp);
    return Number.isFinite(time) && time >= start && time <= end;
  }), { allowLegacyFallback: true });
}

export function scheduleRunOutput(run: ScheduleRun, saved?: ScheduleRunOutput, knownRevision?: string) {
  const active = ["queued", "waiting_session", "running"].includes(run.status);
  const source = active ? "pending" : saved ? "output"
    : run.resultSummary && run.resultSource !== "status" ? "summary" : "empty";
  const bounded = boundScheduleRunOutput(source === "output" ? saved!.content : source === "summary" ? run.resultSummary! : "");
  const truncated = saved?.truncated === true || bounded.truncated;
  const revision = createHash("sha256").update(`${run.id}\0${source}\0${truncated}\0${bounded.content}`).digest("hex");
  const unchanged = knownRevision === revision;
  return { source, truncated, revision, unchanged, content: unchanged ? undefined : bounded.content };
}
