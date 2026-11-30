import type { CodexAppServerClient, CodexRequestOptions } from "./codex-app-server-client.js";
import type { ServerMessage } from "./protocol.js";
import { SessionBranchError } from "./session-branch.js";

interface NativeTurn { id: string; status: string; completedAt?: number | null }
interface NativeItem {
  turnId: string;
  item: { id: string; type: string; [key: string]: unknown };
  startedAtMs?: number | null;
  completedAtMs?: number | null;
}
type Page<T> = { data: T[]; nextCursor?: string | null };
type BranchReader = Pick<CodexAppServerClient, "request">;

const unavailable = () => new SessionBranchError("branch_history_unavailable", "无法读取这段会话的完整历史，请稍后重试");
const tooLarge = () => new SessionBranchError("branch_history_too_large", "会话历史过大，暂时无法创建分支");

/** 只读原 Provider 的指定轮次；分页、总预算和去重均有界，不触发 resume 或模型请求。 */
export async function recoverCodexBranchTurn(
  client: BranchReader, threadId: string, sessionId: string, turnId: string,
  completedItemIds: ReadonlySet<string>,
  limits: { maxTurns?: number; maxItems?: number; maxBytes?: number; timeoutMs?: number; allowEmptyTurn?: boolean } = {},
): Promise<ServerMessage[]> {
  const deadline = Date.now() + (limits.timeoutMs ?? 60_000);
  let bytes = 0;
  const read = async <T>(method: string, params: Record<string, unknown>): Promise<Page<T>> => {
    const timeoutMs = deadline - Date.now();
    if (timeoutMs <= 0) throw tooLarge();
    const result = await client.request<Page<T>>(method, params, { timeoutMs } satisfies CodexRequestOptions);
    bytes += Buffer.byteLength(JSON.stringify(result));
    if (bytes > (limits.maxBytes ?? 32 * 1024 * 1024) || Date.now() > deadline) throw tooLarge();
    if (!Array.isArray(result.data)) throw unavailable();
    return result;
  };
  let cursor: string | undefined;
  let scannedTurns = 0;
  let turn: NativeTurn | undefined;
  const cursors = new Set<string>();
  do {
    const page: Page<NativeTurn> = await read<NativeTurn>("thread/turns/list", {
      threadId, limit: 100, sortDirection: "desc", itemsView: "notLoaded", ...(cursor ? { cursor } : {}),
    });
    scannedTurns += page.data.length;
    if (scannedTurns > (limits.maxTurns ?? 10_000)) throw tooLarge();
    turn = page.data.find((item) => item.id === turnId);
    if (turn) break;
    cursor = page.nextCursor || undefined;
    if (cursor && (cursors.has(cursor) || !page.data.length)) throw unavailable();
    if (cursor) cursors.add(cursor);
  } while (cursor);
  if (!turn) throw unavailable();
  if (!["completed", "failed", "interrupted"].includes(turn.status)) {
    throw new SessionBranchError("branch_turn_running", "这轮回复尚未完成，请选择之前的回复");
  }
  let cutoffMs = typeof turn.completedAt === "number" ? turn.completedAt * 1000 : 0;
  let scannedItems = 0;
  const events: ServerMessage[] = [];
  const itemIds = new Set<string>();
  cursor = undefined;
  cursors.clear();
  do {
    const page: Page<NativeItem> = await read<NativeItem>("thread/items/list", {
      threadId, turnId, limit: 100, sortDirection: "asc", ...(cursor ? { cursor } : {}),
    });
    for (const entry of page.data) {
      if (++scannedItems > (limits.maxItems ?? 5_000)) throw tooLarge();
      if (entry.turnId !== turnId || !entry.item?.id || !entry.item.type) throw unavailable();
      const timestampMs = entry.completedAtMs ?? entry.startedAtMs ?? cutoffMs;
      if (!Number.isFinite(timestampMs) || timestampMs <= 0) throw unavailable();
      cutoffMs = Math.max(cutoffMs, timestampMs);
      // Gateway 用户事件保存了上传附件等信息；补齐只处理缺失的原生输出，避免重复用户气泡。
      if (entry.item.type === "userMessage" || completedItemIds.has(entry.item.id) || itemIds.has(entry.item.id)) continue;
      itemIds.add(entry.item.id);
      events.push({ type: "session-output", sessionId, timestamp: new Date(timestampMs).toISOString(), payload: {
        sessionId, stream: "event", eventType: "item/completed",
        jsonPayload: { threadId, turnId, item: entry.item, ...(entry.completedAtMs != null ? { completedAtMs: entry.completedAtMs } : {}) },
      } });
    }
    cursor = page.nextCursor || undefined;
    if (cursor && (cursors.has(cursor) || !page.data.length)) throw unavailable();
    if (cursor) cursors.add(cursor);
  } while (cursor);
  // 状态对账允许确认没有输出的失败/取消轮次；分支仍要求原生历史非空。
  if (!Number.isFinite(cutoffMs) || cutoffMs <= 0 || (!scannedItems && !limits.allowEmptyTurn)) throw unavailable();
  events.push({ type: "session-output", sessionId, timestamp: new Date(cutoffMs).toISOString(), payload: {
    sessionId, stream: "event", eventType: "turn/completed",
    jsonPayload: { threadId, turn: { id: turnId, status: turn.status,
      ...(typeof turn.completedAt === "number" ? { completedAt: turn.completedAt } : {}) } },
  } });
  return events;
}
