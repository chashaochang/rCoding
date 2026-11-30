import type { SubagentStopResult } from "./claude-subagent-stop.js";

interface StopService {
  getSessionById(id: string): unknown;
  getSubagentStopCapabilities(id: string): Array<{ threadId: string; stopStatus?: string }>;
  stopSubagent(id: string, threadId: string): Promise<SubagentStopResult>;
}

export async function handleSessionSubagentStopRoute(request: {
  method: string; pathname: string; authorized: boolean; readBody: () => Promise<unknown>;
}, service: StopService) {
  const match = /^\/sessions\/([^/]+)\/subagents\/stop$/.exec(request.pathname);
  if (!match) return undefined;
  const response = (statusCode: number, body: unknown) => ({ statusCode, body });
  if (!request.authorized) return response(401, { error: "unauthorized" });
  let sessionId: string;
  try { sessionId = decodeURIComponent(match[1]!); }
  catch { return response(400, { error: "invalid_session_id" }); }
  if (!service.getSessionById(sessionId)) return response(404, { error: "session_not_found" });
  if (request.method === "GET") return response(200, { targets: service.getSubagentStopCapabilities(sessionId) });
  if (request.method !== "POST") return response(405, { error: "method_not_allowed" });
  let body: unknown;
  try { body = await request.readBody(); }
  catch { return response(400, { error: "invalid_request" }); }
  const ids = (body as { threadIds?: unknown } | null)?.threadIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > 20
    || ids.some((id) => typeof id !== "string" || !id.trim() || id.length > 2048)) {
    return response(400, { error: "invalid_thread_ids" });
  }
  // 显式线程快照，没有“服务器执行时重新选择全部”的隐式操作。
  const queue = [...new Set(ids as string[])];
  const results: SubagentStopResult[] = new Array(queue.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (next < queue.length) {
      const index = next++;
      try { results[index] = await service.stopSubagent(sessionId, queue[index]!); }
      catch { results[index] = { threadId: queue[index]!, status: "failed" }; }
    }
  }));
  return response(200, { results });
}
