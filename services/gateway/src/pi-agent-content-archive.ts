import { createHash } from 'node:crypto';
import type { AgentContentStore } from './agent-content-store.js';
import type { TimelineItem } from './agent-runtime-event.js';
import type { PiAgentOutput } from './pi-agent-event-adapter.js';
import { PI_CONTENT_MAX_BYTES } from './pi-agent-text-content.js';

export interface PiContentSource {
  itemId: string;
  field: 'text' | 'output' | 'summary';
  target: 'item' | 'payload';
  text: string;
}
export type PiOutputEmitter = (output: PiAgentOutput, source?: PiContentSource) => void;

let activeArchives = 0;
/** 只归档终态长正文；落盘后发引用，避免累计快照反复写入大对象。 */
export class PiAgentContentArchive {
  private readonly pending = new Set<Promise<void>>();
  constructor(private readonly store: AgentContentStore | undefined,
    private readonly sessionId: string, private readonly turnId: string,
    private readonly deliver: (output: PiAgentOutput) => void) {}

  handle(output: PiAgentOutput, source?: PiContentSource): void {
    if (!source || !this.store || source.text.length > PI_CONTENT_MAX_BYTES
      || Buffer.byteLength(source.text) > PI_CONTENT_MAX_BYTES || activeArchives >= 8) {
      this.deliver(output); return;
    }
    activeArchives++;
    const store = this.store;
    const task = (async () => {
      let reference;
      try {
        const itemId = 'pi-content-' + createHash('sha256')
          .update(JSON.stringify([this.turnId, source.itemId, source.field])).digest('hex');
        const at = new Date().toISOString();
        const item: TimelineItem = { itemId, sessionId: this.sessionId, turnId: this.turnId,
          kind: 'assistant-message', status: 'completed', text: source.text,
          createdAt: at, updatedAt: at, firstSequence: 0, lastSequence: 0 };
        const saved = store.capture({ type: 'timeline', eventId: itemId, sessionId: this.sessionId,
          turnId: this.turnId, occurredAt: at, mutation: { operation: 'create', itemId, item } }, item, ['text']);
        await store.flush(this.sessionId);
        reference = saved.contentRefs?.text;
      } catch {
        // 归档失败不改变模型/工具结果，客户端根据截断标记明确提示未保留。
      }
      if (!reference) { this.deliver(output); return; }
      const data = output.jsonPayload ?? {};
      const target = source.target === 'item' ? data.item as Record<string, unknown> : data;
      const next = { ...target, [source.field + 'Content']: reference };
      this.deliver({ ...output, jsonPayload: source.target === 'item' ? { ...data, item: next } : next });
    })().finally(() => { activeArchives--; this.pending.delete(task); });
    this.pending.add(task);
  }

  async flush(): Promise<void> { await Promise.all(this.pending); }
}
