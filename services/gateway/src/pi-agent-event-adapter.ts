import { PiAgentToolEvents } from "./pi-agent-tool-events.js";
import type { PiOutputEmitter, PiContentSource } from './pi-agent-content-archive.js';
import { PI_PREVIEW_CHARS as LIMIT, PI_CONTENT_MAX_BYTES, piTextSnapshot, piTextPrefix } from './pi-agent-text-content.js';
type RecordValue = Record<string, any>;
const record = (value: unknown): RecordValue => value && typeof value === "object" ? value as RecordValue : {};
const text = (value: unknown): string => typeof value === "string" ? piTextPrefix(value, LIMIT) : "";
const nonNegInt = (value: unknown): number => typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;

function extractPiUsageBlock(rawUsage: unknown): Record<string, number> | undefined {
  const usage = record(rawUsage);
  const rawInput = nonNegInt(usage.input ?? usage.inputTokens ?? usage.input_tokens);
  const cacheRead = nonNegInt(usage.cacheRead ?? usage.cachedReadTokens ?? usage.cached_read_tokens ?? usage.cachedInputTokens);
  const cacheWrite = nonNegInt(usage.cacheWrite ?? usage.cachedWriteTokens ?? usage.cached_write_tokens);
  const outputTokens = nonNegInt(usage.output ?? usage.outputTokens ?? usage.output_tokens);
  const reasoningOutputTokens = nonNegInt(usage.reasoningTokens ?? usage.thoughtTokens ?? usage.reasoningOutputTokens);
  const explicitTotal = nonNegInt(usage.totalTokens ?? usage.total_tokens ?? usage.total);
  if (rawInput === 0 && cacheRead === 0 && cacheWrite === 0 && outputTokens === 0 && explicitTotal === 0) {
    return undefined;
  }
  const inputExcludesCache = cacheRead > 0 && (explicitTotal === 0 || rawInput + cacheRead + outputTokens <= explicitTotal);
  const inputTokens = inputExcludesCache ? rawInput + cacheRead + cacheWrite : rawInput + cacheWrite;
  const totalTokens = explicitTotal > 0 ? explicitTotal : inputTokens + outputTokens;
  return { totalTokens, inputTokens, cachedInputTokens: cacheRead, outputTokens, reasoningOutputTokens };
}
export interface PiAgentOutput {
  eventType: string;
  chunk: string;
  jsonPayload?: Record<string, unknown>;
}

