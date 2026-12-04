type RecordValue = Record<string, unknown>;
type TextPhase = "space" | "dot" | "other";

interface TextBlock {
  phase: TextPhase;
  complete: boolean;
}

interface MessageState {
  scope: string;
  hasTool: boolean;
  closed: boolean;
  suppressed: boolean;
  visibleText: boolean;
  blocks: Map<number, TextBlock>;
}

interface PendingRecord {
  raw: RecordValue;
  state?: MessageState;
  block?: TextBlock;
  assistantDots?: Set<number>;
  bytes: number;
}

export interface ClaudeToolDotFilterOptions {
  maxBufferedRecords?: number;
  maxBufferedBytes?: number;
  maxMessages?: number;
  maxBlocksPerMessage?: number;
}

/**
 * 每个 Query 独享，只供展示路径使用；绝不能把输出回填 SDK 历史、usage 或投影。
 * 只延迟仍可能是独立句点的文本，确定不是句点后立即按原顺序放行。
 * message_stop 不是 SDK assistant 分块快照的终点，因此保留同 id 的工具证据，
 * 直到下一模型消息或 result/error/flush 才对没有工具证据的句点 fail-open。
 */
export class ClaudeToolDotFilter {
  private readonly limits: Required<ClaudeToolDotFilterOptions>;
  private readonly messages = new Map<string, MessageState>();
  private readonly streams = new Map<string, MessageState>();
  private readonly latest = new Map<string, MessageState>();
  private queue: PendingRecord[] = [];
  private queuedBytes = 0;
  private bypass = false;
  private lastRoot?: MessageState;

  constructor(options: ClaudeToolDotFilterOptions = {}) {
    this.limits = {
      maxBufferedRecords: positive(options.maxBufferedRecords, 2048),
      maxBufferedBytes: positive(options.maxBufferedBytes, 1024 * 1024),
      maxMessages: positive(options.maxMessages, 128),
      maxBlocksPerMessage: positive(options.maxBlocksPerMessage, 256),
    };
  }

  push(raw: RecordValue): RecordValue[] {
    const event = asRecord(raw.event);
    const boundary = raw.type === "result" || raw.type === "error"
      || (raw.type === "assistant" && raw.error !== undefined)
      || (raw.type === "stream_event" && event?.type === "error");
    if (this.bypass) {
      if (boundary) this.reset();
      return [raw];
    }

    const scope = scopeOf(raw);
    const message = asRecord(raw.type === "assistant" ? raw.message : event?.message);
    const startsMessage = raw.type === "assistant"
      || (raw.type === "stream_event" && event?.type === "message_start");
    let state = this.streams.get(scope);
    if (startsMessage) {
      const id = typeof message?.id === "string" && message.id.length > 0 ? message.id : undefined;
      // 缺 id 不借用上一条回复的工具证据；所有不确定输入都原样放行。
      if (!id) {
        const previous = this.latest.get(scope);
        if (previous) previous.closed = true;
        this.streams.delete(scope);
        if (!raw.parent_tool_use_id) this.lastRoot = undefined;
        state = undefined;
      } else {
        const key = JSON.stringify([scope, id]);
        if (key.length > 4096) return this.failOpen(raw, boundary);
        state = this.messages.get(key);
        if (!state) {
          if (this.messages.size >= this.limits.maxMessages) return this.failOpen(raw, boundary);
          const previous = this.latest.get(scope);
          if (previous) previous.closed = true;
          state = { scope, hasTool: false, closed: false, suppressed: false, visibleText: false, blocks: new Map() };
          this.messages.set(key, state);
          this.latest.set(scope, state);
          if (!raw.parent_tool_use_id) this.lastRoot = state;
        }
        if (raw.type === "stream_event") this.streams.set(scope, state);
      }
    }

    const pending: PendingRecord = { raw, state, bytes: 0 };
    if (raw.type === "assistant" && state) {
      const content = Array.isArray(message?.content) ? message.content : [];
      if (content.length > this.limits.maxBlocksPerMessage) return this.failOpen(raw, boundary);
      state.hasTool ||= content.some((block) => isTool(asRecord(block)));
      for (const [index, value] of content.entries()) {
        const block = asRecord(value);
        if (block?.type !== "text" || typeof block.text !== "string") continue;
        if (block.text.trim() === ".") {
          (pending.assistantDots ??= new Set()).add(index);
        } else if (block.text.trim()) {
          state.visibleText = true;
        }
      }
    } else if (raw.type === "stream_event" && state && event) {
      const index = typeof event.index === "number" && Number.isInteger(event.index) ? event.index : undefined;
      if (event.type === "content_block_start" && index !== undefined) {
        const block = asRecord(event.content_block);
        state.hasTool ||= isTool(block);
        if (state.blocks.size >= this.limits.maxBlocksPerMessage) return this.failOpen(raw, boundary);
        // 索引复用属于异常输入，不能把前一块的判断应用到新块。
        if (state.blocks.has(index)) return this.failOpen(raw, boundary);
        if (block?.type === "text") {
          const text = typeof block.text === "string" ? block.text : "";
          pending.block = { phase: advance("space", text), complete: false };
          state.blocks.set(index, pending.block);
          if (pending.block.phase === "other") state.visibleText = true;
        }
      } else if (index !== undefined) {
        pending.block = state.blocks.get(index);
        if (pending.block && event.type === "content_block_delta") {
          const delta = asRecord(event.delta);
          if (delta?.type === "text_delta" && typeof delta.text === "string") {
            pending.block.phase = advance(pending.block.phase, delta.text);
            if (pending.block.phase === "other") state.visibleText = true;
          }
        } else if (pending.block && event.type === "content_block_stop") {
          pending.block.complete = true;
        }
      }
      if (event.type === "message_stop") {
        // 已完整停止的块可判断，未收到 block_stop 的块仍必须 fail-open。
        this.streams.delete(scope);
      }
    }

    this.queue.push(pending);
    if (boundary) {
      const output = this.drain(true);
      const last = output[output.length - 1];
      // result 没有模型 message.id，只允许最新根回复的已确认过滤证据；
      // 新模型消息、普通文本或子任务的句点不能触发这个 fallback 抑制。
      if (raw.type === "result" && last === raw && typeof raw.result === "string"
        && raw.result.trim() === "." && this.lastRoot?.suppressed
        && !this.lastRoot.visibleText && this.lastRoot.scope === scope) {
        output[output.length - 1] = { ...raw, result: "" };
      }
      this.reset();
      return output;
    }

    const output = this.drain(false);
    // 只序列化真正滞留的记录；正常长文本 delta 不做复制或 JSON 编解码。
    if (this.queue[this.queue.length - 1] === pending) {
      try {
        pending.bytes = JSON.stringify(raw).length * 2;
      } catch {
        return [...output, ...this.failOpen()];
      }
      this.queuedBytes += pending.bytes;
      if (this.queue.length > this.limits.maxBufferedRecords || this.queuedBytes > this.limits.maxBufferedBytes) {
        return [...output, ...this.failOpen()];
      }
    }
    return output;
  }

