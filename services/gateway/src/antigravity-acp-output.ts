import type { SessionUpdate, ToolCallUpdate } from "@agentclientprotocol/sdk";
import { AntigravityError } from "./antigravity-acp-process.js";
import { truncateUtf8Text } from "./agent-runtime-sanitize.js";
import { projectAntigravityTool, updateAntigravityTool, type AntigravityToolState } from "./antigravity-acp-tool.js";
import { AntigravityProgress } from "./antigravity-acp-progress.js";

export interface AntigravityOutput {
  eventType: string; chunk: string; jsonPayload: Record<string, unknown>;
  fullText?: string;
  fullFields?: Record<string, string>;
}
type Extra = Record<string, unknown>;

export const MAX_ANTIGRAVITY_TURN_BYTES = 32 * 1024 * 1024;

const MAX_TRACKED_META_TOOL_IDS = 1024;
const MAX_PLAN_STEPS = 256;
const MAX_PLAN_STEP_BYTES = 4000;

function rawObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function normalizeAntigravityPlanStatus(value: unknown): "pending" | "inProgress" | "completed" {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (["completed", "complete", "done", "finished", "success", "skipped"].includes(normalized)) {
    return "completed";
  }
  if (["in_progress", "inprogress", "running", "active", "working", "started"].includes(normalized)) {
    return "inProgress";
  }
  return "pending";
}

function normalizeAntigravityPlanSteps(value: unknown): Array<{ step: string; status: "pending" | "inProgress" | "completed" }> {
  if (!Array.isArray(value)) return [];
  const steps: Array<{ step: string; status: "pending" | "inProgress" | "completed" }> = [];
  for (const entry of value) {
    if (steps.length >= MAX_PLAN_STEPS) break;
    if (typeof entry === "string") {
      const text = truncateUtf8Text(entry.trim(), MAX_PLAN_STEP_BYTES).text;
      if (text) steps.push({ step: text, status: "pending" });
      continue;
    }
    const item = rawObject(entry);
    const rawStep = [item.step, item.title, item.content, item.text, item.label]
      .find((candidate) => typeof candidate === "string" && candidate.trim().length > 0);
    if (typeof rawStep !== "string") continue;
    const text = truncateUtf8Text(rawStep.trim(), MAX_PLAN_STEP_BYTES).text;
    if (!text) continue;
    steps.push({ step: text, status: normalizeAntigravityPlanStatus(item.status) });
  }
  return steps;
}

function isAntigravityPlanTool(update: ToolCallUpdate, raw: Record<string, unknown>): boolean {
  if (Array.isArray(raw.steps)) return true;
  const title = typeof update.title === "string" ? update.title : "";
  return /\bupdate_steps\b/i.test(title);
}

function isAntigravityFocusTool(update: ToolCallUpdate, raw: Record<string, unknown>): boolean {
  if (typeof raw.focus === "string" && raw.focus.trim().length > 0) return true;
  const title = typeof update.title === "string" ? update.title : "";
  return /\bupdate_focus\b/i.test(title);
}

export class AntigravityAcpOutput {
  private count = 0;
  private bytes = 0;
  private messageIndex = 0;
  private text: string[] = [];
  private reasoning: string[] = [];
  private reasoningIndex = 0;
  private readonly tools = new Map<string, AntigravityToolState>();
  // 过程元工具（update_steps / update_focus）转为结构化计划和焦点提示，不产生空白工具行。
  private readonly planToolIds = new Set<string>();
  private readonly focusToolIds = new Set<string>();
  private lastFocusText = "";
  private readonly progress: AntigravityProgress;

  constructor(private readonly turnId: string, private readonly send: (event: AntigravityOutput) => void) {
    this.progress = new AntigravityProgress(turnId, send);
  }

  update(update: SessionUpdate): void {
    // 按本次输入计费，状态更新不重复计算已经保存的全文；单轮累计放宽至 32 MB，避免多文件大 Diff 误杀正常编码轮次。
    if (++this.count > 8192 || (this.bytes += Buffer.byteLength(JSON.stringify(update))) > MAX_ANTIGRAVITY_TURN_BYTES) {
      throw new AntigravityError("limit");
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
    if ((this.bytes += Buffer.byteLength(JSON.stringify(update))) > MAX_ANTIGRAVITY_TURN_BYTES) throw new AntigravityError("limit");
    const state = updateAntigravityTool(update, this.tools.get(update.toolCallId));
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
    this.planToolIds.clear();
    this.focusToolIds.clear();
    this.lastFocusText = "";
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
    const raw = rawObject(update.rawInput);
    if (this.planToolIds.has(update.toolCallId) || isAntigravityPlanTool(update, raw)) {
      if (this.planToolIds.size < MAX_TRACKED_META_TOOL_IDS) this.planToolIds.add(update.toolCallId);
      const steps = normalizeAntigravityPlanSteps(raw.steps);
      if (steps.length > 0) {
        const explanation = typeof raw.explanation === "string" && raw.explanation.trim()
          ? truncateUtf8Text(raw.explanation.trim(), 1000).text
          : undefined;
        this.emit("turn/plan/updated", { plan: steps, ...(explanation ? { explanation } : {}) });
      }
      return;
    }
    if (this.focusToolIds.has(update.toolCallId) || isAntigravityFocusTool(update, raw)) {
      if (this.focusToolIds.size < MAX_TRACKED_META_TOOL_IDS) this.focusToolIds.add(update.toolCallId);
      const focus = typeof raw.focus === "string" ? raw.focus.trim() : "";
      if (focus && focus !== this.lastFocusText) {
        this.lastFocusText = focus;
        this.emit("antigravity/notice", { message: truncateUtf8Text(focus, 12_000).text, noticeKind: "focus" });
      }
      return;
    }
    const previous = this.tools.get(update.toolCallId);
    const state = updateAntigravityTool(update, previous);
    this.tools.set(update.toolCallId, state);
    this.sendTool(update.toolCallId, state, state.status === "completed" || state.status === "failed"
      ? "item/completed" : previous ? "item/updated" : "item/started");
  }

  private sendTool(id: string, state: AntigravityToolState, eventType: string): void {
    const { item, fullFields } = projectAntigravityTool(`${this.turnId}:tool:${id}`, state);
    this.send({ eventType, chunk: "", jsonPayload: { sourceProvider: "antigravity", turnId: this.turnId, item }, fullFields });
  }

  private emit(eventType: string, fields: Extra, chunk = "", fullText?: string): void {
    this.send({ eventType, chunk, jsonPayload: { sourceProvider: "antigravity", turnId: this.turnId, ...fields },
      ...(fullText === undefined ? {} : { fullText }) });
  }
}
