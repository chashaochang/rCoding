import type { TimelineItem } from "./agent-runtime-event.js";
import { sanitizeAgentRuntimeValue } from "./agent-runtime-sanitize.js";
import type { ScheduleStore } from "./schedule-store.js";
import type { RemoteSession } from "./session.js";
import { scheduleRunOutput, type ReadScheduleRunOutput } from "./schedule-run-output.js";
import { scheduleRunDiagnostics } from "./schedule-run-diagnostics.js";
import { assistantFailure } from "./assistant-api-errors.js";

const ACTIVE = new Set(["queued", "waiting_session", "running"]);
const text = (value: unknown, limit = 4_000): string => {
  if (typeof value !== "string") return "";
  const redacted = assistantFailure(new Error(value), undefined, limit).message;
  return redacted.length <= limit ? redacted : `${redacted.slice(0, limit)}\n…`;
};

function entry(item: TimelineItem) {
  let title: string = item.kind, detail = "", status = "";
  if (item.kind === "tool-call") {
    title = item.name; status = item.status;
    detail = JSON.stringify(sanitizeAgentRuntimeValue(item.detail, { maxStringBytes: 8_000, maxArrayItems: 20, maxDepth: 5 }), null, 2);
    if (item.error) detail += `\n${item.error}`;
  } else if ("text" in item) { detail = item.text; if ("status" in item) status = item.status; }
  else if ("message" in item) detail = item.message;
  else if (item.kind === "todo") detail = item.entries.map((i) => `${i.status}: ${i.text}`).join("\n");
  else if (item.kind === "compaction") detail = item.summary;
  return { id: item.itemId, sequence: item.firstSequence, kind: item.kind, title: text(title, 160),
    status, timestamp: item.createdAt, updatedAt: item.updatedAt, detail: text(detail) };
}

/** 详情复用有界时间线页，任务记录不复制工具正文，也不随每个文本增量写盘。 */
export class ScheduleRunDetailsService {
  constructor(private readonly options: {
    store: ScheduleStore;
    getSession: (id: string) => RemoteSession | undefined;
    listTimeline?: (id: string, limit: number, beforeSequence?: number) => TimelineItem[];
    readRunOutput?: ReadScheduleRunOutput;
    now?: () => Date;
  }) {}

