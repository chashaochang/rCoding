import { normalizeAgentContentReference } from "./console-agent-content.js";
import { contextCompactionView } from "./console-context-compaction.js";
import { agentToolCallView, structuredEventFields } from "./console-agent-tool-detail.js?v=app-event-policy-20261021-process-tones-20261030";

/** 只识别发起工具；wait/close 等调度操作不能成为新的卡片锚点。 */
export function isAgentLaunchTool(name) {
  return ["task", "agent", "subagent", "spawnagent"].includes(String(name || "").trim().toLowerCase());
}

export function hasAgentTimelineEntries(entries) {
  return (entries || []).some((entry) => (
    (entry?.message || entry)?.type === "session-timeline"
  ));
}

export function agentTimelineCoveredTurnIds(entries) {
  const turnIds = new Set();
  for (const entry of entries || []) {
    const message = entry?.message || entry;
    if (message?.type !== "session-timeline") {
      continue;
    }
    for (const item of Array.isArray(message.payload?.items) ? message.payload.items : []) {
      const turnId = String(item?.turnId || "").trim();
      if (turnId) {
        turnIds.add(turnId);
      }
    }
  }
  return turnIds;
}

export function agentTimelineViews(message) {
  if (message?.type !== "session-timeline") {
    return [];
  }
  return (Array.isArray(message.payload?.items) ? message.payload.items : [])
    .map((item) => agentTimelineItemView(item, message.timestamp))
    .filter(Boolean);
}

export function agentTimelineItemView(item, fallbackTimestamp = "") {
  if (!item || typeof item.itemId !== "string" || !item.itemId) {
    return null;
  }
  const common = {
    ...structuredEventFields(item),
    id: item.itemId,
    itemId: item.itemId,
    // itemId 可以是统一时间线生成的哈希，只透传原生 callId 用于精确关联。
    callId: item.callId || "",
    ...(item.kind === "tool-call" && isAgentLaunchTool(item.name) ? { agentLaunch: true } : {}),
    sessionId: item.sessionId || "",
    turnId: item.turnId || "",
    timestamp: item.updatedAt || item.createdAt || fallbackTimestamp,
    timelineSequence: Number(item.lastSequence || 0),
  };
  if (item.kind === "user-message") {
    return {
      ...common,
      kind: "user",
      label: "用户",
      text: item.text || "",
      markdown: true,
    };
  }
  if (item.kind === "assistant-message") {
    return {
      ...common,
      kind: "assistant",
      label: "助手",
      text: item.text || "",
      markdown: true,
      streaming: item.status === "streaming",
      replyComplete: item.status === "completed",
      textTruncated: item.textTruncated === true,
      assistantPhase: item.status === "completed" ? "final_answer" : "commentary",
      agentContent: timelineContentReference(item, "text", item.content),
    };
  }
  if (item.kind === "reasoning") {
    return {
      ...common,
      kind: "event",
      eventType: "reasoning",
      label: "思考过程",
      text: item.status === "streaming" ? "正在思考" : "思考完成",
      tone: item.status === "failed" ? "risk" : "",
      details: item.text
        ? [{
            title: "思考内容",
            field: "text",
            body: item.text,
            expanded: false,
            agentContent: timelineContentReference(item, "text", item.content),
          }]
        : [],
    };
  }
  if (item.kind === "tool-call") {
    return agentToolCallView(item, common);
  }
  if (item.kind === "notification") {
    return {
      ...common,
      kind: "event",
      label: item.level === "warning" ? "提醒" : "信息",
      text: item.message || "",
      tone: item.level === "warning" ? "attention" : "",
      details: [],
    };
  }
  if (item.kind === "error") {
    return {
      ...common,
      kind: "error",
      eventLevel: "error",
      eventStatus: "failed",
      label: "错误",
      text: item.message || "执行失败",
      markdown: false,
    };
  }
  if (item.kind === "compaction") {
    return contextCompactionView(item, { ...common, timestamp: item.createdAt || common.timestamp });
  }
  if (item.kind === "todo") {
    return {
      ...common,
      kind: "event",
      label: item.title || "任务清单",
      text: `${(item.entries || []).filter((entry) => entry.status === "completed").length}/${(item.entries || []).length} 已完成`,
      details: [{
        title: "任务",
        body: (item.entries || [])
          .map((entry) => `${todoMark(entry.status)} ${entry.text || ""}`)
          .join("\n"),
        expanded: false,
      }],
    };
  }
  return null;
}

function timelineContentReference(item, field, fallback) {
  return normalizeAgentContentReference(item?.contentRefs?.[field] || fallback);
}

function todoMark(status) {
  if (status === "completed") return "[x]";
  if (status === "in-progress") return "[~]";
  return "[ ]";
}
