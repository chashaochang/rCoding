import { createHash } from 'node:crypto';
import type { AgentContentStore } from './agent-content-store.js';
import type { TimelineItem } from './agent-runtime-event.js';
import { piDiffPreview } from './pi-agent-diff-preview.js';

let activeArchives = 0;
/** 只观察已执行结果；引用必须等正文和索引落盘后再进入可回放事件。 */
export class PiAgentDiffArchive {
  private readonly pending = new Set<Promise<void>>();
  constructor(private readonly store: AgentContentStore | undefined,
    private readonly sessionId: string, private readonly turnId: string) {}

  handle(event: any, deliver: (event: any) => void): void {
    const patch = event.result?.details?.patch;
    if (!this.store || event.type !== 'tool_execution_end' || event.isError || event.result?.isError
      || !['edit', 'write'].includes(event.toolName) || typeof patch !== 'string'
      || !piDiffPreview({ patch }).diffTruncated || patch.length > 4 * 1024 * 1024
      || Buffer.byteLength(patch) > 4 * 1024 * 1024 || activeArchives >= 8) {
      deliver(event); return;
    }
    activeArchives++;
    const store = this.store;
    const task = (async () => {
      let reference;
      try {
        // 不用工具路径作存储路径，完整 toolCallId 参与摘要，轮次不同也不会覆盖。
        const itemId = 'pi-diff-' + createHash('sha256').update(JSON.stringify([this.turnId, event.toolCallId])).digest('hex');
        const at = new Date().toISOString();
        const item: TimelineItem = { itemId, sessionId: this.sessionId, turnId: this.turnId,
          kind: 'assistant-message', status: 'completed', text: patch,
          createdAt: at, updatedAt: at, firstSequence: 0, lastSequence: 0 };
        const saved = store.capture({ type: 'timeline', eventId: itemId, sessionId: this.sessionId,
          turnId: this.turnId, occurredAt: at, mutation: { operation: 'create', itemId, item } }, item, ['text']);
        await store.flush(this.sessionId);
        reference = saved.contentRefs?.text;
      } catch {
        // 磁盘或预算故障只影响审阅，不能把成功工具改成失败；无引用时保留截断提示。
      }
      deliver(reference ? { ...event, result: { ...event.result,
        details: { ...event.result.details, diffContent: reference } } } : event);
    })().finally(() => { activeArchives--; this.pending.delete(task); });
    this.pending.add(task);
  }

  async flush(): Promise<void> { await Promise.all(this.pending); }
}
