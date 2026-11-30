import { structuredEventFields } from "./console-agent-tool-detail.js?v=app-event-policy-20261021-process-tones-20261030";

import { agentTimelineItemView, isAgentLaunchTool } from "./console-agent-timeline.js?v=console-agent-timeline-20260907-schedule-recovery-20261020-app-event-policy-20261021-process-tones-20261030-agent-launch-20261102";

// 新快照与主会话共用展示；没有结构化信息的历史记录保持兼容。
export function claudeToolView(message, payload) {
  const data = payload.jsonPayload || {};
  const item = data.item || {};
  if (data.sourceProvider === "claude-code" && item.timelineItem) {
    const view = agentTimelineItemView(item.timelineItem, message.timestamp);
    if (view) return { ...view,
      callId: item.timelineItem.callId || item.id || "",
      turnId: item.timelineItem.turnId || data.turnId || payload.turnId || "",
      claudeToolStatus: item.timelineItem.status === "streaming" ? "running" : item.timelineItem.status };
  }
  if (!["item/started", "item/completed"].includes(payload.eventType)
      || (item.type !== "claudeTool" && !(item.type === "commandExecution" && data.sourceProvider === "claude-code"))) return null;
  if (!item.id) return null;
  const status = ["failed", "cancelled", "interrupted"].includes(item.status) ? item.status
    : payload.eventType === "item/started" ? "running" : "completed";
  const labels = { running: "执行中", completed: "已完成", failed: "执行失败", cancelled: "已取消", interrupted: "已中断" };
  const shell = item.type === "commandExecution";
  const name = shell ? "命令" : String(item.toolName || "工具");
  const input = shell ? item.command : item.input;
  const output = shell ? item.aggregatedOutput : item.output;
  const text = (value) => typeof value === "string" ? value : value == null ? "" : JSON.stringify(value, null, 2);
  return {
    ...structuredEventFields(item, payload.eventType === "item/started" ? "running" : "completed"),
    eventType: "tool-call",
    id: `${shell ? "command" : "claude-tool"}-${item.id}`,
    callId: item.id,
    ...(!shell && isAgentLaunchTool(name) ? { agentLaunch: true } : {}),
    kind: "event", label: name,
    text: `${name} · ${labels[status]}`,
    timestamp: message.timestamp, turnId: data.turnId || payload.turnId || "", claudeToolStatus: status,
    tone: status === "failed" ? "danger" : status === "cancelled" || status === "interrupted" ? "warning" : "muted",
    details: [
      { title: "状态", body: labels[status] },
      { title: shell ? "命令" : "输入", body: text(input) || "无输入" },
      { title: "输出", body: text(output) || (status === "running" ? "等待输出" : "无输出") },
      ...(shell ? [{ title: "退出码", body: Number.isInteger(item.exitCode) ? String(item.exitCode) : "未知" }] : []),
    ],
  };
}
