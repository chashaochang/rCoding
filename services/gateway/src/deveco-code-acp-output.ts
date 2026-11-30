import type { SessionUpdate, ToolCallUpdate } from "@agentclientprotocol/sdk";
import { DevecoCodeError } from "./deveco-code-acp-process.js";
import { truncateUtf8Text } from "./agent-runtime-sanitize.js";
import { projectDevecoCodeTool, updateDevecoCodeTool, type DevecoCodeToolState } from "./deveco-code-acp-tool.js";
import { DevecoCodeProgress } from "./deveco-code-acp-progress.js";

export interface DevecoCodeOutput {
  eventType: string; chunk: string; jsonPayload: Record<string, unknown>;
  fullText?: string;
  fullFields?: Record<string, string>;
}
type Extra = Record<string, unknown>;

export const MAX_DEVECO_CODE_TURN_BYTES = 32 * 1024 * 1024;

export class DevecoCodeAcpOutput {
  private count = 0;
  private bytes = 0;
  private messageIndex = 0;
  private text: string[] = [];
  private reasoning: string[] = [];
  private reasoningIndex = 0;
  private readonly tools = new Map<string, DevecoCodeToolState>();
  private readonly progress: DevecoCodeProgress;

  constructor(private readonly turnId: string, private readonly send: (event: DevecoCodeOutput) => void) {
    this.progress = new DevecoCodeProgress(turnId, send);
  }

  update(update: SessionUpdate): void {
    // 按本次输入计费，状态更新不重复计算已经保存的全文；单轮累计放宽至 32 MB，避免多文件大 Diff 误杀正常编码轮次。
    if (++this.count > 8192 || (this.bytes += Buffer.byteLength(JSON.stringify(update))) > MAX_DEVECO_CODE_TURN_BYTES) {
      throw new DevecoCodeError("limit");
    }
    if (update.sessionUpdate === "agent_thought_chunk" && update.content.type === "text") {
      this.flushText();
      this.reasoning.push(update.content.text);
      this.stream("item/reasoning/textDelta", `${this.turnId}:reasoning:${this.reasoningIndex}`, update.content.text);
      return;
    }
    if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
      this.flushReasoning("completed");
      if (!update.content.text) return;
      this.text.push(update.content.text);
      this.stream("item/agentMessage/delta", this.messageId, update.content.text);
      return;
    }
    if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
      this.flushText();
      this.flushReasoning("completed");
      this.updateTool(update);
      return;
    }
    this.progress.update(update);
  }

  permissionTool(update: ToolCallUpdate): { title: string; kind: string; command?: string } {
    if ((this.bytes += Buffer.byteLength(JSON.stringify(update))) > MAX_DEVECO_CODE_TURN_BYTES) throw new DevecoCodeError("limit");
    const state = updateDevecoCodeTool(update, this.tools.get(update.toolCallId));
    if (update.toolCallId && update.toolCallId.length <= 512) this.tools.set(update.toolCallId, state);
    return { title: state.title, kind: state.kind, command: state.command };
  }

  finish(status: "completed" | "failed" | "cancelled"): void {
    this.flushText();
    this.flushReasoning(status);
    for (const [id, state] of this.tools) {
      if (state.status === "completed" || state.status === "failed") continue;
      this.sendTool(id, { ...state, status: status === "completed" ? "failed" : status }, "item/completed");
    }
    this.tools.clear();
    this.progress.finish();
  }

  private get messageId(): string { return `${this.turnId}:message:${this.messageIndex}`; }

  private stream(eventType: string, itemId: string, text: string): void {
    // 只分块当前增量，不反复拼接累计正文；终态预览上限不限制实时输出。
    const bytes = Buffer.from(text);
    for (let offset = 0; offset < bytes.length;) {
      let end = Math.min(offset + 12_000, bytes.length);
      while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end--;
      this.emit(eventType, { itemId }, bytes.subarray(offset, end).toString());
      offset = end;
    }
  }

  private flushText(): void {
    if (!this.text.length) return;
    const full = this.text.join(""), preview = truncateUtf8Text(full, 12_000);
    this.emit("item/completed", { item: { id: this.messageId, type: "agentMessage", text: preview.text,
      ...(preview.truncated ? { textTruncated: true } : {}) } }, "", preview.truncated ? full : undefined);
    this.messageIndex++;
    this.text = [];
  }

  private flushReasoning(status: string): void {
    if (!this.reasoning.length) return;
    const full = this.reasoning.join(""), preview = truncateUtf8Text(full, 12_000);
    this.emit("item/reasoning/completed", { itemId: `${this.turnId}:reasoning:${this.reasoningIndex++}`,
      text: preview.text, status, textTruncated: preview.truncated }, "", preview.truncated ? full : undefined);
    this.reasoning = [];
  }

  private updateTool(update: ToolCallUpdate): void {
    if (!update.toolCallId || update.toolCallId.length > 512) return;
    const previous = this.tools.get(update.toolCallId);
    const state = updateDevecoCodeTool(update, previous);
    this.tools.set(update.toolCallId, state);
    this.sendTool(update.toolCallId, state, state.status === "completed" || state.status === "failed"
      ? "item/completed" : previous ? "item/updated" : "item/started");
  }

  private sendTool(id: string, state: DevecoCodeToolState, eventType: string): void {
    const { item, fullFields } = projectDevecoCodeTool(`${this.turnId}:tool:${id}`, state);
    this.send({ eventType, chunk: "", jsonPayload: { sourceProvider: "deveco-code", turnId: this.turnId, item }, fullFields });
  }

  private emit(eventType: string, fields: Extra, chunk = "", fullText?: string): void {
    this.send({ eventType, chunk, jsonPayload: { sourceProvider: "deveco-code", turnId: this.turnId, ...fields },
      ...(fullText === undefined ? {} : { fullText }) });
  }
}