/** 有界预览与完整正文引用分开传输，签名和图片仅留在 SDK 历史中。 */
export class PiAgentEventAdapter {
  private sequence = 0;
  private messageId = "";
  private textLength = 0;
  private thinking = "";
  private thinkingLength = 0;
  private thinkingTotalChars = 0;
  private thinkingCompleted = false;
  failed = false;
  aborted = false;
  private readonly tools: PiAgentToolEvents;
  private compactionId = "";
  private compactionActive = false;
  private retryActive = false;
  constructor(private readonly turnId: string, private readonly emit: PiOutputEmitter) {
    this.tools = new PiAgentToolEvents(turnId, emit);
  }
  close(cancelled: boolean): void {
    this.tools.close(cancelled);
    if (this.thinking && !this.thinkingCompleted) this.completeThinking(this.thinking, cancelled ? 'cancelled' : 'failed', true);
    if (this.compactionActive) this.handle({ type: 'compaction_end', aborted: cancelled,
      errorMessage: cancelled ? undefined : '任务已结束，压缩未完成' });
    if (this.retryActive) {
      this.retryActive = false;
      this.emit({ eventType: 'pi-agent/retryStatus', chunk: '', jsonPayload: {
        turnId: this.turnId, status: cancelled ? 'cancelled' : 'failed' } });
    }
  }
  private source(itemId: string, field: PiContentSource['field'], value: unknown, limit: number,
    target: PiContentSource['target'], type = 'text'): PiContentSource | undefined {
    const full = piTextSnapshot(value, PI_CONTENT_MAX_BYTES, type);
    return full.totalChars > limit && !full.truncated
      ? { itemId, field, target, text: full.text } : undefined;
  }
  private completeThinking(value: unknown, status: string, incomplete = false): void {
    const snapshot = piTextSnapshot(value, LIMIT, 'thinking');
    const preview = snapshot.text || this.thinking;
    if (!preview) return;
    this.thinkingCompleted = true;
    this.emit({ eventType: 'item/reasoning/completed', chunk: '', jsonPayload: {
      itemId: this.messageId, turnId: this.turnId, text: preview, status,
      textTruncated: snapshot.truncated || (incomplete && this.thinkingTotalChars > preview.length),
      textChars: incomplete ? Math.max(snapshot.totalChars, this.thinkingTotalChars) : snapshot.totalChars,
    } }, incomplete ? undefined : this.source(this.messageId + ':thinking', 'text', value, LIMIT, 'payload', 'thinking'));
  }
  handle(value: unknown): void {
    const event = record(value);
    if (event.type === "message_start" && event.message?.role === "assistant") {
      this.messageId = `${this.turnId}:message:${++this.sequence}`;
      this.textLength = 0;
      this.thinking = "";
      this.thinkingLength = 0;
      this.thinkingTotalChars = 0;
      this.thinkingCompleted = false;
    }
    if (!this.messageId) this.messageId = `${this.turnId}:message:${++this.sequence}`;
    if (event.type === "message_update") {
      const delta = record(event.assistantMessageEvent);
      const thinking = delta.type === "thinking_delta";
      if (delta.type !== "text_delta" && !thinking) return;
      const raw = typeof delta.delta === 'string' ? delta.delta : '';
      if (thinking) this.thinkingTotalChars += raw.length;
      const remaining = LIMIT - (thinking ? this.thinkingLength : this.textLength);
      let chunk = piTextPrefix(raw, remaining);
      // 截断掉代理对后仍消耗原预算，后续 delta 不能填入与前缀无关的尾字符。
      if (raw.length >= remaining && /[\uD800-\uDBFF]$/.test(chunk)) chunk = chunk.slice(0, -1);
      const consumed = Math.min(raw.length, remaining);
      if (thinking) { this.thinking += chunk; this.thinkingLength += consumed; }
      else this.textLength += consumed;
      if (!chunk) return;
      this.emit({ eventType: thinking ? "item/reasoning/textDelta" : "item/agentMessage/delta",
        chunk, jsonPayload: { sourceProvider: "pi-agent", itemId: this.messageId, turnId: this.turnId } });
    } else if (event.type === "message_end" && event.message?.role === "assistant") {
      const message = event.message;
      // 自动重试后的成功消息覆盖前一次失败，最终仍失败才结束为 error。
      this.failed = message.stopReason === "error";
      this.aborted = message.stopReason === "aborted";
      this.completeThinking(message.content, this.aborted ? 'cancelled' : this.failed ? 'failed' : 'completed');
      const full = piTextSnapshot(message.content);
      if (!this.textLength && full.text) this.emit({ eventType: "item/agentMessage/delta", chunk: full.text,
        jsonPayload: { sourceProvider: "pi-agent", itemId: this.messageId, turnId: this.turnId } });
      this.emit({ eventType: "item/completed", chunk: "", jsonPayload: {
        turnId: this.turnId, item: { id: this.messageId, type: "agentMessage", text: full.text,
          textTruncated: full.truncated, textChars: full.totalChars },
      } }, this.source(this.messageId, 'text', message.content, LIMIT, 'item'));
      const usageBlock = extractPiUsageBlock(message.usage);
      if (usageBlock) {
        this.emit({ eventType: "thread/tokenUsage/updated", chunk: "", jsonPayload: {
          sourceProvider: "pi-agent", turnId: this.turnId,
          tokenUsage: { mode: "delta", total: usageBlock, last: usageBlock, turnUsage: usageBlock },
        } });
      }
    } else if (["tool_execution_start", "tool_execution_update", "tool_execution_end"].includes(event.type)) {
      this.tools.handle(event);
    } else if (["compaction_start", "compaction_end", "auto_compaction_start", "auto_compaction_end"].includes(event.type)) {
      const starting = event.type.endsWith("_start");
      if (starting || !this.compactionId) this.compactionId = `${this.turnId}:compaction:${++this.sequence}`;
      this.compactionActive = starting;
      const summary = piTextSnapshot(event.result?.summary, 4000);
      const status = starting ? 'running' : event.aborted ? 'cancelled'
        : event.errorMessage || !event.result ? 'failed' : 'completed';
      this.emit({ eventType: starting ? "item/started" : "item/completed", chunk: "", jsonPayload: {
        turnId: this.turnId, item: { id: this.compactionId, type: "contextCompaction",
          ...(event.reason === "manual" ? { trigger: "manual" }
            : ["threshold", "overflow"].includes(event.reason) ? { trigger: "auto" } : {}),
          status, summary: status === 'completed' ? summary.text : '',
          summaryTruncated: status === 'completed' && summary.truncated,
          ...(Number.isSafeInteger(event.result?.tokensBefore) && event.result.tokensBefore >= 0
            ? { tokensBefore: event.result.tokensBefore } : {}),
          error: text(event.errorMessage).slice(0, 2000),
        },
      } }, status === 'completed' ? this.source(this.compactionId, 'summary', event.result?.summary, 4000, 'item') : undefined);
    } else if (event.type === "auto_retry_start" || event.type === "auto_retry_end") {
      this.retryActive = event.type === 'auto_retry_start';
      this.emit({ eventType: "pi-agent/retryStatus", chunk: "", jsonPayload: { turnId: this.turnId,
        status: this.retryActive ? "running" : event.success ? "completed" : "failed",
        attempt: event.attempt, maxAttempts: event.maxAttempts,
      } });
    }
  }
}
