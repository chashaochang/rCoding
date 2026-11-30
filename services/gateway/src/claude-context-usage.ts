export interface ClaudeContextUsage {
  usedTokens: number;
  modelContextWindow: number;
}

type ReadContext = (options: { detail: "summary" }) => Promise<unknown>;
type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : undefined;
const tokenCount = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : undefined;

/** modelUsage 是按模型索引的表；多模型结果不能随便取第一个子 Agent 的窗口。 */
export function extractClaudeContextWindow(message: unknown, model?: string): number | undefined {
  const usage = record(record(message)?.modelUsage);
  if (!usage) return undefined;
  const rows = Object.entries(usage).filter((entry): entry is [string, RecordValue] => Boolean(record(entry[1])));
  const selected = rows.find(([key, value]) => model && (key === model || value.canonicalModel === model))
    ?? (rows.length === 1 ? rows[0] : undefined);
  const size = tokenCount(selected?.[1].contextWindow);
  return size && size > 0 ? size : undefined;
}

function contextSnapshot(value: unknown): ClaudeContextUsage | undefined {
  const source = record(value);
  const usedTokens = tokenCount(source?.totalTokens ?? source?.total_tokens);
  const modelContextWindow = tokenCount(source?.rawMaxTokens ?? source?.raw_max_tokens ?? source?.maxTokens);
  if (usedTokens === undefined || !modelContextWindow) return undefined;
  return { usedTokens, modelContextWindow };
}

/**
 * 当前上下文与 result 的整轮消耗分开。只在 API/压缩边界读取 SDK summary，
 * 不额外调用逐分类计数 API；每个进程至多一个在途查询和一个合并计时器。
 */
export class ClaudeContextUsageObserver {
  latest?: ClaudeContextUsage;
  private lastMessageId?: string;
  private windowHint = 0;
  private epoch = 0;
  private disposed = false;
  private inFlight = false;
  private lastReadAt = 0;
  private pending?: { turnId: string; epoch: number };
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly read: ReadContext | undefined,
    private readonly onUpdate: (usage: ClaudeContextUsage, turnId: string) => void,
    private readonly minIntervalMs = 1000,
  ) {}

  observe(message: unknown, turnId: string, model?: string): void {
    const raw = record(message);
    if (!raw || this.disposed || raw.agent_id || raw.parent_tool_use_id) return;
    if (raw.type === "assistant") {
      const direct = contextSnapshot(raw.context_usage);
      if (direct) this.publish(direct, turnId);
      const id = record(raw.message)?.id;
      // 一个 API 响应的多个内容块共用 message.id，不能逐块发控制请求。
      if (typeof id !== "string" || id === this.lastMessageId) return;
      this.lastMessageId = id;
      this.request(turnId);
    } else if (raw.type === "system" && raw.subtype === "compact_boundary") {
      // 压缩前已发出的控制响应可能迟到，必须隔离，不能把旧高占用写回来。
      this.resetTurn();
      const usedTokens = tokenCount(record(raw.compact_metadata)?.post_tokens) ?? 0;
      // 没有 post_tokens 时先置未知，避免压缩后继续展示旧的高占用。
      this.publish({ usedTokens, modelContextWindow: this.latest?.modelContextWindow || this.windowHint }, turnId);
      this.request(turnId, true);
    } else if (raw.type === "result") {
      this.windowHint = extractClaudeContextWindow(raw, model) ?? this.windowHint;
      this.request(turnId, true);
    }
  }

  resetTurn(): void {
    this.epoch++;
    this.lastMessageId = undefined;
    this.pending = undefined;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  dispose(): void {
    this.disposed = true;
    this.resetTurn();
  }

  private publish(usage: ClaudeContextUsage, turnId: string): void {
    this.latest = usage;
    if (usage.modelContextWindow > 0) this.windowHint = usage.modelContextWindow;
    this.onUpdate(usage, turnId);
  }

  private request(turnId: string, force = false): void {
    if (!this.read || this.disposed) return;
    this.pending = { turnId, epoch: this.epoch };
    if (force) {
      this.lastReadAt = 0;
      if (this.timer) clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.drain();
  }

  private drain(): void {
    if (this.disposed || this.inFlight || this.timer || !this.pending || !this.read) return;
    const wait = this.minIntervalMs - (Date.now() - this.lastReadAt);
    if (wait > 0) {
      this.timer = setTimeout(() => { this.timer = undefined; this.drain(); }, wait);
      this.timer.unref?.();
      return;
    }
    const request = this.pending;
    this.pending = undefined;
    this.inFlight = true;
    this.lastReadAt = Date.now();
    // 不 await 消息消费循环；SDK 控制响应或异常都不能阻塞正文、工具输出和收尾。
    void Promise.resolve().then(() => this.read!({ detail: "summary" })).then((value) => {
      if (this.disposed || request.epoch !== this.epoch) return;
      const usage = contextSnapshot(value);
      if (usage) this.publish(usage, request.turnId);
    }).catch(() => {
      // 老 CLI 不支持此控制请求时保留未知/上次可靠快照，不伪造 200K 或回填整轮用量。
    }).finally(() => {
      this.inFlight = false;
      this.drain();
    });
  }
}
