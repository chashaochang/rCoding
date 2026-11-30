import { translateClaudeSubagentTask, type ClaudeSubagentTaskUpdate } from "./claude-subagent-task-events.js";
import { buildClaudeToolDetail, mergeClaudeToolResult, extractClaudeToolResultText } from "./claude-sdk-tool-detail.js";
import type { ToolTimelineDetail } from "./agent-runtime-event.js";
import { ClaudeTaskTextTimeline } from "./claude-task-text-timeline.js";
import { boundedClaudeTaskValue } from "./claude-task-detail-value.js";

export interface ClaudeDetailOutput {
  agentId: string;
  threadId: string;
  turnId: string;
  eventType: string;
  jsonPayload: Record<string, unknown>;
}
interface Task {
  id: string;
  threadId: string;
  turnId: string;
  kind: "local_agent" | "local_bash";
  aliases: Set<string>;
  status: "running" | "completed" | "failed" | "interrupted";
  runId?: string;
  resumed?: boolean;
  toolId?: string;
  textTimeline?: ClaudeTaskTextTimeline;
}
interface Tool {
  id: string;
  name: string;
  input: unknown;
  task?: Task;
  turnId: string;
  output?: string;
  detail?: ToolTimelineDetail;
  error?: string;
  elapsedSeconds?: number;
  status: string;
  createdAt?: string;
  exitCode?: number;
  agentAlias?: string;
  /** Bash 的后台启动回执不是命令终态，须等待 task_notification。 */
  awaitingBackground?: boolean;
}
export interface ClaudeDetailBatch {
  /** true 表示消息属于子任务或未知子消息，不允许继续进入父 Timeline。 */
  isolated: boolean;
  updates: Array<{ turnId: string; update: ClaudeSubagentTaskUpdate }>;
  outputs: ClaudeDetailOutput[];
}
const MAX_TASKS = 20;
const MAX_TOOLS = 256;
const MAX_PENDING = 64;
const MAX_TEXT = 32 * 1024;
const MAX_INPUT = 64 * 1024;
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown): string => typeof value === "string" ? value : "";
const id = (value: unknown): string => text(value).slice(0, 200);
function bounded(value: string, max = MAX_TEXT): string {
  return value.length > max ? `${value.slice(0, max)}\n[内容过长，已截断]` : value;
}
function contentText(value: unknown): string {
  return bounded(extractClaudeToolResultText(value));
}
function boundedInput(value: unknown): unknown {
  return boundedClaudeTaskValue(value, MAX_INPUT);
}

/**
 * 每个 SDK 进程独享路由状态，不查询磁盘或其他会话。旧轮次映射保留为终态墓碑，
 * 防止暖进程迟到消息被挂到新轮次；最多 20 个任务、256 个工具、64 条待关联消息。
 */
export class ClaudeTaskDetailRouter {
  private readonly tasks = new Map<string, Task>();
  private readonly aliases = new Map<string, Task>();
  private readonly tools = new Map<string, Tool>();
  private readonly pending: Array<{ message: Record<string, unknown>; turnId: string }> = [];
  private readonly seen = new Set<string>();

  /** 只导出当前运行的 Agent；后台命令和旧 run 的线程不能作为停止目标。 */
  stoppableAgents(): Array<{ taskId: string; threadId: string }> {
    return [...this.tasks.values()]
      .filter((task) => task.kind === "local_agent" && task.status === "running")
      .map((task) => ({ taskId: task.id, threadId: task.threadId }));
  }

  ownerTurnId(message: Record<string, unknown>, fallback: string): string {
    const resumed = this.aliases.get(id(message.task_id));
    if (message.subtype === "task_started" && resumed?.runId && id(message.run_id) > resumed.runId) return fallback;
    for (const value of [message.parent_tool_use_id, message.agent_id, message.task_id, message.tool_use_id]) {
      const task = this.aliases.get(id(value)) ?? this.tools.get(id(value))?.task;
      if (task) return task.turnId;
    }
    const content = record(message.message).content;
    if (message.type === "user" && Array.isArray(content)) {
      for (const block of content) {
        const tool = this.tools.get(id(record(block).tool_use_id));
        if (tool?.task) return tool.turnId;
      }
    }
    return fallback;
  }