  get(runId: string, query: { limit?: number; beforeSequence?: number; knownRevision?: string; knownResultRevision?: string } = {}) {
    const run = this.options.store.getRun(runId);
    if (!run) throw new Error("schedule_run_not_found");
    const limit = Math.min(100, Math.max(1, Math.trunc(query.limit || 50)));
    const before = Number.isSafeInteger(query.beforeSequence) && query.beforeSequence! > 0 ? query.beforeSequence : undefined;
    const active = ACTIVE.has(run.status);
    const result = scheduleRunOutput(run, active ? undefined : this.options.readRunOutput?.(run), query.knownResultRevision);
    const session = run.sessionId ? this.options.getSession(run.sessionId) : undefined;
    const load = (count: number, cursor?: number) => run.sessionId && this.options.listTimeline
      ? this.options.listTimeline(run.sessionId, count, cursor) : [];
    const belongs = (item: TimelineItem) => {
      if (run.executionTurnId) return item.turnId === run.executionTurnId;
      return item.createdAt >= (run.sessionStartedAt ?? run.startedAt ?? run.createdAt)
        && (!run.finishedAt || item.createdAt <= run.finishedAt);
    };
    const page = load(limit + 1, before);
    const selected = page.slice(-limit).filter(belongs);
    const historyRevision = `${run.sessionId ?? "none"}:${run.executionTurnId ?? ""}:${before ?? 0}:${limit}:${page[0]?.firstSequence ?? 0}:${Math.max(0, ...page.map((item) => item.lastSequence))}`;
    const historyUnchanged = query.knownRevision === historyRevision;
    // 无新事件的自动刷新只发送状态，避免每两秒重复传输整页工具正文。
    const entries = historyUnchanged ? [] : selected.map(entry);
    // 翻旧页或仅请求少量条目时，仍从独立有界窗口读取本轮最新诊断。
    const latest = (before || limit < 100 ? load(100) : page).filter(belongs);
    const diagnostics = scheduleRunDiagnostics(run, session, latest);
    const currentTool = [...latest].reverse().find((item) => item.kind === "tool-call" && item.status === "running");
    const notifications = this.options.store.listOutbox({ scheduleRunId: run.id, limit: 5 }).items.map((item) => ({
      channelId: item.channelId, name: this.options.store.getChannel(item.channelId)?.name ?? item.channelId, historyOnly: false,
      status: item.status, attemptCount: item.attemptCount, errorCode: text(item.errorCode, 240),
      nextAttemptAt: item.status === "failed" || item.status === "queued" ? item.nextAttemptAt : undefined,
      deliveredAt: item.deliveredAt, updatedAt: item.updatedAt,
      completedChunks: item.deliveryProgress?.nextChunk, chunkCount: item.deliveryProgress?.chunkCount,
    }));
    // 通知正文/队列历史可能先被清理，运行记录保留的最终投递状态仍应可查看。
    for (const result of (run.notificationResults ?? []).slice(0, 5)) {
      if (notifications.some((item) => item.channelId === result.channelId)) continue;
      notifications.push({ channelId: result.channelId, name: this.options.store.getChannel(result.channelId)?.name ?? result.channelId,
        historyOnly: true, status: result.status, attemptCount: 0, errorCode: text(result.errorCode, 240),
        nextAttemptAt: undefined, deliveredAt: result.deliveredAt, updatedAt: run.updatedAt,
        completedChunks: undefined, chunkCount: undefined });
    }
    const pending = notifications.some((item) => ["queued", "sending", "failed"].includes(item.status));
    const now = (this.options.now?.() ?? new Date()).getTime();
    const activityTimes = [run.sessionStartedAt, run.startedAt, run.createdAt,
      ...latest.map((item) => item.updatedAt), ...notifications.map((item) => item.updatedAt)];
    if (active && session && (!run.executionTurnId || session.activeTurnId === run.executionTurnId)) activityTimes.push(session.lastUpdatedAt);
    const lastActivityAt = activityTimes.filter((v): v is string => Boolean(v)).sort().at(-1)!;
    const phase = run.status === "queued" ? "queued" : run.status === "waiting_session" ? "waiting_session"
      : active ? (!run.sessionId ? "starting_session" : !session ? "session_missing" : session.status === "waiting-approval" ? "waiting_approval"
        : currentTool ? "tool_running" : "model_running")
      : pending ? notifications.some((item) => item.status === "failed") ? "notification_retry" : "notifying" : run.status;
    const { executionSnapshot: _snapshot, assistantResult: _assistantResult, ...publicRun } = run;
    publicRun.errorCode = text(publicRun.errorCode, 240) || undefined;
    return { run: publicRun, result, ...diagnostics, scheduleName: this.options.store.getSchedule(run.scheduleId)?.name ?? run.scheduleId,
      phase, currentTool: active && currentTool?.kind === "tool-call" ? text(currentTool.name, 160) : undefined,
      lastActivityAt, activityAgeSeconds: Math.max(0, Math.floor((now - Date.parse(lastActivityAt)) / 1_000)),
      elapsedSeconds: Math.max(0, Math.floor(((run.finishedAt ? Date.parse(run.finishedAt) : now)
        - Date.parse(run.startedAt ?? run.createdAt)) / 1_000)),
      historyState: !run.sessionId ? "not_started" : !session ? active ? "session_missing" : "session_removed"
        : !selected.length ? "empty" : "available",
      entries, historyRevision, historyUnchanged, hasMore: page.length > limit,
      nextBeforeSequence: page.length > limit ? page.slice(-limit)[0]?.firstSequence : undefined,
      notifications, refresh: active || pending };
  }
}