  /** Query 退出时先把返回记录送进显示路径，再 finalize adapter；重复调用安全。 */
  flush(): RecordValue[] {
    const output = this.drain(true);
    this.reset();
    return output;
  }

  private drain(force: boolean): RecordValue[] {
    const output: RecordValue[] = [];
    let consumed = 0;
    for (const entry of this.queue) {
      const { raw, state, block, assistantDots } = entry;
      const candidate = block && block.phase !== "other";
      const completeDot = block?.complete && block.phase === "dot";
      const unresolved = state && !state.closed && (
        (candidate && (!block.complete || (completeDot && !state.hasTool)))
        || (assistantDots && !state.hasTool)
      );
      if (!force && unresolved) break;
      consumed += 1;
      this.queuedBytes -= entry.bytes;
      if (state?.hasTool && completeDot) {
        state.suppressed = true;
        continue;
      }
      if (state?.hasTool && assistantDots) {
        const message = asRecord(raw.message)!;
        const content = message.content as unknown[];
        state.suppressed = true;
        // 保留数组位置但不留下 text/content；adapter 与 legacy 都会忽略占位块。
        output.push({ ...raw, message: { ...message, content: content.map((value, index) =>
          assistantDots.has(index) ? { type: "rcoding_suppressed_text" } : value) } });
      } else {
        if (state && (completeDot || assistantDots)) state.visibleText = true;
        if (candidate && !block.complete) {
          // 边界已让不完整块原样流出，此后迟到 stop 不能再只删除它的尾部。
          if (state && block.phase === "dot") state.visibleText = true;
          block.phase = "other";
        }
        output.push(raw);
      }
    }
    if (consumed) this.queue.splice(0, consumed);
    return output;
  }

  private failOpen(raw?: RecordValue, boundary = false): RecordValue[] {
    // 达到任一上限就整段原样释放，并在本轮剩余时间旁路，避免部分流被二次过滤。
    const output = this.queue.map((entry) => entry.raw);
    if (raw) output.push(raw);
    this.reset();
    this.bypass = !boundary;
    return output;
  }

  private reset(): void {
    this.queue = [];
    this.queuedBytes = 0;
    this.messages.clear();
    this.streams.clear();
    this.latest.clear();
    this.lastRoot = undefined;
    this.bypass = false;
  }
}

function asRecord(value: unknown): RecordValue | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : undefined;
}

function isTool(block: RecordValue | undefined): boolean {
  return block?.type === "tool_use" || block?.type === "server_tool_use";
}

function scopeOf(raw: RecordValue): string {
  return JSON.stringify([raw.session_id ?? null, raw.parent_tool_use_id ?? null]);
}

function advance(phase: TextPhase, text: string): TextPhase {
  if (phase === "other") return phase;
  const trimmed = text.trim();
  if (!trimmed) return phase;
  return phase === "space" && trimmed === "." ? "dot" : "other";
}

function positive(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback;
}
