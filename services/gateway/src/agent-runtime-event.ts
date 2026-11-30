import { createHash } from "node:crypto";

export interface ProviderRuntimeCapabilities {
  supportsStreaming: boolean;
  supportsReasoning: boolean;
  supportsToolCalls: boolean;
  supportsSessionResume: boolean;
  supportsInterrupt: boolean;
  supportsSteer: boolean;
  supportsPermissions: boolean;
  supportsModelSelection: boolean;
  supportsThinkingSelection: boolean;
  supportsSessionImport: boolean;
}

export const DEFAULT_PROVIDER_CAPABILITIES = Object.freeze({
  supportsStreaming: false,
  supportsReasoning: false,
  supportsToolCalls: false,
  supportsSessionResume: false,
  supportsInterrupt: false,
  supportsSteer: false,
  supportsPermissions: false,
  supportsModelSelection: false,
  supportsThinkingSelection: false,
  supportsSessionImport: false,
}) satisfies Readonly<ProviderRuntimeCapabilities>;

export type AgentSafeValue =
  | null
  | boolean
  | number
  | string
  | AgentSafeValue[]
  | { [key: string]: AgentSafeValue };

export interface TimelineContentReference {
  contentRef: string;
  totalBytes: number;
  retainedBytes: number;
  omittedBytes: number;
}

export interface TimelineItemBaseDraft {
  itemId: string;
  sessionId: string;
  turnId: string;
  createdAt: string;
  updatedAt: string;
  /** 大字段按点路径建立稳定引用，便于通用客户端分页读取。 */
  contentRefs?: Record<string, TimelineContentReference>;
  providerMeta?: {
    providerId?: string;
    nativeType?: string;
    nativeId?: string;
  };
}

export interface UserMessageTimelineItemDraft extends TimelineItemBaseDraft {
  kind: "user-message";
  text: string;
  content?: TimelineContentReference;
}

export interface AssistantMessageTimelineItemDraft extends TimelineItemBaseDraft {
  kind: "assistant-message";
  text: string;
  status: "streaming" | "completed" | "cancelled" | "failed";
  content?: TimelineContentReference;
}

export interface ReasoningTimelineItemDraft extends TimelineItemBaseDraft {
  kind: "reasoning";
  text: string;
  status: "streaming" | "completed" | "cancelled" | "failed";
  redacted?: boolean;
  content?: TimelineContentReference;
}

export interface ShellToolDetail {
  type: "shell";
  command?: string;
  cwd?: string;
  output?: string;
  exitCode?: number | null;
  outputContent?: TimelineContentReference;
}

export interface ReadToolDetail {
  type: "read";
  path?: string;
  startLine?: number;
  endLine?: number;
  content?: string;
  contentRef?: TimelineContentReference;
}

export interface WriteToolDetail {
  type: "write";
  path?: string;
  content?: string;
  result?: string;
  contentRef?: TimelineContentReference;
}

export interface EditToolDetail {
  type: "edit";
  path?: string;
  before?: string;
  after?: string;
  diff?: string;
  result?: string;
  contentRef?: TimelineContentReference;
}

export interface SearchToolDetail {
  type: "search";
  query?: string;
  path?: string;
  matches?: string[];
  output?: string;
  outputContent?: TimelineContentReference;
}

export interface FetchToolDetail {
  type: "fetch";
  url?: string;
  statusCode?: number;
  output?: string;
  outputContent?: TimelineContentReference;
}

export interface FileChangeToolDetail {
  type: "file-change";
  changes: Array<{
    path: string;
    status: "created" | "updated" | "deleted" | "failed" | "persisted";
    error?: string;
  }>;
}

export interface SubagentToolDetail {
  type: "subagent";
  agentType?: string;
  task?: string;
  progress?: string;
  result?: string;
  resultContent?: TimelineContentReference;
}

export interface HookToolDetail {
  type: "hook";
  name?: string;
  phase?: string;
  output?: string;
  exitCode?: number | null;
  outputContent?: TimelineContentReference;
}

