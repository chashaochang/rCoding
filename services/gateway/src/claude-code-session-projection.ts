import type { ServerMessage } from './protocol.js';
import { claudeFileDiff, claudeRecord, type ClaudeFileDiff } from './claude-code-file-diff.js';

const MAX_TURNS = 32;
const MAX_TOOLS = 4096;
const MAX_INPUT_CHARS = 16 * 1024;
const MAX_CACHED_CHARS = 2 * 1024 * 1024;
interface ToolInput { toolName: string; path?: string; command?: string; backgroundTaskId?: string; }
export interface ClaudeToolSnapshot extends Partial<ClaudeFileDiff> {
  [key: string]: unknown;
  itemId: string;
  turnId: string;
  toolName: string;
  status: 'completed' | 'failed' | 'cancelled';
  command?: string;
  exitCode?: number;
  path?: string;
  diffFormat?: 'unified';
}
interface Turn { tools: Map<string, ToolInput>; settled: Set<string>; chars: number; }

/** 统计通道独立于 Timeline，只关联有稳定 ID 的调用与结果；缓存不保存文件全文。 */
export class ClaudeSessionProjection {
  private readonly turns = new Map<string, Turn>();
  private cachedChars = 0;
  reset(): void { this.turns.clear(); this.cachedChars = 0; }

  consume(message: unknown, turnId: string): ClaudeToolSnapshot[] {
    const raw = claudeRecord(message);
    if (!raw || !turnId || turnId.length > 1024) return [];
    if (raw.type === 'system' && raw.subtype === 'task_notification') return this.backgroundNotification(raw, turnId);
    if (!['assistant', 'user'].includes(String(raw.type))) return [];
    const content = claudeRecord(raw.message)?.content;
    if (!Array.isArray(content)) return [];
    let turn = this.turns.get(turnId);
    if (!turn) {
      turn = { tools: new Map(), settled: new Set(), chars: 0 };
      this.turns.set(turnId, turn);
      while (this.turns.size > MAX_TURNS) {
        const oldest = this.turns.keys().next().value!;
        this.cachedChars -= this.turns.get(oldest)!.chars;
        this.turns.delete(oldest);
      }
    }
    const namespace = typeof raw.parent_tool_use_id === 'string' ? raw.parent_tool_use_id : '';
    const snapshots: ClaudeToolSnapshot[] = [];
    const results = content.filter(block => claudeRecord(block)?.type === 'tool_result');
    for (const value of content) {
      const block = claudeRecord(value);
      if (!block) continue;
      const callId = raw.type === 'assistant' ? block.id : block.tool_use_id;
      if (typeof callId !== 'string' || !callId || callId.length > 1024 || namespace.length > 1024) continue;
      const itemId = JSON.stringify([namespace, callId]);
      if (turn.settled.has(itemId)) continue;
      if (raw.type === 'assistant' && block.type === 'tool_use') {
        const input = claudeRecord(block.input) ?? {};
        if (!turn.tools.has(itemId) && turn.tools.size + turn.settled.size >= MAX_TOOLS) continue;
        if (turn.tools.has(itemId)) continue;
        const tool = { toolName: String(block.name ?? 'unknown_tool').slice(0, 128).toLowerCase(),
          path: filePath(input.file_path ?? input.path ?? input.notebook_path), command: shortString(input.command) };
        const chars = itemId.length + tool.toolName.length + (tool.path?.length ?? 0) + (tool.command?.length ?? 0);
        if (this.cachedChars + chars > MAX_CACHED_CHARS) continue;
        turn.chars += chars; this.cachedChars += chars;
        turn.tools.set(itemId, tool);
        continue;
      }
      if (raw.type !== 'user' || block.type !== 'tool_result') continue;
      const tool = turn.tools.get(itemId);
      // 缺失调用时不可猜测工具类别或跨轮关联；超预算工具明确放弃统计。
      if (!tool) continue;
      const structured = claudeRecord(block.tool_use_result)
        ?? (results.length === 1 ? claudeRecord(raw.tool_use_result) : undefined) ?? {};
      const exitCode = [structured.exitCode, structured.exit_code, structured.code]
        .find(value => typeof value === 'number' && Number.isSafeInteger(value)) as number | undefined;
      const cancelled = structured.interrupted === true || structured.cancelled === true;
      const failed = block.is_error === true || structured.is_error === true || structured.success === false
        || structured.status === 'failed' || (tool.toolName === 'bash' && exitCode !== undefined && exitCode !== 0);
      if (tool.toolName === 'bash' && typeof structured.backgroundTaskId === 'string'
        && structured.backgroundTaskId && !failed && !cancelled) {
        // 后台启动回执不是命令终态，即使含 exitCode:0 也不能当测试通过。
        const taskId = structured.backgroundTaskId;
        if (!tool.backgroundTaskId && taskId.length <= 1024 && this.cachedChars + taskId.length <= MAX_CACHED_CHARS) {
          tool.backgroundTaskId = taskId;
          turn.chars += taskId.length; this.cachedChars += taskId.length;
        }
        continue;
      }
      const snapshot: ClaudeToolSnapshot = { toolName: tool.toolName, path: tool.path, command: tool.command, itemId, turnId,
        status: cancelled ? 'cancelled' : failed ? 'failed' : 'completed',
        ...(tool.toolName === 'bash' && exitCode !== undefined ? { exitCode } : {}) };
      if (['edit', 'write'].includes(tool.toolName) && snapshot.status === 'completed' && tool.path
        && structured.staged !== true && structured.status !== 'staged' && structured.type !== 'staged'
        && structured.fileChanged !== false && structured.changed !== false) {
        const diff = claudeFileDiff(structured, tool.path);
        if (diff) Object.assign(snapshot, diff, { diffFormat: 'unified' });
        // 只有明确成功的文件写入结论才允许无补丁统计；不从调用入参构造假 diff。
        else if (structured.type === 'create' || structured.type === 'update') {
          Object.assign(snapshot, { fileChanged: true, fileChangeKind: structured.type === 'create' ? 'created' : 'modified',
            diff: '', diffTruncated: true, insertions: 0, deletions: 0 });
        }
      }
      const released = tool.toolName.length + (tool.path?.length ?? 0) + (tool.command?.length ?? 0) + (tool.backgroundTaskId?.length ?? 0);
      this.cachedChars -= released; turn.chars -= released;
      turn.tools.delete(itemId);
      turn.settled.add(itemId);
      snapshots.push(snapshot);
    }
    return snapshots;
  }

