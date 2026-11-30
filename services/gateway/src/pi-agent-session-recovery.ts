import type { SessionTimelineEntry } from './session-history.js';
import type { PiAgentOutput } from './pi-agent-event-adapter.js';

export const PI_RECOVERY_MAX_EVENTS = 2000;

/** 只读近期有界快照；更早已加载的卡片由规范轮次终态在客户端收尾。 */
export function recoverPiPendingOutputs(entries: SessionTimelineEntry[], turnId: string): PiAgentOutput[] {
  const pending = new Map<string, PiAgentOutput>();
  for (const { message } of entries.slice(-PI_RECOVERY_MAX_EVENTS)) {
    if (message.type !== 'session-output') continue;
    const payload = message.payload;
    const data = payload.jsonPayload ?? {};
    if (data.turnId !== turnId) continue;
    const output = { eventType: payload.eventType ?? '', chunk: '', jsonPayload: data };
    let key = '', active = false;
    if (output.eventType === 'pi-agent/toolSnapshot' && typeof data.itemId === 'string') {
      key = 'tool:' + data.itemId; active = data.status === 'inProgress';
      output.jsonPayload = { ...data, status: 'cancelled', fileChanged: false };
    } else if (output.eventType === 'pi-agent/inputStatus' && typeof data.inputId === 'string') {
      key = 'input:' + data.inputId; active = data.status === 'queued';
      output.jsonPayload = { ...data, status: 'cancelled' };
    } else if (output.eventType === 'pi-agent/retryStatus') {
      key = 'retry'; active = data.status === 'running';
      output.jsonPayload = { ...data, status: 'failed' };
    } else if (['item/started', 'item/completed'].includes(output.eventType)) {
      const item = data.item as Record<string, unknown> | undefined;
      if (item?.type !== 'contextCompaction' || typeof item.id !== 'string') continue;
      key = 'compaction:' + item.id;
      active = output.eventType === 'item/started' && !['completed', 'failed', 'cancelled'].includes(String(item.status));
      output.eventType = 'item/completed';
      output.jsonPayload = { ...data, item: { ...item, status: 'cancelled', summary: '',
        error: 'Gateway 已重启，压缩未完成' } };
    }
    if (!key) continue;
    if (active) pending.set(key, output); else pending.delete(key);
  }
  return [...pending.values()];
}

export function latestPiTurnId(entries: SessionTimelineEntry[]): string | undefined {
  for (let index = entries.length - 1; index >= Math.max(0, entries.length - PI_RECOVERY_MAX_EVENTS); index--) {
    const message = entries[index].message;
    if (message.type === 'session-finished') break;
    if (message.type !== 'session-output') continue;
    const data = message.payload.jsonPayload;
    const id = data?.turnId;
    if (typeof id === 'string' && id) return id;
  }
  return undefined;
}
