import { AgentTimelineProjector } from "./agent-timeline-projector.js";
import type { TimelineItem } from "./agent-runtime-event.js";
import { truncateUtf8Text } from "./agent-runtime-sanitize.js";
import { ClaudeSdkTimelineAdapter } from "./claude-sdk-timeline-adapter.js";

const MAX_TEXT_BYTES = 32 * 1024;

/** 只保存当前模型消息的可见文字；工具生命周期由子任务路由管理。 */
export class ClaudeTaskTextTimeline {
  private adapter = new ClaudeSdkTimelineAdapter();
  private projector = new AgentTimelineProjector(512, { maxItems: 128, maxBytes: 2 * 1024 * 1024 });
  private messageId = "";
  private readonly emitted = new Map<string, { length: number; at: number }>();

  consume(raw: Record<string, unknown>, threadId: string, turnId: string): TimelineItem[] {
    const event = raw.event as Record<string, unknown> | undefined;
    const message = (raw.type === "stream_event" ? event?.message : raw.message) as Record<string, unknown> | undefined;
    const nextId = typeof message?.id === "string" ? message.id : "";
    if (nextId && nextId !== this.messageId) {
      this.adapter = new ClaudeSdkTimelineAdapter();
      this.projector = new AgentTimelineProjector(512, { maxItems: 128, maxBytes: 2 * 1024 * 1024 });
      this.emitted.clear();
      this.messageId = nextId;
    }
    // 不把工具参数流复制进文字适配器，避免大文件写入参数占用双份内存。
    const block = event?.content_block as Record<string, unknown> | undefined;
    const delta = event?.delta as Record<string, unknown> | undefined;
    if (block && !["text", "thinking", "redacted_thinking"].includes(String(block.type))) return [];
    if (delta && !["text_delta", "thinking_delta"].includes(String(delta.type))) return [];
    const input = raw.type === "assistant" ? { ...raw, message: { ...message,
      content: (Array.isArray(message?.content) ? message.content : []).filter((entry) =>
        ["text", "thinking", "redacted_thinking"].includes(String(entry?.type))),
    } } : raw;
    const mutations = this.adapter.translate(input, { sessionId: threadId, providerSessionId: threadId, turnId });
    const changed = new Map<string, TimelineItem>();
    for (const mutation of mutations) {
      if (mutation.type !== "timeline") continue;
      const result = this.projector.apply(mutation);
      const item = result.item;
      if (!item || (item.kind !== "assistant-message" && item.kind !== "reasoning")) continue;
      const limited = truncateUtf8Text(item.text, MAX_TEXT_BYTES);
      if (limited.truncated) item.text = `${limited.text}\n[内容过长，后续文字已省略]`;
      this.projector.replaceMaterializedItem(item);
      changed.set(item.itemId, item);
    }
    const now = Date.now();
    return [...changed.values()].filter((item) => {
      const length = "text" in item ? item.text.length : 0;
      const previous = this.emitted.get(item.itemId);
      const terminal = raw.type === "assistant" || event?.type === "content_block_stop";
      // 每次发送自包含快照；密集 token 按 100ms/512 字合并，终态不节流。
      if (!terminal && previous && now - previous.at < 100 && Math.abs(length - previous.length) < 512) return false;
      this.emitted.set(item.itemId, { length, at: now });
      return true;
    });
  }

  finalize(status: "completed" | "failed" | "cancelled"): TimelineItem[] {
    return this.projector.latest(128).filter((item) =>
      (item.kind === "assistant-message" || item.kind === "reasoning") && item.status === "streaming",
    ).map((item) => ({ ...item, status } as TimelineItem));
  }
}