  private backgroundNotification(raw: Record<string, unknown>, turnId: string): ClaudeToolSnapshot[] {
    const turn = this.turns.get(turnId);
    if (!turn || typeof raw.task_id !== 'string' || !['completed', 'failed', 'stopped'].includes(String(raw.status))) return [];
    let matched: [string, ToolInput] | undefined;
    // 任务通知可能不带父工具 ID：只在当前轮任务 ID 唯一时匹配，不跨轮猜测。
    for (const candidate of turn.tools) {
      if (candidate[1].backgroundTaskId !== raw.task_id) continue;
      if (matched) return [];
      matched = candidate;
    }
    if (!matched) return [];
    const [itemId] = matched;
    const [namespace, callId] = JSON.parse(itemId) as string[];
    if (typeof raw.tool_use_id === 'string' && raw.tool_use_id !== callId) return [];
    if (typeof raw.parent_tool_use_id === 'string' && raw.parent_tool_use_id !== namespace) return [];
    // SDK 通知通常只有 status，没有真实退出码；不能从 completed/summary 推导 0。
    return this.consume({ type: 'user', parent_tool_use_id: namespace,
      message: { content: [{ type: 'tool_result', tool_use_id: callId, is_error: raw.status === 'failed' }] },
      tool_use_result: { exitCode: raw.exitCode, exit_code: raw.exit_code, cancelled: raw.status === 'stopped' },
    }, turnId);
  }
}
function filePath(value: unknown): string | undefined {
  // 文件路径不能截成另一个可打开/撤销的路径。
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 ? value : undefined;
}
function shortString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value.slice(0, MAX_INPUT_CHARS) : undefined;
}

/** 共享消费者只读取这个统计快照，不生成 item/completed 或父时间线卡片。 */
export function claudeCompletedTool(message: ServerMessage): Record<string, any> | undefined {
  if (message.type !== 'session-output' || message.payload.eventType !== 'claude-code/toolSnapshot') return;
  const data = message.payload.jsonPayload;
  if (!data || !['completed', 'failed', 'cancelled'].includes(String(data.status)) || !data.itemId) return;
  const base = { id: `claude:${JSON.stringify([data.turnId, data.itemId])}`, status: data.status, toolName: data.toolName, path: data.path };
  if (data.toolName === 'bash') return { ...base, type: 'commandExecution', command: data.command,
    ...(Number.isInteger(data.exitCode) ? { exitCode: data.exitCode } : {}) };
  if (['edit', 'write'].includes(String(data.toolName)) && data.status === 'completed' && data.fileChanged === true
    && typeof data.path === 'string' && data.path.trim()) return { ...base, type: 'fileChange', changes: [{ path: data.path,
      status: data.fileChangeKind === 'created' ? 'added' : data.fileChangeKind === 'deleted' ? 'deleted' : 'modified',
      diff: data.diffFormat === 'unified' ? data.diff : '', insertions: data.insertions, deletions: data.deletions,
      diffTruncated: data.diffTruncated === true, replaceDiff: true,
    }] };
  return { ...base, type: 'claudeTool' };
}
