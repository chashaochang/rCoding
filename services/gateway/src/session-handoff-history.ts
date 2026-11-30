import { setImmediate } from "node:timers/promises";
import { claudeCompletedTool } from "./claude-code-session-projection.js";
import { redactMemorySecrets } from "./gateway-memory-validation.js";
import { SessionBranchError } from "./session-branch.js";
import type { SessionTimelineEntry } from "./session-history.js";
import type { RemoteSession } from "./session.js";

export interface HandoffHistory { turnId: string; cutoffAt: string; text: string }
const MAX_INPUT = 24_576;
export function handoffText(value: string, limit: number): string {
  const clean = redactMemorySecrets(value).trim();
  return clean.length <= limit ? clean : `${clean.slice(0, limit - 12)}…（已截短）`;
}

/** 只累计主会话中可核对的已结束轮次；后来提问先缓存，不能混入迟到的上一轮终态。 */
export async function readHandoffHistory(
  entries: AsyncIterable<SessionTimelineEntry>, source: RemoteSession, requested?: string,
): Promise<HandoffHistory> {
  let active = "", questions: string[] = [], pending: string[] = [], answer = "", evidence: string[] = [];
  let first = "", chars = 0, omitted = false, scanned = 0, bytes = 0;
  const recent: string[] = [];
  let last: { turnId: string; cutoffAt: string } | undefined;
  const started = Date.now();
  function select(id: string) {
    if (active === id) return;
    active = id; questions = pending; pending = []; answer = ""; evidence = [];
  }
  function finish(at: string) {
    if (!active || !answer || active === source.activeTurnId) return false;
    const round = `[${active}]\n${questions.map(q => `用户：${q}`).join("\n")}\n助手：${answer}${evidence.length ? `\n${evidence.join("\n")}` : ""}`;
    if (!first) first = round;
    else {
      recent.push(round); chars += round.length + 1;
      while (recent.length > 1 && chars + first.length + 32 > MAX_INPUT) {
        chars -= recent.shift()!.length + 1; omitted = true;
      }
    }
    last = { turnId: active, cutoffAt: at };
    active = ""; questions = []; answer = ""; evidence = [];
    return requested === last.turnId;
  }
  for await (const { message } of entries) {
    bytes += Buffer.byteLength(JSON.stringify(message));
    if (++scanned > 200_000 || bytes > 256 * 1024 * 1024 || Date.now() - started > 60_000) {
      throw new SessionBranchError("branch_history_too_large", "会话历史超过整理上限");
    }
    if (scanned % 100 === 0) await setImmediate();
    if ((message.sessionId ?? ("sessionId" in message.payload ? message.payload.sessionId : undefined)) !== source.id) continue;
    if (message.type === "session-user-input") {
      const q = handoffText(message.payload.prompt, 1600);
      const target = active && !answer ? questions : pending;
      if (q) { if (target.length >= 3) target.splice(1, 1); target.push(q); }
    } else if (message.type === "session-finished") {
      // Codex 的紧凑归档可能没有 turn 对象；只用带轮次的终态快照补证。
      // 早期 Claude 没有该字段，依赖主回复与紧邻的成功终态。
      const finishedId = message.payload.session?.lastCompletedTurnId;
      if (finishedId ? finishedId !== active : source.provider !== "claude-code") continue;
      if (message.payload.status === "completed" && finish(message.timestamp)) break;
      active = ""; questions = []; answer = ""; evidence = [];
    } else if (message.type === "session-output") {
      const { eventType, jsonPayload: data } = message.payload;
      if (!data || data.agentId || data.agentThreadId || data.parent_tool_use_id) continue;
      const turn = data.turn as { id?: string; status?: string } | undefined;
      const id = data.turnId ?? turn?.id;
      if (eventType === "turn/completed") {
        if (id === active && (!turn?.status || turn.status === "completed") && finish(message.timestamp)) break;
        continue;
      }
      if (eventType !== "turn/started" && eventType !== "item/completed" && eventType !== "claude-code/toolSnapshot") continue;
      if (typeof id !== "string" || !/^[\w-]{1,128}$/.test(id)) continue;
      select(id);
      const item = claudeCompletedTool(message) ?? data.item as Record<string, unknown> | undefined;
      if (item?.type === "agentMessage" && item.phase !== "commentary" && typeof item.text === "string") {
        answer = handoffText(item.text, 2800);
      } else if (item?.type === "commandExecution" && typeof item.command === "string" && Number.isInteger(item.exitCode)) {
        evidence.push(`命令：${handoffText(item.command, 160)}（退出码 ${item.exitCode}）`);
      } else if (item?.type === "fileChange" && Array.isArray(item.changes)) {
        for (const change of item.changes.slice(0, 6)) {
          if (typeof change?.path === "string") evidence.push(`文件：${handoffText(change.path, 180)}`);
        }
      }
      if (evidence.length > 6) evidence = evidence.slice(-6);
    }
  }
  if (!last || (requested && requested !== last.turnId)) {
    throw new SessionBranchError("branch_history_unavailable", "找不到这轮已完成的回复，无法交接");
  }
  return { ...last, text: [first, ...(omitted ? ["（较早的中间轮次已省略）"] : []), ...recent].join("\n") };
}