  consume(message: Record<string, unknown>, turnId: string): ClaudeDetailBatch {
    turnId = this.ownerTurnId(message, turnId);
    const batch: ClaudeDetailBatch = { isolated: false, updates: [], outputs: [] };
    const parent = id(message.parent_tool_use_id);
    const agent = id(message.agent_id);
    const taskId = id(message.task_id);
    const isTaskEvent = message.type === "system" && text(message.subtype).startsWith("task_");
    if (isTaskEvent) {
      batch.isolated = true;
      if (message.ambient === true || message.skip_transcript === true) return batch;
      let task = this.aliases.get(taskId) ?? this.aliases.get(id(message.tool_use_id));
      if (message.subtype === "task_started") {
        const kind = message.task_type ?? (message.subagent_type ? "local_agent" : undefined);
        if (kind !== "local_agent" && kind !== "local_bash") return batch;
        const runId = id(message.run_id);
        if (task?.runId && runId && runId < task.runId) return batch;
        if (task?.runId && runId > task.runId) {
          // SDK 允许同 task_id 恢复：只有可比较的新 run_id 才开启新运行，旧工具别名不得串线。
          for (const alias of task.aliases) this.aliases.delete(alias);
          task.aliases.clear();
          for (const [key, tool] of this.tools) if (tool.task === task) this.tools.delete(key);
          task.status = "running";
          task.turnId = turnId;
          task.runId = runId;
          task.resumed = true;
          task.toolId = undefined;
          task.textTimeline = undefined;
          task.threadId = `claude-task-${turnId}-${encodeURIComponent(taskId)}-${encodeURIComponent(runId)}`;
        }
        if (!task) task = this.create(taskId, kind, turnId, batch);
        if (!task) return batch;
        if (task.resumed && !runId) return batch;
        // 已结束任务的迟到 started/progress 不能复活，更不能改写其轮次。
        if (task.turnId !== turnId || task.status !== "running") return batch;
        task.runId ??= id(message.run_id) || undefined;
        task.toolId ??= id(message.tool_use_id) || undefined;
        for (const alias of [taskId, id(message.tool_use_id), agent]) this.bind(task, alias);
        const spawningTool = this.tools.get(task.toolId ?? "");
        if (spawningTool?.agentAlias) this.bind(task, spawningTool.agentAlias);
        const known = new Set([taskId]);
        const update = translateClaudeSubagentTask({ ...message, task_type: "local_agent" }, known)!;
        this.update(task, update, batch);
        const description = [text(message.description), text(message.prompt)].filter(Boolean).join("\n\n");
        this.message(task, "task", description || (kind === "local_bash" ? "后台命令" : "子 Agent 任务"), batch);
        if (kind === "local_bash") {
          this.message(task, "capture", "此处显示任务摘要和可获取的工具输出。重定向到文件的日志不一定包含在内。", batch);
          const tool = this.tools.get(task.toolId ?? "");
          if (tool) {
            tool.task = task;
            this.toolOutput(tool, task, batch);
          }
        }
        if (kind === "local_agent" && spawningTool?.output) this.message(task, "tool-result", spawningTool.output, batch);
        this.drain(task, batch);
        return batch;
      }
      if (!task) {
        this.defer(message, turnId);
        return batch;
      }
      if (task.resumed && !id(message.run_id)) return batch;
      if (task.runId && id(message.run_id) && task.runId !== id(message.run_id)) return batch;
      if (task.turnId !== turnId) return batch;
      for (const alias of [taskId, id(message.tool_use_id), agent]) this.bind(task, alias);
      const update = translateClaudeSubagentTask({ ...message, task_id: task.id }, new Set([task.id]));
      if (!update) return batch;
      if (task.status !== "running" && update.status === "running") return batch;
      // notification 可能晚于 task_updated：仍接收最终摘要，但不允许终态互相覆盖。
      if (task.status !== "running" && update.status !== task.status) return batch;
      this.update(task, update, batch);
      const summary = text(message.summary) || text(record(message.patch).error);
      if (summary) this.message(task, message.subtype === "task_progress" ? "progress" : "result", summary, batch);
      if (task.status !== "running") this.finishTools(task, batch);
      return batch;
    }

    const task = this.aliases.get(parent) ?? this.aliases.get(agent)
      ?? this.tools.get(id(message.tool_use_id))?.task;
    if (message.type === "tool_use_summary" && !parent && !agent) {
      const toolIds = Array.isArray(message.preceding_tool_use_ids) ? message.preceding_tool_use_ids : [];
      const owners = new Set(toolIds.map((value) => this.tools.get(id(value))?.task).filter((owner): owner is Task => !!owner));
      if (owners.size) {
        batch.isolated = true;
        // 混合摘要不复制进多个子线程，避免另一任务的内容串入详情。
        if (owners.size === 1 && toolIds.every((value) => this.tools.get(id(value))?.task)) {
          this.message([...owners][0]!, `summary-${id(toolIds[0])}`, text(message.summary), batch);
        }
        return batch;
      }
    }
    if (parent || agent || task) {
      batch.isolated = true;
      if (!task) {
        // 身份不明的子消息只有限缓存，绝不冒充主 Agent 文本。
        this.defer(message, turnId);
        return batch;
      }
      if (task.turnId !== turnId) return batch;
    }
    if (task && id(message.run_id) && task.runId && id(message.run_id) !== task.runId) return batch;
    if (task && message.type === "stream_event") {
      if (task.status === "running") this.textOutput(task, message, batch);
      return batch;
    }
    if (task && message.type === "tool_progress") {
      const tool = this.tools.get(id(message.tool_use_id));
      if (tool?.task === task && tool.status === "running" && task.status === "running") {
        const elapsed = message.elapsed_time_seconds;
        if (typeof elapsed === "number" && Number.isFinite(elapsed)) tool.elapsedSeconds = Math.max(0, elapsed);
        this.toolOutput(tool, task, batch);
      }
      return batch;
    }
    const content = record(message.message).content;
    if (message.type === "assistant" && Array.isArray(content)) {
      const uuid = id(message.uuid);
      if (uuid && this.seen.has(uuid)) return batch;
      if (uuid) {
        this.seen.add(uuid);
        if (this.seen.size > 512) this.seen.delete(this.seen.values().next().value!);
      }
      if (task) this.textOutput(task, message, batch);
      for (const rawBlock of content) {
        const block = record(rawBlock);
        if (block.type !== "tool_use" && block.type !== "server_tool_use") continue;
        const toolId = id(block.id);
        if (!toolId) continue;
        let tool = this.tools.get(toolId);
        if (!tool) {
          if (this.tools.size >= MAX_TOOLS) this.tools.delete(this.tools.keys().next().value!);
          const background = this.aliases.get(toolId);
          tool = { id: toolId, name: text(block.name), input: boundedInput(block.input),
            task: task ?? (background?.kind === "local_bash" ? background : undefined), turnId, status: "running" };
          this.tools.set(toolId, tool);
        }
        const owner = task ?? tool.task;
        if (owner) {
          this.toolOutput(tool, owner, batch);
          this.drain(owner, batch);
        }
      }
    }
    if (message.type === "user" && Array.isArray(content)) {
      const resultCount = content.filter((block) => record(block).type === "tool_result").length;
      for (const rawBlock of content) {
        const block = record(rawBlock);
        if (block.type !== "tool_result") continue;
        // 多结果帧的顶层结构无法确定归属；逐块优先，只有单结果才回退顶层。
        const result = record(block.tool_use_result ?? (resultCount === 1 ? message.tool_use_result : undefined));
        const tool = this.tools.get(id(block.tool_use_id));
        if (!tool) {
          if (task) this.defer({ ...message, tool_use_result: undefined,
            message: { ...record(message.message), content: [{ ...block, tool_use_result: result }] } }, turnId);
          continue;
        }
        if (tool.turnId !== turnId || (task && tool.task && tool.task !== task)) continue;
        if (tool.status !== "running") continue;
        // SDK 的结构化 stdout/stderr 保留换行；没有结构化结果时使用 content 文本。
        const output = [text(result.stdout), text(result.stderr)].filter(Boolean).join("\n");
        tool.output = bounded(output || contentText(block.content));
        tool.detail = boundedClaudeTaskValue(mergeClaudeToolResult(
          tool.detail ?? buildClaudeToolDetail(tool.name, tool.input), tool.output,
          Object.keys(result).length ? boundedClaudeTaskValue(result) : undefined, tool.name,
        )) as ToolTimelineDetail;
        tool.error = block.is_error === true ? tool.output || "工具执行失败" : undefined;
        tool.awaitingBackground = tool.name.toLowerCase() === "bash"
          && !!id(result.backgroundTaskId) && block.is_error !== true && result.interrupted !== true;
        tool.status = block.is_error === true ? "failed" : tool.awaitingBackground ? "running" : "completed";
        const exitCode = result.exitCode ?? result.exit_code;
        tool.exitCode = !tool.awaitingBackground && typeof exitCode === "number" && Number.isFinite(exitCode)
          ? exitCode : undefined;
        if (result.interrupted === true) tool.status = "cancelled";
        // Agent 工具结果可能携带真实 agentId，只有已登记的调用才允许建立别名。
        tool.agentAlias = id(result.agentId ?? result.agent_id) || tool.agentAlias;
        const spawned = this.aliases.get(tool.id);
        if (spawned) {
          this.bind(spawned, id(result.agentId ?? result.agent_id));
          if (tool.output) this.message(spawned, "tool-result", tool.output, batch);
          this.drain(spawned, batch);
        }
        const owner = task ?? tool.task;
        if (owner) {
          if (tool.awaitingBackground && owner.status !== "running") this.finishTools(owner, batch);
          else this.toolOutput(tool, owner, batch);
          // 顶层 Bash 的结果仍需完成父 Timeline 已存在的命令卡；独立详情只是另一份视图。
          if (task || owner.kind !== "local_bash") batch.isolated = true;
        }
      }
    }
    return batch;
  }