export interface PlainTextToolDetail {
  type: "plain-text";
  text: string;
  content?: TimelineContentReference;
}

export interface UnknownToolDetail {
  type: "unknown";
  input?: AgentSafeValue;
  output?: AgentSafeValue;
}

export type ToolTimelineDetail =
  | ShellToolDetail
  | ReadToolDetail
  | WriteToolDetail
  | EditToolDetail
  | SearchToolDetail
  | FetchToolDetail
  | FileChangeToolDetail
  | SubagentToolDetail
  | HookToolDetail
  | PlainTextToolDetail
  | UnknownToolDetail;

export interface ToolCallTimelineItemDraft extends TimelineItemBaseDraft {
  kind: "tool-call";
  callId: string;
  name: string;
  status: "running" | "completed" | "failed" | "cancelled";
  detail: ToolTimelineDetail;
  error?: string;
  /** 仅由 SDK 结构化拒绝事件产生，不从错误文案推断授权状态。 */
  permissionDenied?: { mode?: string; reason: string; source?: string };
  elapsedSeconds?: number;
}

export interface TodoTimelineItemDraft extends TimelineItemBaseDraft {
  kind: "todo";
  title?: string;
  entries: Array<{
    text: string;
    status: "pending" | "in-progress" | "completed";
  }>;
}

export interface NotificationTimelineItemDraft extends TimelineItemBaseDraft {
  kind: "notification";
  level: "info" | "warning";
  message: string;
  code?: string;
}

export interface ErrorTimelineItemDraft extends TimelineItemBaseDraft {
  kind: "error";
  message: string;
  code?: string;
  retryable?: boolean;
}

export interface CompactionTimelineItemDraft extends TimelineItemBaseDraft {
  kind: "compaction";
  summary: string;
  /** 旧条目没有状态，客户端按已完成兼容；触发方式只采信原生元数据。 */
  status?: "running" | "completed" | "failed" | "cancelled";
  trigger?: "auto" | "manual";
  error?: string;
}

export type TimelineItemDraft =
  | UserMessageTimelineItemDraft
  | AssistantMessageTimelineItemDraft
  | ReasoningTimelineItemDraft
  | ToolCallTimelineItemDraft
  | TodoTimelineItemDraft
  | NotificationTimelineItemDraft
  | ErrorTimelineItemDraft
  | CompactionTimelineItemDraft;

type WithSequence<T> = T extends TimelineItemDraft
  ? T & { firstSequence: number; lastSequence: number }
  : never;

export type TimelineItem = WithSequence<TimelineItemDraft>;
export type TimelineItemKind = TimelineItemDraft["kind"];

type TimelinePatchFor<T extends TimelineItemDraft> = T extends TimelineItemDraft
  ? { kind: T["kind"] } & Partial<
      Omit<
        T,
        | "kind"
        | "itemId"
        | "sessionId"
        | "turnId"
        | "createdAt"
        | "providerMeta"
      >
    >
  : never;

export type TimelineItemPatch = TimelinePatchFor<TimelineItemDraft>;

export type TimelineAppendField =
  | "text"
  | "error"
  | "detail.output"
  | "detail.content"
  | "detail.result"
  | "detail.text";

export type TimelineMutation =
  | {
      itemId: string;
      operation: "create";
      item: TimelineItemDraft;
    }
  | {
      itemId: string;
      operation: "append";
      field: TimelineAppendField;
      delta: string;
    }
  | {
      itemId: string;
      operation: "patch" | "complete";
      patch: TimelineItemPatch;
    };

interface AgentRuntimeEventBase {
  eventId: string;
  sessionId: string;
  turnId: string;
  occurredAt: string;
  providerCursor?: string;
}

