import { setImmediate } from "node:timers/promises";
import type { ServerMessage } from "./protocol.js";
import type { SessionHistoryStore, SessionTimelineEntry } from "./session-history.js";
import { SessionBranchError } from "./session-branch.js";

export interface BranchHistoryResult {
  prompt?: string;
  latestPrompt?: string;
  cutoffAt: string;
  copiedEntries: number;
}

interface BranchHistoryOptions {
  maxEntries?: number;
  maxBytes?: number;
  transform?: (event: ServerMessage) => ServerMessage;
  recoverTurn?: (completedItemIds: ReadonlySet<string>) => Promise<ServerMessage[]>;
}

function eventTurnId(event: ServerMessage): string | undefined {
  const payload = event.payload as { turnId?: string; jsonPayload?: { turnId?: string; turn?: { id?: string } } };
  return payload.jsonPayload?.turnId ?? payload.jsonPayload?.turn?.id ?? payload.turnId;
}

/** 按轮次而非时间戳截取，避免同毫秒事件、迟到终态或后续输入混入分支。 */
export async function copyBranchHistory(
  history: SessionHistoryStore,
  sourceId: string,
  targetId: string,
  lastTurnId: string,
  options: BranchHistoryOptions = {},
): Promise<BranchHistoryResult> {
  const started = Date.now();
  const observed = { targetSeen: false, completedItemIds: new Set<string>() };
  try {
    return await copySnapshot(history, history.streamEntries(sourceId), targetId, lastTurnId, options, started, observed);
  } catch (error) {
    if (!(error instanceof SessionBranchError) || error.code !== "branch_history_unavailable"
      || !observed.targetSeen || !options.recoverTurn) throw error;
    // 重启期间可能漏掉最后输出和完成通知；只修复分支副本，不往原会话追加迟到事件。
    const recovered = await options.recoverTurn(observed.completedItemIds);
    return copySnapshot(history, mergeRecoveredEvents(history.streamEntries(sourceId), recovered),
      targetId, lastTurnId, options, started, observed);
  }
}

async function* mergeRecoveredEvents(
  entries: AsyncIterable<SessionTimelineEntry>, recovered: ServerMessage[],
): AsyncGenerator<SessionTimelineEntry> {
  const ordered = [...recovered].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  let index = 0;
  for await (const entry of entries) {
    // 同毫秒时先放入已由原生确认的完成事件，防止紧接着的新提问混入分支。
    while (index < ordered.length && Date.parse(ordered[index]!.timestamp) <= Date.parse(entry.message.timestamp)) {
      yield { message: ordered[index++]! };
    }
    yield entry;
  }
  while (index < ordered.length) yield { message: ordered[index++]! };
}

async function copySnapshot(
  history: SessionHistoryStore, entries: AsyncIterable<SessionTimelineEntry>, targetId: string,
  lastTurnId: string, options: BranchHistoryOptions, started: number,
  observed: { targetSeen: boolean; completedItemIds: Set<string> },
): Promise<BranchHistoryResult> {
  let scanned = 0;
  let bytes = 0;
  let cutoffAt: string | undefined;
  let prompt: string | undefined;
  let latestPrompt: string | undefined;
  let copiedEntries = 0;
  try {
    for await (const entry of entries) {
      if (++scanned > (options.maxEntries ?? 200_000) || Date.now() - started > 60_000) {
        throw new SessionBranchError("branch_history_too_large", "会话历史过大，暂时无法创建分支");
      }
      bytes += Buffer.byteLength(JSON.stringify(entry));
      if (bytes > (options.maxBytes ?? 256 * 1024 * 1024)) {
        throw new SessionBranchError("branch_history_too_large", "会话历史过大，暂时无法创建分支");
      }
      const event = entry.message;
      const payload = event.payload as unknown as Record<string, unknown>;
      const json = payload.jsonPayload as Record<string, unknown> | undefined;
      const turnId = eventTurnId(event);
      if (turnId === lastTurnId) {
        observed.targetSeen = true;
        const item = json?.item as { id?: string } | undefined;
        if (payload.eventType === "item/completed" && typeof item?.id === "string") {
          observed.completedItemIds.add(item.id);
        }
      }
      if (cutoffAt && (event.type === "session-user-input" || (turnId && turnId !== lastTurnId))) break;
      const completed = event.type === "session-output" && payload.eventType === "turn/completed" && turnId === lastTurnId;
      if (completed) cutoffAt = event.timestamp;
      const isReadable = event.type === "session-user-input" || event.type === "session-output"
        || event.type === "session-generated-image" || event.type === "session-memory-citation";
      const isUsage = /token.?usage|token_count/i.test(String(payload.eventType ?? json?.type ?? ""));
      if (isReadable && !isUsage) {
        if (event.type === "session-user-input") {
          latestPrompt = event.payload.prompt;
          prompt ??= latestPrompt;
        }
        let copied = { ...event, sessionId: targetId, payload: { ...payload, sessionId: targetId } } as ServerMessage;
        if (options.transform) copied = options.transform(copied);
        history.append(targetId, copied);
        copiedEntries++;
      }
      if (scanned % 100 === 0) {
        await history.flush(targetId);
        await setImmediate();
      }
    }
    if (!cutoffAt) {
      throw new SessionBranchError("branch_history_unavailable", "这段历史缺少完整轮次记录，暂时无法分支，请刷新后重试");
    }
    await history.flush(targetId);
    return { prompt, latestPrompt, cutoffAt, copiedEntries };
  } catch (error) {
    await history.flush(targetId).catch(() => undefined);
    history.delete(targetId);
    throw error;
  }
}
