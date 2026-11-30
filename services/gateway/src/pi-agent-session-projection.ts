import type { ServerMessage } from './protocol.js';

/** 只投影已完成操作，稳定键包含轮次，累计快照不生成重复命令/变更。 */
export function piCompletedTool(message: ServerMessage): Record<string, any> | undefined {
  if (message.type !== 'session-output' || message.payload.eventType !== 'pi-agent/toolSnapshot') return;
  const data = message.payload.jsonPayload;
  if (!data || !['completed', 'failed', 'cancelled'].includes(String(data.status)) || !data.itemId) return;
  const id = `pi:${data.turnId}:${data.itemId}`;
  const base = { id, status: data.status, toolName: data.toolName, path: data.path };
  if (data.toolName === 'bash' || data.toolName === 'powershell') return {
    ...base, type: 'commandExecution', command: data.command,
    ...(Number.isInteger(data.exitCode) ? { exitCode: data.exitCode } : {}),
  };
  if (['edit', 'write'].includes(String(data.toolName)) && data.status === 'completed'
    && data.fileChanged === true && typeof data.path === 'string' && data.path.trim()) return {
    ...base, type: 'fileChange', changes: [{ path: data.path,
      status: data.fileChangeKind === 'created' ? 'added' : 'modified',
      diff: data.diffFormat === 'unified' ? data.diff : '', insertions: data.insertions, deletions: data.deletions,
      diffTruncated: data.diffTruncated === true, diffContentRef: (data.diffContent as any)?.contentRef,
      replaceDiff: true,
    }],
  };
  return { ...base, type: 'piTool' };
}
