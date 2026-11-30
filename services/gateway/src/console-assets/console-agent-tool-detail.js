import { normalizeAgentContentReference } from "./console-agent-content.js";

const TOOL_TYPES = new Set([
  "shell", "read", "write", "edit", "search", "fetch", "file-change",
  "subagent", "hook", "plain-text", "unknown",
]);
const PROTOCOL_TOOL_TYPES = new Map(Object.entries({
  commandExecution: "shell", fileChange: "file-change", webSearch: "search",
  collabAgentToolCall: "subagent", subAgentActivity: "subagent",
  Bash: "shell", bash: "shell", Read: "read", Write: "write", Edit: "edit",
  MultiEdit: "edit", Grep: "search", Glob: "search", grep: "search", find: "search",
  ls: "read", WebSearch: "search", WebFetch: "fetch", Task: "subagent", Agent: "subagent",
}));
const EVENT_STATUSES = new Map(Object.entries({
  running: "running", inProgress: "running", in_progress: "running", streaming: "running",
  completed: "completed", succeeded: "completed", success: "completed",
  failed: "failed", error: "failed", cancelled: "cancelled", canceled: "cancelled",
  interrupted: "interrupted", aborted: "interrupted", queued: "queued", pending: "pending", sent: "completed",
}));

// 仅投影协议字段；工具显示名称、正文、详情标签均不能作为状态或类型依据。
export function structuredEventFields(source = {}, fallbackStatus) {
  const detail = source.detail || {};
  const type = detail.type ?? source.toolType ?? source.type ?? source.itemType;
  const toolType = TOOL_TYPES.has(type) ? type
    : PROTOCOL_TOOL_TYPES.get(type) || PROTOCOL_TOOL_TYPES.get(source.toolName ?? source.tool)
      || (TOOL_TYPES.has(source.toolName ?? source.tool) ? (source.toolName ?? source.tool) : "unknown");
  const rawExitCode = detail.exitCode !== undefined ? detail.exitCode : source.exitCode;
  const exitCode = typeof rawExitCode === "number" && Number.isFinite(rawExitCode) ? rawExitCode : null;
  const eventStatus = EVENT_STATUSES.get(source.eventStatus ?? source.status ?? fallbackStatus) || "unknown";
  // 状态、级别和退出码各自保真；非零码是否预期由消费方判断，不能伪造 error 级别。
  const level = source.eventLevel ?? source.level;
  const eventLevel = level === "error" ? "error" : level === "warning" ? "warning" : "info";
  const command = detail.command ?? source.command;
  return { toolType, eventStatus, exitCode, eventLevel,
    ...(typeof command === "string" ? { command } : {}) };
}

export function agentToolCallView(item, common) {
  const detail = item.detail || {};
  const details = [];
  pushDetail(details, item, "命令", "detail.command", detail.command);
  pushDetail(details, item, "工作目录", "detail.cwd", detail.cwd);
  pushDetail(details, item, "文件", "detail.path", detail.path);
  pushDetail(details, item, "查询", "detail.query", detail.query);
  pushDetail(details, item, "地址", "detail.url", detail.url);
  pushDetail(details, item, "任务", "detail.task", detail.task);
  pushDetail(details, item, "进度", "detail.progress", detail.progress);
  pushDetail(details, item, "Agent 类型", "detail.agentType", detail.agentType);
  pushDetail(details, item, "阶段", "detail.phase", detail.phase);
  pushDetail(details, item, "行范围", "detail.lineRange", lineRange(detail));
  pushDetail(details, item, "输入", "detail.input", detail.input);
  pushDetail(details, item, "内容", "detail.content", detail.content);
  pushDetail(details, item, "变更前", "detail.before", detail.before);
  pushDetail(details, item, "变更后", "detail.after", detail.after);
  pushDetail(details, item, "差异", "detail.diff", detail.diff);
  pushDetail(
    details,
    item,
    "输出",
    detail.output === undefined && detail.type === "plain-text"
      ? "detail.text"
      : "detail.output",
    detail.output ?? detail.text,
  );
  pushDetail(details, item, "结果", "detail.result", detail.result);
  pushDetail(details, item, "状态码", "detail.statusCode", detail.statusCode);
  pushDetail(details, item, "退出码", "detail.exitCode", detail.exitCode);
  if (Array.isArray(detail.matches) && detail.matches.length > 0) {
    pushDetail(details, item, "匹配结果", "detail.matches", detail.matches.join("\n"));
  }
  if (Array.isArray(detail.changes) && detail.changes.length > 0) {
    pushDetail(
      details,
      item,
      "文件变更",
      "detail.changes",
      detail.changes
        .map((change) => `${change.status || "updated"}  ${change.path || ""}${change.error ? `\n${change.error}` : ""}`)
        .join("\n"),
    );
  }
  pushDetail(details, item, "错误", "error", item.error);
  const status = toolStatusLabel(item.status);
  const summary = toolSummary(detail, status, item.elapsedSeconds);
  return {
    ...common,
    ...structuredEventFields(item),
    kind: "event",
    eventType: "tool-call",
    permissionDenied: item.permissionDenied,
    label: item.name || "工具",
    text: summary,
    tone: item.status === "failed" ? "risk" : "",
    details,
  };
}

function lineRange(detail) {
  const start = Number(detail.startLine);
  const end = Number(detail.endLine);
  if (!Number.isFinite(start) && !Number.isFinite(end)) {
    return "";
  }
  if (Number.isFinite(start) && Number.isFinite(end)) {
    return `${Math.trunc(start)}-${Math.trunc(end)}`;
  }
  return String(Math.trunc(Number.isFinite(start) ? start : end));
}

function toolSummary(detail, status, elapsedSeconds) {
  const subject = detail.command
    || detail.path
    || detail.query
    || detail.url
    || detail.task
    || detail.name
    || "";
  const elapsed = Number.isFinite(Number(elapsedSeconds))
    ? `${Number(elapsedSeconds).toFixed(1)}s`
    : "";
  return [status, subject, elapsed].filter(Boolean).join(" · ");
}

function toolStatusLabel(status) {
  if (status === "running") return "执行中";
  if (status === "completed") return "已完成";
  if (status === "failed") return "失败";
  if (status === "cancelled") return "已取消";
  return "";
}

function pushDetail(details, item, title, field, value) {
  if (value === undefined || value === null || value === "") {
    return;
  }
  const agentContent = contentReferenceFor(item, field);
  details.push({
    title,
    field,
    body: typeof value === "string" ? value : JSON.stringify(value, null, 2),
    expanded: false,
    ...(agentContent ? { agentContent } : {}),
  });
}

function contentReferenceFor(item, field) {
  const direct = item?.contentRefs?.[field];
  if (direct) {
    return normalizeAgentContentReference(direct);
  }
  const detail = item?.detail || {};
  if (field === "detail.output") {
    return normalizeAgentContentReference(detail.outputContent);
  }
  if (field === "detail.content") {
    return normalizeAgentContentReference(detail.contentRef);
  }
  if (field === "detail.result") {
    return normalizeAgentContentReference(detail.resultContent);
  }
  if (field === "detail.text") {
    return normalizeAgentContentReference(detail.content);
  }
  return null;
}