export type AgentRuntimeEvent =
  | (AgentRuntimeEventBase & {
      type: "session-started";
      providerSessionId: string;
      modelLabel?: string;
    })
  | (AgentRuntimeEventBase & { type: "turn-started" })
  | (AgentRuntimeEventBase & { type: "turn-completed" })
  | (AgentRuntimeEventBase & { type: "turn-cancelled" })
  | (AgentRuntimeEventBase & { type: "turn-failed"; error: string })
  | (AgentRuntimeEventBase & {
      type: "usage-updated";
      usage: {
        inputTokens: number;
        cachedInputTokens: number;
        outputTokens: number;
        totalTokens: number;
        modelContextWindow?: number;
      };
    })
  | (AgentRuntimeEventBase & {
      type: "permission-requested";
      requestId: string;
      toolName: string;
      summary: string;
      reason: string;
      input?: AgentSafeValue;
    })
  | (AgentRuntimeEventBase & {
      type: "timeline";
      mutation: TimelineMutation;
    });

const TIMELINE_KINDS = new Set<TimelineItemKind>([
  "user-message",
  "assistant-message",
  "reasoning",
  "tool-call",
  "todo",
  "notification",
  "error",
  "compaction",
]);

const APPEND_FIELDS = new Set<TimelineAppendField>([
  "text",
  "error",
  "detail.output",
  "detail.content",
  "detail.result",
  "detail.text",
]);

export function buildStableRuntimeId(
  prefix: string,
  ...parts: Array<string | number | boolean | null | undefined>
): string {
  const normalizedPrefix = prefix
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "item";
  const digest = createHash("sha256")
    .update(
      JSON.stringify(
        parts.map((part) => [part === null ? "null" : typeof part, part]),
      ),
    )
    .digest("hex")
    .slice(0, 24);
  return `${normalizedPrefix}-${digest}`;
}

export function isTimelineMutation(value: unknown): value is TimelineMutation {
  if (!isRecord(value) || !isNonEmptyString(value.itemId)) {
    return false;
  }

  if (value.operation === "create") {
    const item = value.item;
    return (
      isRecord(item)
      && item.itemId === value.itemId
      && isNonEmptyString(item.sessionId)
      && isNonEmptyString(item.turnId)
      && isNonEmptyString(item.createdAt)
      && isNonEmptyString(item.updatedAt)
      && typeof item.kind === "string"
      && TIMELINE_KINDS.has(item.kind as TimelineItemKind)
      && hasRequiredTimelineItemFields(item)
    );
  }

  if (value.operation === "append") {
    return (
      typeof value.field === "string"
      && APPEND_FIELDS.has(value.field as TimelineAppendField)
      && typeof value.delta === "string"
    );
  }

  if (value.operation === "patch" || value.operation === "complete") {
    return (
      isRecord(value.patch)
      && typeof value.patch.kind === "string"
      && TIMELINE_KINDS.has(value.patch.kind as TimelineItemKind)
    );
  }

  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function hasRequiredTimelineItemFields(item: Record<string, unknown>): boolean {
  switch (item.kind) {
    case "user-message":
      return typeof item.text === "string";
    case "assistant-message":
    case "reasoning":
      return (
        typeof item.text === "string"
        && isOneOf(item.status, ["streaming", "completed", "cancelled", "failed"])
      );
    case "tool-call":
      return (
        isNonEmptyString(item.callId)
        && isNonEmptyString(item.name)
        && isOneOf(item.status, ["running", "completed", "failed", "cancelled"])
        && isRecord(item.detail)
        && isOneOf(item.detail.type, [
          "shell",
          "read",
          "write",
          "edit",
          "search",
          "fetch",
          "file-change",
          "subagent",
          "hook",
          "plain-text",
          "unknown",
        ])
      );
    case "todo":
      return Array.isArray(item.entries);
    case "notification":
      return isOneOf(item.level, ["info", "warning"]) && isNonEmptyString(item.message);
    case "error":
      return isNonEmptyString(item.message);
    case "compaction":
      return isNonEmptyString(item.summary)
        && (item.status === undefined || isOneOf(item.status, ["running", "completed", "failed", "cancelled"]))
        && (item.trigger === undefined || isOneOf(item.trigger, ["auto", "manual"]));
    default:
      return false;
  }
}

function isOneOf<T extends string>(
  value: unknown,
  candidates: readonly T[],
): value is T {
  return typeof value === "string" && candidates.includes(value as T);
}
