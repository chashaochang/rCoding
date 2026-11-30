import type { TimelineItem } from "./agent-runtime-event.js";
import { assistantFailure } from "./assistant-api-errors.js";
import type { ScheduleRun } from "./schedule.js";
import type { RemoteSession } from "./session.js";

/** 终态诊断按轮次匹配；历史记录只能证明看到的调用，不能把分页缺失算成零次检索。 */
export function scheduleRunDiagnostics(run: ScheduleRun, session: RemoteSession | undefined, items: TimelineItem[]) {
  const saved = [run.assistantResult, session?.assistantTurnResult]
    .find((result) => result && run.executionTurnId && result.turnId === run.executionTurnId);
  const lastError = [...items].reverse().find((item) => item.kind === "error");
  const failed = ["failed", "needs_attention"].includes(run.status);
  const rawFailure = failed ? saved?.error ?? (lastError?.kind === "error" ? {
    code: lastError.code || "assistant_request_failed", message: lastError.message,
  } : undefined) : undefined;
  const failure = rawFailure ? { code: assistantFailure(new Error(rawFailure.code), undefined, 160).message,
    message: assistantFailure(new Error(rawFailure.message)).message } : undefined;
  if (saved) return { failure, search: {
    state: !saved.webAllowed ? "disabled" : saved.searchSuccessCount > 0 ? "searched"
      : saved.reusedSearchCount > 0 ? "reused" : saved.searchCount > 0 ? "failed" : "not_searched",
    count: saved.searchCount, successCount: saved.searchSuccessCount, reusedCount: saved.reusedSearchCount,
    required: saved.searchRequired, complete: true,
  } };
  const searches = items.filter((item) => item.kind === "tool-call" && /(?:web_search|search_exa)/i.test(item.name));
  const searching = searches.some((item) => item.kind === "tool-call" && item.status === "running")
    && ["queued", "running", "waiting_session"].includes(run.status);
  return { failure, search: { state: searching ? "searching" : searches.length ? "observed" : "unknown",
    count: searches.length, complete: false } };
}
