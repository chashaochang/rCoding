import { normalizeSubagentToolCallCount } from "./session-subagent-state.js";
import type {
  SessionSubagentActivityType,
  SessionSubagentStatus,
} from "./protocol.js";

/**
 * Claude SDK 的 task_* system 消息翻译成 Provider 中立的子 Agent 变更。
 *
 * 只关心 Task/Agent 工具启动的 local_agent 子 Agent；Bash/Monitor 等后台任务、
 * ambient 任务都不进入子 Agent 列表。翻译结果只包含本次变化的单个 Agent，由
 * Session Manager 与已有快照合并后统一下发 `session-subagents-updated`。
 */
export interface ClaudeSubagentTaskUpdate {
  agentId: string;
  threadId?: string;
  parentTurnId?: string;
  originToolCallId?: string;
  toolCallCount?: number;
  name?: string;
  role?: string;
  task?: string;
  summary?: string;
  result?: string;
  error?: string;
  status: SessionSubagentStatus;
  activityType: SessionSubagentActivityType;
  activitySummary: string;
}

const MAX_NAME_LENGTH = 80;
const MAX_DETAIL_LENGTH = 400;

function readText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!text) return undefined;
  return text.length <= maxLength ? text : text.slice(0, maxLength);
}

function firstLine(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const line = value.split(/\r?\n/).map((item) => item.trim()).find(Boolean);
  return line ? readText(line, MAX_NAME_LENGTH) : undefined;
}

/** 后台 shell、监视器、工作流等不是子 Agent；没有 task_type 的旧 CLI 以 subagent_type 判定。 */
function isSubagentTask(msg: Record<string, unknown>): boolean {
  if (msg.ambient === true || msg.skip_transcript === true) return false;
  const taskType = readText(msg.task_type, 40);
  if (taskType) return taskType === "local_agent";
  return typeof msg.subagent_type === "string" && msg.subagent_type.trim().length > 0;
}

/**
 * 将一条 SDK system 消息翻译为子 Agent 变更。`knownAgentIds` 用于过滤
 * progress/notification/updated：这些消息不带 task_type，只能靠 task_started
 * 时登记过的 ID 判断它属于子 Agent，避免把后台 Bash 任务误报成子 Agent。
 */
export function translateClaudeSubagentTask(
  message: Record<string, unknown>,
  knownAgentIds: ReadonlySet<string>,
): ClaudeSubagentTaskUpdate | undefined {
  if (message.type !== "system") return undefined;
  const subtype = message.subtype;
  const agentId = readText(message.task_id, 160);
  if (!agentId) return undefined;

  if (subtype === "task_started") {
    if (!isSubagentTask(message)) return undefined;
    const description = readText(message.description, MAX_DETAIL_LENGTH);
    const role = readText(message.subagent_type, MAX_NAME_LENGTH);
    const name = firstLine(message.description) ?? role ?? `Agent ${agentId.slice(0, 6)}`;
    const prompt = readText(message.prompt, MAX_DETAIL_LENGTH);
    return {
      agentId,
      name,
      ...(role ? { role } : {}),
      ...(description ? { task: firstLine(description) ?? description } : {}),
      ...(prompt ? { summary: prompt } : {}),
      status: "running",
      activityType: "starting",
      activitySummary: "子 Agent 正在处理任务",
    };
  }

  if (!knownAgentIds.has(agentId)) return undefined;

  const usage = message.usage && typeof message.usage === "object" && !Array.isArray(message.usage)
    ? message.usage as Record<string, unknown> : {};
  const toolCallCount = normalizeSubagentToolCallCount(usage.tool_uses);
  const metrics = toolCallCount === undefined ? {} : { toolCallCount };

  if (subtype === "task_progress") {
    const lastTool = readText(message.last_tool_name, MAX_NAME_LENGTH);
    const summary = readText(message.summary, MAX_DETAIL_LENGTH);
    return {
      agentId,
      ...metrics,
      status: "running",
      activityType: lastTool ? "tool" : "message",
      activitySummary: summary ?? (lastTool ? `正在使用 ${lastTool}` : "子 Agent 正在处理任务"),
    };
  }

  if (subtype === "task_notification") {
    const status = message.status;
    const summary = readText(message.summary, MAX_DETAIL_LENGTH);
    if (status === "completed") {
      return {
        agentId,
        ...metrics,
        status: "completed",
        ...(summary ? { result: summary } : {}),
        activityType: "completed",
        activitySummary: "子 Agent 已完成",
      };
    }
    if (status === "failed") {
      return {
        agentId,
        ...metrics,
        status: "failed",
        ...(summary ? { error: summary } : {}),
        activityType: "failed",
        activitySummary: "子 Agent 执行失败",
      };
    }
    if (status === "stopped") {
      return {
        agentId,
        ...metrics,
        status: "interrupted",
        activityType: "interrupted",
        activitySummary: "子 Agent 已中断",
      };
    }
    return undefined;
  }

  if (subtype === "task_updated") {
    const patch = message.patch && typeof message.patch === "object"
      ? message.patch as Record<string, unknown>
      : {};
    const error = readText(patch.error, MAX_DETAIL_LENGTH);
    switch (patch.status) {
      case "completed":
        return { agentId, status: "completed", activityType: "completed", activitySummary: "子 Agent 已完成" };
      case "failed":
        return {
          agentId,
          status: "failed",
          ...(error ? { error } : {}),
          activityType: "failed",
          activitySummary: "子 Agent 执行失败",
        };
      case "killed":
      case "paused":
        return { agentId, status: "interrupted", activityType: "interrupted", activitySummary: "子 Agent 已中断" };
      default:
        return undefined;
    }
  }

  return undefined;
}
