export interface SubagentStopTarget {
  taskId: string;
  threadId: string;
}
export interface SubagentStopResult {
  threadId: string;
  status: "requested" | "pending" | "failed" | "unavailable" | "busy";
}

/** 每个 Query 独享，最多 20 个目标、4 个未完成控制请求，不改写任务终态。 */
export class ClaudeSubagentStopController {
  private readonly requests = new Map<string, { status: SubagentStopResult["status"]; promise: Promise<SubagentStopResult> }>();
  private inFlight = 0;

  capabilities(targets: SubagentStopTarget[]) {
    const current = new Set(targets.map((target) => target.threadId));
    for (const key of this.requests.keys()) {
      if (!current.has(key)) this.requests.delete(key);
    }
    return targets.map(({ threadId }) => ({
      threadId,
      stopStatus: this.requests.get(threadId)?.status,
    }));
  }

  async stop(threadId: string, resolve: () => SubagentStopTarget | undefined,
    send: (taskId: string) => Promise<void>, timeoutMs = 5000): Promise<SubagentStopResult> {
    const target = resolve();
    if (!target) return { threadId, status: "unavailable" };
    const previous = this.requests.get(threadId);
    if (previous && previous.status !== "failed") return { threadId, status: previous.status };
    if (this.inFlight >= 4) return { threadId, status: "busy" };
    this.inFlight++;
    const request = { status: "pending" as SubagentStopResult["status"], promise: Promise.resolve({ threadId, status: "pending" } as SubagentStopResult) };
    this.requests.set(threadId, request);
    // 不排队 taskId：校验与控制请求在同一同步片段执行，防止等待期间同 ID 恢复到新 run。
    try {
      request.promise = send(target.taskId).then(() => {
        request.status = "requested";
        return { threadId, status: request.status };
      }, () => {
        request.status = "failed";
        return { threadId, status: request.status };
      }).finally(() => { this.inFlight--; });
    } catch {
      this.inFlight--;
      request.status = "failed";
      return { threadId, status: "failed" };
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([request.promise, new Promise<SubagentStopResult>((resolveTimeout) => {
        timer = setTimeout(() => resolveTimeout({ threadId, status: "pending" }), timeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }
}
