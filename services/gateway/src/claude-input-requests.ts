import { randomUUID } from "node:crypto";
import type { PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import type { InputRequestQuestion } from "./input-request.js";
import { MAX_INPUT_BYTES, parseRpcQuestions, validateInputAnswers } from "./structured-input.js";

export function parseClaudeQuestions(input: Record<string, unknown>): InputRequestQuestion[] | undefined {
  if (!Array.isArray(input.questions) || input.questions.length < 1 || input.questions.length > 4
    ) return;
  try {
    if (Buffer.byteLength(JSON.stringify(input), "utf8") > MAX_INPUT_BYTES) return;
  } catch { return; }
  const seen = new Set<string>();
  const questions = input.questions.map((raw, index) => {
    if (!raw || typeof raw !== "object" || typeof raw.question !== "string" || seen.has(raw.question)
      || typeof raw.multiSelect !== "boolean"
      || !Array.isArray(raw.options) || raw.options.length < 2 || raw.options.length > 4
      || raw.options.some((option: { label?: unknown } | null) => !option || typeof option.label !== "string" || option.label !== option.label.trim())
      || new Set(raw.options.map((option: { label: string }) => option.label)).size !== raw.options.length) return null;
    seen.add(raw.question);
    return { ...raw, id: `q${index + 1}`, isOther: true, isSecret: false };
  });
  return parseRpcQuestions(questions);
}

interface PendingQuestion {
  sessionId: string;
  turnId: string;
  questions: InputRequestQuestion[];
  input: Record<string, unknown>;
  settle(result: PermissionResult): void;
}

/** 只保存当前进程中悬挂的回调；持久化卡片不能恢复已经丢失的 SDK 回调。 */
export class ClaudeInputRequests {
  private readonly pending = new Map<string, PendingQuestion>();

  wait(sessionId: string, turnId: string, input: Record<string, unknown>, signal: AbortSignal,
    opened: (id: string, questions: InputRequestQuestion[]) => void,
    closed: (id: string) => void): Promise<PermissionResult> {
    const questions = parseClaudeQuestions(input);
    if (!questions || signal.aborted || this.pending.size >= 128) {
      return Promise.resolve({ behavior: "deny", message: "问题格式不正确、连接已结束或待回答问题过多，请重新提问", interrupt: false });
    }
    const id = randomUUID();
    return new Promise((resolve) => {
      const abort = () => {
        entry.settle({ behavior: "deny", message: "本次提问已取消或连接已结束", interrupt: false });
        closed(id);
      };
      const entry: PendingQuestion = { sessionId, turnId, questions, input, settle: (result) => {
        if (!this.pending.delete(id)) return;
        signal.removeEventListener("abort", abort);
        resolve(result);
      } };
      this.pending.set(id, entry);
      signal.addEventListener("abort", abort, { once: true });
      try { opened(id, questions); }
      catch {
        // 卡片投递失败不能遗留悬挂回调或保留可再次提交的卡片。
        entry.settle({ behavior: "deny", message: "问题未能送达，请重新提问", interrupt: false });
        closed(id);
      }
    });
  }

  answer(sessionId: string, turnId: string, id: string, answers: Record<string, string[]>, skipped: string[], cancel: boolean): boolean {
    const pending = this.pending.get(id);
    if (!pending || pending.sessionId !== sessionId || pending.turnId !== turnId) return false;
    if (cancel) pending.settle({ behavior: "deny", message: "用户取消了本次提问，请勿将其视为已回答", interrupt: false });
    else {
      const validated = validateInputAnswers(pending.questions, answers, skipped);
      // SDK 的答案键是原问题正文，不是公共卡片生成的 q1/q2；保留多选数组以免逗号歧义。
      const mapped = Object.fromEntries(pending.questions.map((q) => [q.question,
        q.multiSelect ? validated.answers[q.id] ?? [] : validated.answers[q.id]?.[0] ?? ""]));
      pending.settle({ behavior: "allow", updatedInput: {
        ...pending.input, questions: pending.input.questions, answers: mapped,
      } });
    }
    return true;
  }

  closeTurn(sessionId: string, turnId: string): void {
    for (const pending of this.pending.values()) {
      if (pending.sessionId === sessionId && pending.turnId === turnId) {
        pending.settle({ behavior: "deny", message: "问题所在轮次已结束", interrupt: false });
      }
    }
  }
}
