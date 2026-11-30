const MAX_TASKS = 1024;
const TERMINAL = new Set(["completed", "failed", "stopped", "killed", "paused"]);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const key = (value: unknown): string => typeof value === "string" && value.length <= 200 ? value : "";

/**
 * 仅追踪生命周期，不保留正文。详情列表的20项显示上限不能决定整个会话是否结束。
 * 完整快照使用替换语义；超出1024项时保守阻止成功收尾，直到有界快照恢复。
 */
export class ClaudeBackgroundActivity {
  private readonly active = new Map<string, string>();
  private readonly ended = new Map<string, string>();
  private overflow = false;
  private snapshotMode = false;

  get running(): boolean {
    return this.overflow || this.active.size > 0;
  }

  consume(message: Record<string, unknown>): void {
    if (message.type === "system" && message.subtype === "background_tasks_changed") {
      if (!Array.isArray(message.tasks)) return;
      this.snapshotMode = true;
      this.active.clear();
      this.ended.clear();
      this.overflow = message.tasks.length > MAX_TASKS;
      for (const raw of message.tasks.slice(0, MAX_TASKS)) {
        const task = record(raw);
        if (task.ambient === true || task.skip_transcript === true) continue;
        const id = key(task.task_id);
        if (id) this.active.set(id, key(task.run_id));
      }
      return;
    }
    // SDK不保证快照与边沿顺序；确认支持快照后只使用权威集合，不再混入旧回执。
    if (this.snapshotMode) return;
    if (message.type === "system" && typeof message.subtype === "string" && message.subtype.startsWith("task_")) {
      const id = key(message.task_id);
      if (!id) return;
      const run = key(message.run_id);
      if (message.ambient === true || message.skip_transcript === true) {
        // ambient是分类而非终态，不能阻止同一run后续变为有效活动。
        this.active.delete(id);
        return;
      }
      if (message.subtype === "task_started") {
        this.start(id, run);
      } else if (message.subtype === "task_notification" && TERMINAL.has(String(message.status))) {
        this.finish(id, run);
      } else if (message.subtype === "task_updated" && TERMINAL.has(String(record(message.patch).status))) {
        this.finish(id, run);
      }
      return;
    }
    // 旧 CLI 可能只有后台启动回执，没有 task_started；不把 exitCode:0 当完成。
    if (message.type === "user") {
      const content = record(message.message).content;
      if (!Array.isArray(content)) return;
      const results = content.filter((value) => record(value).type === "tool_result");
      for (const raw of results.slice(0, MAX_TASKS)) {
        const block = record(raw);
        const result = record(block.tool_use_result ?? (results.length === 1 ? message.tool_use_result : undefined));
        const id = key(result.backgroundTaskId);
        if (id && block.is_error !== true && result.interrupted !== true) this.start(id, "");
      }
    }
  }

  private start(id: string, run: string): void {
    const ended = this.ended.get(id);
    const active = this.active.get(id);
    // 不让迟到启动回执或旧 run 复活任务；只有明确更新的 run 才重开。
    if (ended !== undefined && (!run || run <= ended)) return;
    if (active !== undefined && (!run || run < active)) return;
    if (!this.active.has(id) && this.active.size >= MAX_TASKS) {
      this.overflow = true;
      return;
    }
    this.active.set(id, run);
  }

  private finish(id: string, run: string): void {
    const active = this.active.get(id);
    const ended = this.ended.get(id);
    if (active && (!run || run < active)) return;
    if (ended && (!run || run < ended)) return;
    this.active.delete(id);
    this.ended.set(id, run);
    if (this.ended.size > MAX_TASKS) this.ended.delete(this.ended.keys().next().value!);
  }
}
