import { piDiffPreview, piDiffCounts } from "./pi-agent-diff-preview.js";
import type { PiOutputEmitter } from './pi-agent-content-archive.js';
import { piTextSnapshot, PI_CONTENT_MAX_BYTES } from './pi-agent-text-content.js';

const LIMIT = 32_768;
export function piContentText(value: unknown): string { return piTextSnapshot(value).text; }
interface ToolState { toolName: string; command: string; path: string; lastOutputAt: number; output?: string; outputTruncated?: boolean }

/** SDK 工具更新是累计快照。独立协议避免旧客户端误作增量追加；终态始终强刷。 */
export class PiAgentToolEvents {
  private readonly active = new Map<string, ToolState>();
  constructor(private readonly turnId: string, private readonly emit: PiOutputEmitter,
    private readonly now = Date.now) {}

  close(cancelled: boolean): void {
    for (const [id, state] of this.active) {
      this.emit({ eventType: "pi-agent/toolSnapshot", chunk: "", jsonPayload: {
        itemId: id, turnId: this.turnId, toolName: state.toolName, command: state.command,
        path: state.path, output: state.output ?? "", outputTruncated: state.outputTruncated === true, status: cancelled ? "cancelled" : "failed",
      } });
    }
    this.active.clear();
  }

  handle(event: any): void {
    const id = typeof event.toolCallId === "string" ? event.toolCallId.slice(0, 256) : "";
    if (!id) return;
    const str = (v: unknown) => typeof v === "string" ? v.slice(0, LIMIT) : "";
    const ended = event.type === "tool_execution_end";
    const start = event.type === "tool_execution_start";
    let state = this.active.get(id);
    if (start) {
      state = { toolName: str(event.toolName), command: str(event.args?.command), path: str(event.args?.path), lastOutputAt: -Infinity };
      // 防御畸形 SDK 事件；终态会删除，正常工具循环不会随历史增长。
      if (this.active.size >= 128) this.active.delete(this.active.keys().next().value!);
      this.active.set(id, state);
    }
    state ??= { toolName: str(event.toolName), command: "", path: "", lastOutputAt: -Infinity };
    if (!start && !ended && this.now() - state.lastOutputAt < 100) return;
    const result = ended ? event.result : event.partialResult;
    const snapshot = piTextSnapshot(result?.content);
    const output = snapshot.text;
    state.output = output;
    state.outputTruncated = snapshot.truncated;
    const exitCode = result?.structuredContent?.exit_code;
    const failed = event.isError === true || result?.isError === true || (Number.isInteger(exitCode) && exitCode !== 0);
    if (!start && !ended) state.lastOutputAt = this.now();
    const status = ended ? (failed ? "failed" : "completed") : "inProgress";
    this.emit({ eventType: "pi-agent/toolSnapshot", chunk: "", jsonPayload: {
      itemId: id, turnId: this.turnId, toolName: state.toolName, command: state.command,
      path: state.path, output, outputTruncated: snapshot.truncated, status,
      ...(Number.isInteger(exitCode) ? { exitCode } : {}),
      ...(ended && !failed && ["edit", "write"].includes(state.toolName) ? {
        // edit.patch 是 SDK 实际写入后的标准补丁，不能把请求参数假冒执行结果。
        ...piDiffPreview(result?.details), ...piDiffCounts(result?.details), diffContent: result?.details?.diffContent, fileChanged: result?.details?.fileChangeKind !== "unchanged",
        fileChangeKind: ["created", "modified", "unchanged"].includes(result?.details?.fileChangeKind)
          ? result.details.fileChangeKind : "modified",
        diffUnavailable: result?.details?.diffUnavailable === true,
      } : {}),
    } }, ended && snapshot.truncated ? (() => {
      const full = piTextSnapshot(result?.content, PI_CONTENT_MAX_BYTES);
      return !full.truncated ? { itemId: id, field: 'output' as const, target: 'payload' as const, text: full.text } : undefined;
    })() : undefined);
    if (ended) this.active.delete(id);
  }
}