  finalize(turnId: string | undefined, status: "completed" | "failed" | "cancelled"): ClaudeDetailBatch {
    const batch: ClaudeDetailBatch = { isolated: false, updates: [], outputs: [] };
    for (const task of this.tasks.values()) {
      if ((turnId !== undefined && task.turnId !== turnId) || task.status !== "running") continue;
      // 父轮次结束不等价于后台任务成功，缺少完成通知只能标成中断。
      const next = status === "failed" ? "failed" : "interrupted";
      this.update(task, { agentId: task.id, status: next, activityType: next,
        activitySummary: next === "failed" ? "任务执行失败" : "任务输出已结束，未收到完成结果" }, batch);
      this.finishTools(task, batch);
    }
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (turnId === undefined || this.pending[i]!.turnId === turnId) this.pending.splice(i, 1);
    }
    return batch;
  }

  private create(taskId: string, kind: Task["kind"], turnId: string, batch: ClaudeDetailBatch): Task | undefined {
    if (!taskId) return undefined;
    if (this.tasks.size >= MAX_TASKS) {
      const oldest = [...this.tasks.values()].find((task) => task.status !== "running");
      if (!oldest) return undefined;
      this.tasks.delete(oldest.id);
      for (const alias of oldest.aliases) this.aliases.delete(alias);
      for (const [key, tool] of this.tools) if (tool.task === oldest) this.tools.delete(key);
    }
    const task: Task = { id: taskId, threadId: `claude-task-${turnId}-${encodeURIComponent(taskId)}`, turnId, kind, aliases: new Set(), status: "running" };
    this.tasks.set(taskId, task);
    this.bind(task, taskId);
    return task;
  }

  private bind(task: Task, alias: string): void {
    if (!alias || task.aliases.size >= 8) return;
    const existing = this.aliases.get(alias);
    if (existing && existing !== task) return;
    task.aliases.add(alias);
    this.aliases.set(alias, task);
  }

  private update(task: Task, update: ClaudeSubagentTaskUpdate, batch: ClaudeDetailBatch): void {
    task.status = update.status as Task["status"];
    batch.updates.push({ turnId: task.turnId, update: {
      ...update, agentId: task.id, threadId: task.threadId,
      parentTurnId: task.turnId, originToolCallId: task.toolId,
      ...(task.kind === "local_bash" ? {
        role: "后台命令",
        ...(update.name ? { name: `后台命令 · ${update.name}` } : {}),
        activitySummary: update.activitySummary.replaceAll("子 Agent", "后台命令"),
      } : {}),
    } });
  }

  private message(task: Task, suffix: string, value: string, batch: ClaudeDetailBatch): void {
    this.output(task, "item/completed", { type: "agentMessage", id: `${task.threadId}-${suffix}`, text: bounded(value) }, batch);
  }

  private toolOutput(tool: Tool, task: Task, batch: ClaudeDetailBatch): void {
    const bash = tool.name.toLowerCase() === "bash";
    const item = bash ? {
      type: "commandExecution", id: tool.id, command: text(record(tool.input).command),
      status: tool.status, aggregatedOutput: tool.output ?? "", output: tool.output ?? "",
      ...(tool.exitCode !== undefined ? { exitCode: tool.exitCode } : {}),
    } : { type: "claudeTool", id: tool.id, toolName: tool.name, input: tool.input, output: tool.output ?? "", status: tool.status };
    const detail = tool.detail ?? buildClaudeToolDetail(tool.name, tool.input);
    const now = new Date().toISOString();
    tool.createdAt ??= now;
    const timelineItem = { itemId: tool.id, sessionId: task.threadId, turnId: task.turnId,
      createdAt: tool.createdAt, updatedAt: now, kind: "tool-call", callId: tool.id, name: tool.name,
      status: tool.status, detail: detail.type === "shell" ? { ...detail, exitCode: tool.exitCode } : detail,
      error: tool.error, elapsedSeconds: tool.elapsedSeconds };
    this.output(task, tool.status === "running" ? "item/started" : "item/completed", { ...item, timelineItem }, batch);
  }

  private textOutput(task: Task, message: Record<string, unknown>, batch: ClaudeDetailBatch): void {
    task.textTimeline ??= new ClaudeTaskTextTimeline();
    for (const timelineItem of task.textTimeline.consume(message, task.threadId, task.turnId)) {
      this.output(task, "item/completed", { type: "agentMessage", id: timelineItem.itemId,
        text: "text" in timelineItem ? timelineItem.text : "", timelineItem }, batch);
    }
  }

  private finishTools(task: Task, batch: ClaudeDetailBatch): void {
    for (const timelineItem of task.textTimeline?.finalize(task.status === "failed" ? "failed" : "cancelled") ?? []) {
      this.output(task, "item/completed", { type: "agentMessage", id: timelineItem.itemId,
        text: "text" in timelineItem ? timelineItem.text : "", timelineItem }, batch);
    }
    task.textTimeline = undefined;
    for (const tool of this.tools.values()) {
      if (tool.task !== task || tool.status !== "running") continue;
      tool.status = task.status === "failed" ? "failed"
        : task.status === "completed" && tool.awaitingBackground ? "completed" : "cancelled";
      tool.awaitingBackground = false;
      this.toolOutput(tool, task, batch);
    }
  }

  private output(task: Task, eventType: string, item: Record<string, unknown>, batch: ClaudeDetailBatch): void {
    batch.outputs.push({ agentId: task.id, threadId: task.threadId, turnId: task.turnId, eventType,
      jsonPayload: { sourceProvider: "claude-code", threadId: task.threadId, turnId: task.turnId, itemId: item.id, item } });
  }

  private defer(message: Record<string, unknown>, turnId: string): void {
    // 大消息不复制入缓冲；单条最多 32 KiB，总缓冲最多约 2 MiB。
    if (JSON.stringify(message).length > MAX_TEXT) return;
    if (this.pending.length >= MAX_PENDING) this.pending.shift();
    this.pending.push({ message, turnId });
  }

  private drain(task: Task, batch: ClaudeDetailBatch): void {
    const matches = this.pending.filter(({ message, turnId }) => turnId === task.turnId &&
      [message.parent_tool_use_id, message.agent_id, message.task_id, message.tool_use_id].some((value) => task.aliases.has(id(value))));
    for (const entry of matches) this.pending.splice(this.pending.indexOf(entry), 1);
    for (const entry of matches) {
      const result = this.consume(entry.message, entry.turnId);
      batch.updates.push(...result.updates);
      batch.outputs.push(...result.outputs);
    }
  }
}
