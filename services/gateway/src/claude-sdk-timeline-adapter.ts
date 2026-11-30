import { isDeepStrictEqual } from "node:util";
import {
  buildStableRuntimeId,
  type AgentRuntimeEvent,
  type TimelineItemDraft,
  type TimelineMutation,
  type ToolCallTimelineItemDraft,
  type ToolTimelineDetail,
  type CompactionTimelineItemDraft,
} from "./agent-runtime-event.js";
import {
  buildClaudeToolDetail,
  extractClaudeToolResultText,
  mergeClaudeToolResult,
} from "./claude-sdk-tool-detail.js";

const MAX_TURN_STATES = 128;
const REDACTED_THINKING_TEXT = "该段思考未由 Provider 提供正文";

export interface ClaudeTimelineContext {
  sessionId: string;
  providerSessionId: string;
  turnId: string;
  receivedAt?: string;
  permissionMode?: string;
}

type StreamBlockKind = "assistant-message" | "reasoning" | "tool-call";

interface StreamBlockState {
  index: number;
  messageId: string;
  itemId: string;
  kind: StreamBlockKind;
  toolUseId?: string;
  toolName?: string;
  partialJson: string;
  finalizedByAssistant: boolean;
}

interface ToolState {
  itemId: string;
  callId: string;
  name: string;
  detail: ToolTimelineDetail;
  /** 随工具保存权限快照，避免轮末补报使用已经切换的新模式。 */
  permissionMode?: string;
  permissionDenied?: ToolCallTimelineItemDraft["permissionDenied"];
}

interface TurnState {
  currentMessageId?: string;
  blocks: Map<number, StreamBlockState>;
  createdItems: Set<string>;
  tools: Map<string, ToolState>;
  tasks: Map<string, ToolState>;
  hooks: Map<string, ToolState>;
  ambientTasks: Set<string>;
  /** 已进入终态的条目；轮次收尾时只补齐其余仍在运行的工具。 */
  settledItems: Set<string>;
  nextBlockOrdinal: Map<string, number>;
  lastAssistantItemId?: string;
  hasAssistantText: boolean;
  compaction?: { itemId: string; status: NonNullable<CompactionTimelineItemDraft["status"]>; boundarySeen: boolean };
  compactionSources: Set<string>;
}

/**
 * Claude SDK 原生消息的纯语义适配器。它只维护建立稳定身份所需的有界状态，
 * 不持久化、不发送 WebSocket，也不生成旧 Codex 事件。
 */
export class ClaudeSdkTimelineAdapter {
  private readonly turns = new Map<string, TurnState>();
  private fallbackEventCounter = 0;

  translate(message: unknown, context: ClaudeTimelineContext): AgentRuntimeEvent[] {
    const raw = asRecord(message);
    if (!raw || typeof raw.type !== "string") {
      return [];
    }

    const state = this.turnState(context);
    const sourceId = this.sourceId(raw, context);
    const events = this.translateRaw(raw, context, state, sourceId);
    this.trackSettled(state, events);
    return events;
  }

  /**
   * 进程结束（含中断、异常退出）时调用：把本轮仍处于 running 的工具与 Hook 收尾，
   * 避免 App 中永远显示“执行中”。后台子任务由 task_* 事件自行收尾，这里不处理。
   */
  finalizeTurn(
    context: ClaudeTimelineContext,
    status: "completed" | "failed" | "cancelled",
  ): AgentRuntimeEvent[] {
    const state = this.turns.get(turnStateKey(context));
    if (!state) {
      return [];
    }
    return [...this.settleRunningTools(
      context,
      state,
      `finalize-${status}`,
      status === "completed" ? "completed" : "cancelled",
    ), ...this.interruptCompaction(context, state, `finalize-${status}`)];
  }

  private translateRaw(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    switch (raw.type) {
      case "stream_event":
        return this.translateStreamEvent(raw, context, state, sourceId);
      case "assistant":
        return this.translateAssistant(raw, context, state, sourceId);
      case "user":
        return this.translateUser(raw, context, state, sourceId);
      case "result":
        return this.translateResult(raw, context, state, sourceId);
      case "tool_progress":
        return this.translateToolProgress(raw, context, state, sourceId);
      case "tool_use_summary":
        return this.translateToolSummary(raw, context, state, sourceId);
      case "rate_limit_event":
        return this.translateRateLimit(raw, context, state, sourceId);
      case "auth_status":
        return this.translateAuthStatus(raw, context, state, sourceId);
      case "system":
        return this.translateSystem(raw, context, state, sourceId);
      default:
        return [];
    }
  }

  private trackSettled(state: TurnState, events: AgentRuntimeEvent[]): void {
    for (const event of events) {
      if (event.type !== "timeline") {
        continue;
      }
      const mutation = event.mutation;
      if (mutation.operation === "complete") {
        state.settledItems.add(mutation.itemId);
      } else if (
        mutation.operation === "create"
        && mutation.item.kind === "tool-call"
        && mutation.item.status !== "running"
      ) {
        state.settledItems.add(mutation.itemId);
      }
    }
  }

  private settleRunningTools(
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
    status: "completed" | "cancelled",
  ): AgentRuntimeEvent[] {
    const events: AgentRuntimeEvent[] = [];
    for (const tool of [...state.tools.values(), ...state.hooks.values()]) {
      if (!state.createdItems.has(tool.itemId) || state.settledItems.has(tool.itemId)) {
        continue;
      }
      state.settledItems.add(tool.itemId);
      events.push(this.timelineEvent(context, sourceId, `settle-${tool.callId}`, {
        itemId: tool.itemId,
        operation: "complete",
        patch: {
          kind: "tool-call",
          status,
          detail: tool.detail,
          ...(status === "cancelled" ? { error: "工具未返回结果，轮次已结束" } : {}),
          updatedAt: this.occurredAt(context),
        },
      }));
    }
    return events;
  }

  private translateStreamEvent(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const event = asRecord(raw.event);
    if (!event || typeof event.type !== "string") {
      return [];
    }
    if (event.type === "message_start") {
      state.currentMessageId = readString(asRecord(event.message), ["id"])
        ?? buildStableRuntimeId("claude-message", context.turnId, sourceId);
      return [];
    }

    const index = readInteger(event, ["index"]);
    if (event.type === "content_block_start" && index !== undefined) {
      const contentBlock = asRecord(event.content_block);
      if (!contentBlock) {
        return [];
      }
      return this.startStreamBlock(
        contentBlock,
        index,
        context,
        state,
        sourceId,
      );
    }

    if (event.type === "content_block_delta" && index !== undefined) {
      return this.applyStreamDelta(
        asRecord(event.delta),
        index,
        context,
        state,
        sourceId,
      );
    }

    if (event.type === "content_block_stop" && index !== undefined) {
      return this.stopStreamBlock(index, context, state, sourceId);
    }
    return [];
  }

  private startStreamBlock(
    block: Record<string, unknown>,
    index: number,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const messageId = state.currentMessageId
      ?? buildStableRuntimeId("claude-message", context.turnId, sourceId);
    const type = readString(block, ["type"]);
    state.nextBlockOrdinal.set(
      messageId,
      Math.max(state.nextBlockOrdinal.get(messageId) ?? 0, index + 1),
    );

    if (type === "text" || type === "thinking" || type === "redacted_thinking") {
      const kind = type === "text" ? "assistant-message" : "reasoning";
      const itemId = this.messageItemId(kind, messageId, index, context);
      state.blocks.set(index, {
        index,
        messageId,
        itemId,
        kind,
        partialJson: "",
        finalizedByAssistant: false,
      });
      if (kind === "assistant-message") {
        state.lastAssistantItemId = itemId;
      }
      return this.ensureTextItem(
        kind,
        itemId,
        type === "redacted_thinking"
          ? REDACTED_THINKING_TEXT
          : readString(block, [type === "thinking" ? "thinking" : "text"]) ?? "",
        type === "redacted_thinking",
        context,
        state,
        sourceId,
        `block-${index}-create`,
      );
    }

    if (type === "tool_use" || type === "server_tool_use") {
      const callId = readString(block, ["id"])
        ?? buildStableRuntimeId("claude-call", context.turnId, messageId, index);
      const name = readString(block, ["name"]) ?? "unknown_tool";
      const itemId = this.toolItemId(callId, context);
      const tool: ToolState = state.tools.get(callId) ?? {
        itemId,
        callId,
        name,
        detail: buildClaudeToolDetail(name, block.input),
        permissionMode: context.permissionMode,
      };
      tool.name = name;
      tool.detail = mergeToolInput(tool.detail, buildClaudeToolDetail(name, block.input));
      state.tools.set(callId, tool);
      state.blocks.set(index, {
        index,
        messageId,
        itemId,
        kind: "tool-call",
        toolUseId: callId,
        toolName: name,
        partialJson: "",
        finalizedByAssistant: false,
      });
      return this.ensureToolItem(
        tool,
        "running",
        context,
        state,
        sourceId,
        `block-${index}-create`,
      );
    }
    return [];
  }

  private applyStreamDelta(
    delta: Record<string, unknown> | undefined,
    index: number,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    if (!delta) {
      return [];
    }
    let block = state.blocks.get(index);
    const deltaType = readString(delta, ["type"]);
    if (!block && (deltaType === "text_delta" || deltaType === "thinking_delta")) {
      const messageId = state.currentMessageId
        ?? buildStableRuntimeId("claude-message", context.turnId, sourceId);
      const kind = deltaType === "text_delta" ? "assistant-message" : "reasoning";
      const itemId = this.messageItemId(kind, messageId, index, context);
      block = {
        index,
        messageId,
        itemId,
        kind,
        partialJson: "",
        finalizedByAssistant: false,
      };
      state.blocks.set(index, block);
    }
    if (!block) {
      return [];
    }

    if (deltaType === "text_delta" || deltaType === "thinking_delta") {
      const text = readString(delta, deltaType === "text_delta" ? ["text"] : ["thinking", "text"]);
      if (!text) {
        return [];
      }
      const events = this.ensureTextItem(
        block.kind === "reasoning" ? "reasoning" : "assistant-message",
        block.itemId,
        "",
        false,
        context,
        state,
        sourceId,
        `block-${index}-implicit-create`,
      );
      events.push(this.timelineEvent(context, sourceId, `block-${index}-append`, {
        itemId: block.itemId,
        operation: "append",
        field: "text",
        delta: text,
      }));
      if (block.kind === "assistant-message") {
        state.lastAssistantItemId = block.itemId;
        state.hasAssistantText = true;
      }
      return events;
    }

    if (deltaType === "input_json_delta" && block.kind === "tool-call") {
      block.partialJson += readString(delta, ["partial_json"]) ?? "";
      const input = parseJsonObject(block.partialJson);
      if (!input || !block.toolUseId) {
        return [];
      }
      const tool = state.tools.get(block.toolUseId);
      if (!tool) {
        return [];
      }
      tool.detail = mergeToolInput(tool.detail, buildClaudeToolDetail(tool.name, input));
      return [this.toolPatchEvent(tool, context, sourceId, `block-${index}-input`)];
    }
    return [];
  }

  private stopStreamBlock(
    index: number,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const block = state.blocks.get(index);
    if (!block) {
      return [];
    }
    if (block.kind === "assistant-message" || block.kind === "reasoning") {
      return [
        this.timelineEvent(context, sourceId, `block-${index}-stop`, {
          itemId: block.itemId,
          operation: "complete",
          patch: {
            kind: block.kind,
            status: "completed",
            updatedAt: this.occurredAt(context),
          },
        }),
      ];
    }
    if (!block.toolUseId) {
      return [];
    }
    const tool = state.tools.get(block.toolUseId);
    if (!tool) {
      return [];
    }
    const input = parseJsonObject(block.partialJson);
    if (input) {
      tool.detail = mergeToolInput(tool.detail, buildClaudeToolDetail(tool.name, input));
    }
    return [this.toolPatchEvent(tool, context, sourceId, `block-${index}-stop`)];
  }

  private translateAssistant(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const message = asRecord(raw.message);
    const content = Array.isArray(message?.content) ? message.content : [];
    const messageId = readString(message, ["id"]) ?? sourceId;
    const events: AgentRuntimeEvent[] = [];
    for (const [localIndex, rawBlock] of content.entries()) {
      const block = asRecord(rawBlock);
      if (!block) {
        continue;
      }
      const type = readString(block, ["type"]);
      if (type === "text" || type === "thinking" || type === "redacted_thinking") {
        const kind = type === "text" ? "assistant-message" : "reasoning";
        const streamBlock = this.matchAssistantBlock(state, messageId, kind);
        const ordinal = streamBlock?.index
          ?? this.nextBlockOrdinal(state, messageId, localIndex);
        const itemId = streamBlock?.itemId
          ?? this.messageItemId(kind, messageId, ordinal, context);
        const text = type === "redacted_thinking"
          ? REDACTED_THINKING_TEXT
          : readString(block, [type === "thinking" ? "thinking" : "text"]) ?? "";
        events.push(...this.ensureTextItem(
          kind,
          itemId,
          "",
          type === "redacted_thinking",
          context,
          state,
          sourceId,
          `assistant-${ordinal}-create`,
        ));
        events.push(this.timelineEvent(context, sourceId, `assistant-${ordinal}-complete`, {
          itemId,
          operation: "complete",
          patch: {
            kind,
            text,
            status: "completed",
            ...(kind === "reasoning" && type === "redacted_thinking"
              ? { redacted: true }
              : {}),
            updatedAt: this.occurredAt(context, raw),
          },
        }));
        if (streamBlock) {
          streamBlock.finalizedByAssistant = true;
        }
        if (kind === "assistant-message") {
          state.lastAssistantItemId = itemId;
          state.hasAssistantText ||= text.length > 0;
        }
        continue;
      }

      if (type === "tool_use" || type === "server_tool_use") {
        const callId = readString(block, ["id"])
          ?? buildStableRuntimeId("claude-call", context.turnId, messageId, localIndex);
        const name = readString(block, ["name"]) ?? "unknown_tool";
        const itemId = this.toolItemId(callId, context);
        const tool: ToolState = state.tools.get(callId) ?? {
          itemId,
          callId,
          name,
          detail: buildClaudeToolDetail(name, block.input),
          permissionMode: context.permissionMode ?? readString(raw, ["permission_mode"]),
        };
        tool.name = name;
        tool.detail = mergeToolInput(tool.detail, buildClaudeToolDetail(name, block.input));
        state.tools.set(callId, tool);
        events.push(...this.ensureToolItem(
          tool,
          "running",
          context,
          state,
          sourceId,
          `assistant-tool-${callId}-create`,
        ));
        events.push(this.toolPatchEvent(
          tool,
          context,
          sourceId,
          `assistant-tool-${callId}-patch`,
        ));
      }
    }

    const assistantError = readString(raw, ["error"]);
    if (assistantError) {
      events.push(...this.createError(
        `Claude Code 返回错误：${assistantError}`,
        "claude_assistant_error",
        context,
        state,
        sourceId,
      ));
    }
    return events;
  }

  private translateUser(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const message = asRecord(raw.message);
    const content = message?.content;
    const blocks = Array.isArray(content) ? content : [];
    const toolResults = blocks
      .map(asRecord)
      .filter((block): block is Record<string, unknown> => block?.type === "tool_result");
    const events: AgentRuntimeEvent[] = [];
    for (const [index, block] of toolResults.entries()) {
      const callId = readString(block, ["tool_use_id"])
        ?? buildStableRuntimeId("claude-call", context.turnId, sourceId, index);
      const existing = state.tools.get(callId);
      const tool: ToolState = existing ?? {
        itemId: this.toolItemId(callId, context),
        callId,
        name: "unknown_tool",
        detail: buildClaudeToolDetail("unknown_tool", {}),
        permissionMode: context.permissionMode ?? readString(raw, ["permission_mode"]),
      };
      state.tools.set(callId, tool);
      events.push(...this.ensureToolItem(
        tool,
        "running",
        context,
        state,
        sourceId,
        `tool-result-${index}-create`,
      ));
      const text = extractClaudeToolResultText(block.content);
      const structured = toolResults.length === 1 ? raw.tool_use_result : undefined;
      tool.detail = mergeClaudeToolResult(tool.detail, text, structured, tool.name);
      const failed = block.is_error === true || !!tool.permissionDenied;
      events.push(this.timelineEvent(context, sourceId, `tool-result-${index}-complete`, {
        itemId: tool.itemId,
        operation: "complete",
        patch: {
          kind: "tool-call",
          status: failed ? "failed" : "completed",
          detail: tool.detail,
          ...(tool.permissionDenied ? { permissionDenied: tool.permissionDenied } : {}),
          ...(failed ? { error: tool.permissionDenied?.reason ?? (text || "工具执行失败") } : {}),
          updatedAt: this.occurredAt(context, raw),
        },
      }));
    }
    return events;
  }

  private translateResult(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const events: AgentRuntimeEvent[] = [];
    // 仅遍历本帧拒绝清单并按 callId 查 Map，不扫描全轮工具或创建审批。
    const denials = Array.isArray(raw.permission_denials) ? raw.permission_denials : [];
    for (const [index, entry] of denials.entries()) {
      const denial = asRecord(entry);
      if (!denial || !readString(denial, ["tool_use_id"])) continue;
      events.push(...this.translatePermissionDenied(denial, context, state, `${sourceId}-denial-${index}`, true));
    }
    const usage = asRecord(raw.usage);
    const inputTokens = readInteger(usage, ["input_tokens"]) ?? 0;
    const cachedInputTokens = readInteger(usage, ["cache_read_input_tokens"]) ?? 0;
    const outputTokens = readInteger(usage, ["output_tokens"]) ?? 0;
    const totalTokens = inputTokens + outputTokens;
    if (totalTokens > 0) {
      events.push({
        type: "usage-updated",
        eventId: this.eventId(context, sourceId, "usage"),
        sessionId: context.sessionId,
        turnId: context.turnId,
        occurredAt: this.occurredAt(context, raw),
        usage: {
          inputTokens,
          cachedInputTokens,
          outputTokens,
          totalTokens,
          modelContextWindow: extractContextWindow(raw.modelUsage),
        },
      });
    }

    const resultText = readString(raw, ["result"]);
    if (resultText && !state.hasAssistantText) {
      const itemId = state.lastAssistantItemId
        ?? this.messageItemId("assistant-message", sourceId, 0, context);
      events.push(...this.ensureTextItem(
        "assistant-message",
        itemId,
        "",
        false,
        context,
        state,
        sourceId,
        "result-create",
      ));
      events.push(this.timelineEvent(context, sourceId, "result-complete-text", {
        itemId,
        operation: "complete",
        patch: {
          kind: "assistant-message",
          text: resultText,
          status: raw.is_error === true ? "failed" : "completed",
          updatedAt: this.occurredAt(context, raw),
        },
      }));
      state.lastAssistantItemId = itemId;
      state.hasAssistantText = true;
    }

    const resultSubtype = readString(raw, ["subtype"]);
    if (
      raw.is_error === true
      || (resultSubtype !== undefined && resultSubtype !== "success")
    ) {
      const errors = Array.isArray(raw.errors)
        ? raw.errors.filter((item): item is string => typeof item === "string")
        : [];
      events.push({
        type: "turn-failed",
        eventId: this.eventId(context, sourceId, "turn-failed"),
        sessionId: context.sessionId,
        turnId: context.turnId,
        occurredAt: this.occurredAt(context, raw),
        error: errors.join("\n") || resultText || "Claude Code 执行失败",
      });
    } else {
      events.push({
        type: "turn-completed",
        eventId: this.eventId(context, sourceId, "turn-completed"),
        sessionId: context.sessionId,
        turnId: context.turnId,
        occurredAt: this.occurredAt(context, raw),
      });
    }
    return events;
  }

  private translateToolProgress(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const rawCallId = readString(raw, ["tool_use_id"]);
    if (!rawCallId) {
      return [];
    }
    // CLI 心跳进度的 id 是 `${toolUseId}-heartbeat-${n}`，必须还原成原工具，
    // 否则每次心跳都会新建一张永远停在“执行中”的空工具卡。
    const callId = rawCallId.replace(/-heartbeat-\d+$/, "");
    const tool = state.tools.get(callId);
    // 只更新已知且仍在运行的工具；进度事件本身不含参数，不单独建卡。
    if (!tool || state.settledItems.has(tool.itemId)) {
      return [];
    }
    const events = this.ensureToolItem(
      tool,
      "running",
      context,
      state,
      sourceId,
      "tool-progress-create",
    );
    events.push(this.timelineEvent(context, sourceId, "tool-progress-patch", {
      itemId: tool.itemId,
      operation: "patch",
      patch: {
        kind: "tool-call",
        elapsedSeconds: readNumber(raw, ["elapsed_time_seconds"]),
        updatedAt: this.occurredAt(context, raw),
      },
    }));
    return events;
  }

  private translateToolSummary(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const summary = readString(raw, ["summary"]);
    const ids = Array.isArray(raw.preceding_tool_use_ids)
      ? raw.preceding_tool_use_ids.filter((item): item is string => typeof item === "string")
      : [];
    if (!summary) {
      return [];
    }
    const callId = ids[0] ?? `summary:${sourceId}`;
    const existing = state.tools.get(callId);
    // 摘要在 tool_result 之后到达；已有真实结果的工具卡不能被一句摘要覆盖掉输出。
    if (existing && state.settledItems.has(existing.itemId)) {
      return [];
    }
    const tool = existing ?? {
      itemId: this.toolItemId(callId, context),
      callId,
      name: "工具摘要",
      detail: { type: "plain-text" as const, text: "" },
    };
    tool.detail = mergeClaudeToolResult(tool.detail, summary, undefined);
    state.tools.set(callId, tool);
    const events = this.ensureToolItem(
      tool,
      "running",
      context,
      state,
      sourceId,
      "tool-summary-create",
    );
    events.push(this.timelineEvent(context, sourceId, "tool-summary-complete", {
      itemId: tool.itemId,
      operation: "complete",
      patch: {
        kind: "tool-call",
        status: "completed",
        detail: tool.detail,
        updatedAt: this.occurredAt(context, raw),
      },
    }));
    return events;
  }

  private translateRateLimit(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const info = asRecord(raw.rate_limit_info);
    const status = readString(info, ["status"]);
    if (!status || status === "allowed") {
      return [];
    }
    const resetsAt = readNumber(info, ["resetsAt"]);
    const suffix = resetsAt ? `，重置时间 ${new Date(resetsAt * 1000).toISOString()}` : "";
    return this.createNotification(
      status === "rejected" ? `速率限制已阻止请求${suffix}` : `当前用量接近速率上限${suffix}`,
      status === "rejected" ? "warning" : "warning",
      "claude_rate_limit",
      context,
      state,
      sourceId,
    );
  }

  private translateAuthStatus(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const error = readString(raw, ["error"]);
    return error
      ? this.createError(error, "claude_auth_error", context, state, sourceId)
      : [];
  }

  private translateSystem(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const subtype = readString(raw, ["subtype"]);
    switch (subtype) {
      case "init":
        return [
          {
            type: "session-started",
            eventId: this.eventId(context, sourceId, "session-started"),
            sessionId: context.sessionId,
            turnId: context.turnId,
            occurredAt: this.occurredAt(context, raw),
            providerSessionId: readString(raw, ["session_id"])
              ?? context.providerSessionId,
            modelLabel: readString(raw, ["model"]),
          },
          {
            type: "turn-started",
            eventId: this.eventId(context, sourceId, "turn-started"),
            sessionId: context.sessionId,
            turnId: context.turnId,
            occurredAt: this.occurredAt(context, raw),
          },
        ];
      case "files_persisted":
        return this.translateFilesPersisted(raw, context, state, sourceId);
      case "local_command_output":
        return this.translateLocalCommand(raw, context, state, sourceId);
      case "task_started":
        return this.translateTaskStarted(raw, context, state, sourceId);
      case "task_progress":
        return this.translateTaskProgress(raw, context, state, sourceId);
      case "task_updated":
        return this.translateTaskUpdated(raw, context, state, sourceId);
      case "task_notification":
        return this.translateTaskNotification(raw, context, state, sourceId);
      case "hook_started":
      case "hook_progress":
      case "hook_response":
        return this.translateHook(raw, context, state, sourceId, subtype);
      case "api_retry":
        return this.createNotification(
          `API 请求失败，正在进行第 ${readInteger(raw, ["attempt"]) ?? 1}/${readInteger(raw, ["max_retries"]) ?? 1} 次重试`,
          "warning",
          "claude_api_retry",
          context,
          state,
          sourceId,
        );
      case "permission_denied":
        return this.translatePermissionDenied(raw, context, state, sourceId);
      case "compact_boundary":
        return this.translateCompaction(raw, context, state, sourceId);
      case "informational": {
        const message = readString(raw, ["content"]);
        if (!message) {
          return [];
        }
        return this.createNotification(
          message,
          raw.level === "warning" ? "warning" : "info",
          "claude_information",
          context,
          state,
          sourceId,
        );
      }
      case "notification": {
        const message = readString(raw, ["text"]);
        if (!message || raw.priority === "low") {
          return [];
        }
        return this.createNotification(
          message,
          raw.priority === "high" || raw.priority === "immediate" ? "warning" : "info",
          "claude_notification",
          context,
          state,
          sourceId,
        );
      }
      case "model_refusal_fallback":
        return this.createNotification(
          readString(raw, ["content"])
            ?? `模型已从 ${readString(raw, ["original_model"]) ?? "原模型"} 切换到 ${readString(raw, ["fallback_model"]) ?? "备用模型"}`,
          "warning",
          "claude_model_fallback",
          context,
          state,
          sourceId,
        );
      case "model_refusal_no_fallback":
        return this.createError(
          readString(raw, ["content"]) ?? "模型拒绝请求且没有可用备用模型",
          "claude_model_refusal",
          context,
          state,
          sourceId,
        );
      case "mirror_error":
        return this.createError(
          readString(raw, ["error"]) ?? "Claude 会话历史镜像失败",
          "claude_mirror_error",
          context,
          state,
          sourceId,
        );
      case "status":
        if (raw.status === "compacting" || raw.compact_result === "success" || raw.compact_result === "failed") {
          return this.translateCompaction(raw, context, state, sourceId);
        }
        return [];
      default:
        return [];
    }
  }

  private translateFilesPersisted(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const changes: Array<{
      path: string;
      status: "persisted" | "failed";
      error?: string;
    }> = [];
    for (const item of Array.isArray(raw.files) ? raw.files : []) {
      const file = asRecord(item);
      const path = readString(file, ["filename"]);
      if (path) {
        changes.push({ path, status: "persisted" });
      }
    }
    for (const item of Array.isArray(raw.failed) ? raw.failed : []) {
      const file = asRecord(item);
      const path = readString(file, ["filename"]);
      if (path) {
        changes.push({
          path,
          status: "failed",
          error: readString(file, ["error"]),
        });
      }
    }
    if (changes.length === 0) {
      return [];
    }
    const callId = `files:${sourceId}`;
    const tool: ToolState = {
      itemId: this.toolItemId(callId, context),
      callId,
      name: "文件保存",
      detail: { type: "file-change", changes },
    };
    state.tools.set(callId, tool);
    return this.ensureToolItem(
      tool,
      changes.some((change) => change.status === "failed") ? "failed" : "completed",
      context,
      state,
      sourceId,
      "files-create",
    );
  }

  private translateLocalCommand(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const text = readString(raw, ["content"]);
    if (!text) {
      return [];
    }
    const rawUuid = readString(raw, ["uuid"]) ?? sourceId;
    const callId = `local:${rawUuid}`;
    const tool: ToolState = {
      itemId: this.toolItemId(callId, context),
      callId,
      name: "本地命令",
      detail: { type: "plain-text", text },
    };
    state.tools.set(callId, tool);
    return this.ensureToolItem(
      tool,
      "completed",
      context,
      state,
      sourceId,
      "local-create",
    );
  }

  private translateTaskStarted(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const taskId = readString(raw, ["task_id"]);
    if (!taskId || raw.ambient === true || raw.skip_transcript === true) {
      if (taskId) {
        state.ambientTasks.add(taskId);
      }
      return [];
    }
    const callId = `task:${taskId}`;
    const tool: ToolState = {
      itemId: this.toolItemId(callId, context),
      callId,
      name: "子任务",
      detail: compact({
        type: "subagent" as const,
        agentType: readString(raw, ["subagent_type", "task_type"]),
        task: readString(raw, ["description", "prompt"]),
      }),
    };
    state.tasks.set(taskId, tool);
    return this.ensureToolItem(
      tool,
      "running",
      context,
      state,
      sourceId,
      "task-create",
    );
  }

  private translateTaskProgress(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const taskId = readString(raw, ["task_id"]);
    if (!taskId || state.ambientTasks.has(taskId)) {
      return [];
    }
    const tool = this.ensureTaskState(taskId, raw, context, state);
    const previous = tool.detail.type === "subagent" ? tool.detail : { type: "subagent" as const };
    tool.detail = compact({
      ...previous,
      progress: readString(raw, ["summary", "description"]),
    });
    const events = this.ensureToolItem(
      tool,
      "running",
      context,
      state,
      sourceId,
      "task-progress-create",
    );
    events.push(this.toolPatchEvent(tool, context, sourceId, "task-progress-patch"));
    return events;
  }

  private translateTaskUpdated(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const taskId = readString(raw, ["task_id"]);
    if (!taskId || state.ambientTasks.has(taskId)) {
      return [];
    }
    const tool = this.ensureTaskState(taskId, raw, context, state);
    const patch = asRecord(raw.patch);
    const status = readString(patch, ["status"]);
    const error = readString(patch, ["error"]);
    const mappedStatus = status === "completed"
      ? "completed"
      : status === "failed"
        ? "failed"
        : status === "killed"
          ? "cancelled"
          : "running";
    const events = this.ensureToolItem(
      tool,
      mappedStatus,
      context,
      state,
      sourceId,
      "task-updated-create",
      error,
    );
    if (events.length > 0 && mappedStatus !== "running") {
      return events;
    }
    events.push(this.timelineEvent(context, sourceId, "task-updated", {
      itemId: tool.itemId,
      operation: mappedStatus === "running" ? "patch" : "complete",
      patch: {
        kind: "tool-call",
        status: mappedStatus,
        ...(error ? { error } : {}),
        updatedAt: this.occurredAt(context, raw),
      },
    }));
    return events;
  }

  private translateTaskNotification(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const taskId = readString(raw, ["task_id"]);
    if (
      !taskId
      || state.ambientTasks.has(taskId)
      || raw.ambient === true
      || raw.skip_transcript === true
    ) {
      return [];
    }
    const tool = this.ensureTaskState(taskId, raw, context, state);
    const previous = tool.detail.type === "subagent" ? tool.detail : { type: "subagent" as const };
    const summary = readString(raw, ["summary"]);
    tool.detail = compact({ ...previous, result: summary });
    const status = raw.status === "completed"
      ? "completed"
      : raw.status === "stopped"
        ? "cancelled"
        : "failed";
    const events = this.ensureToolItem(
      tool,
      status,
      context,
      state,
      sourceId,
      "task-notification-create",
      status === "failed" ? summary ?? "子任务执行失败" : undefined,
    );
    if (events.length > 0) {
      return events;
    }
    events.push(this.timelineEvent(context, sourceId, "task-notification", {
      itemId: tool.itemId,
      operation: "complete",
      patch: {
        kind: "tool-call",
        status,
        detail: tool.detail,
        ...(status === "failed" ? { error: summary ?? "子任务执行失败" } : {}),
        updatedAt: this.occurredAt(context, raw),
      },
    }));
    return events;
  }

  private translateHook(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
    subtype: string,
  ): AgentRuntimeEvent[] {
    const hookId = readString(raw, ["hook_id"]);
    if (!hookId) {
      return [];
    }
    const callId = `hook:${hookId}`;
    const existing = state.hooks.get(hookId);
    const tool = existing ?? {
      itemId: this.toolItemId(callId, context),
      callId,
      name: readString(raw, ["hook_name"]) ?? "Hook",
      detail: compact({
        type: "hook" as const,
        name: readString(raw, ["hook_name"]),
        phase: readString(raw, ["hook_event"]),
      }),
    };
    state.hooks.set(hookId, tool);
    const events = this.ensureToolItem(
      tool,
      "running",
      context,
      state,
      sourceId,
      "hook-create",
    );
    if (subtype === "hook_started") {
      return events;
    }
    const previous = tool.detail.type === "hook" ? tool.detail : { type: "hook" as const };
    tool.detail = compact({
      ...previous,
      output: readString(raw, ["output", "stdout", "stderr"]),
      exitCode: readInteger(raw, ["exit_code"]),
    });
    if (subtype === "hook_progress") {
      events.push(this.toolPatchEvent(tool, context, sourceId, "hook-progress"));
      return events;
    }
    const status = raw.outcome === "success"
      ? "completed"
      : raw.outcome === "cancelled"
        ? "cancelled"
        : "failed";
    events.push(this.timelineEvent(context, sourceId, "hook-response", {
      itemId: tool.itemId,
      operation: "complete",
      patch: {
        kind: "tool-call",
        status,
        detail: tool.detail,
        ...(status === "failed"
          ? { error: readString(raw, ["stderr", "output"]) ?? "Hook 执行失败" }
          : {}),
        updatedAt: this.occurredAt(context, raw),
      },
    }));
    return events;
  }

  private translatePermissionDenied(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
    fromResult = false,
  ): AgentRuntimeEvent[] {
    // 子 Agent 由独立路由投影；带明确归属的补报不能写进主轮。
    if (readString(raw, ["agent_id", "parent_tool_use_id"])) return [];
    const callId = readString(raw, ["tool_use_id"])
      ?? buildStableRuntimeId("denied-tool", context.turnId, sourceId);
    const existing = state.tools.get(callId);
    const name = readString(raw, ["tool_name"]) ?? existing?.name ?? "unknown_tool";
    const previous = existing?.permissionDenied;
    // 轮末清单通常没有原因或模式，只补缺失；拒绝时刻的快照不随会话设置变化。
    const mode = previous?.mode ?? (fromResult
      ? existing?.permissionMode ?? context.permissionMode ?? readString(raw, ["permission_mode"])
      : context.permissionMode ?? readString(raw, ["permission_mode"]) ?? existing?.permissionMode);
    const permissionDenied = compact({
      mode,
      reason: readString(raw, ["decision_reason", "message"]) ?? previous?.reason ?? "工具权限被拒绝",
      source: readString(raw, ["decision_reason_type"]) ?? previous?.source,
    });
    const detail = raw.tool_input !== undefined || !existing
      ? mergeToolInput(existing?.detail ?? buildClaudeToolDetail(name, {}), buildClaudeToolDetail(name, raw.tool_input))
      : existing.detail;
    if (existing && previous && existing.name === name
      && isDeepStrictEqual(previous, permissionDenied) && isDeepStrictEqual(existing.detail, detail)) {
      return [];
    }
    const tool: ToolState = existing ?? {
      itemId: this.toolItemId(callId, context), callId, name, detail,
    };
    tool.name = name;
    tool.detail = detail;
    tool.permissionDenied = permissionDenied;
    state.tools.set(callId, tool);
    const events = this.ensureToolItem(
      tool, "failed", context, state, sourceId, `permission-denied-${callId}-create`, permissionDenied.reason,
    );
    if (events.length === 0) {
      events.push(this.timelineEvent(context, sourceId, `permission-denied-${callId}-complete`, {
        itemId: tool.itemId,
        operation: "complete",
        patch: {
          kind: "tool-call",
          name: tool.name,
          status: "failed",
          detail: tool.detail,
          permissionDenied,
          error: permissionDenied.reason,
          updatedAt: this.occurredAt(context, raw),
        },
      }));
    }
    return events;
  }

  private translateCompaction(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    if (state.compactionSources.has(sourceId)) return [];
    state.compactionSources.add(sourceId);
    const boundary = raw.subtype === "compact_boundary";
    const status = raw.compact_result === "failed" ? "failed"
      : boundary || raw.compact_result === "success" ? "completed" : "running";
    const current = state.compaction;
    if (status === "running" && current?.status === "running") return [];
    // SDK 可能同时发送 boundary 和 success；只更新同一条压缩记录。
    if (!boundary && status === "completed" && current?.status === "completed") return [];
    const metadata = asRecord(raw.compact_metadata);
    const before = readInteger(metadata, ["pre_tokens"]);
    const after = readInteger(metadata, ["post_tokens"]);
    const trigger = metadata?.trigger === "auto" || metadata?.trigger === "manual" ? metadata.trigger : undefined;
    const summary = status === "running" ? "正在压缩上下文…"
      : status === "failed" ? "上下文压缩失败"
      : before !== undefined
      ? `上下文已压缩：${before} tokens${after !== undefined ? ` → ${after} tokens` : ""}`
      : "上下文已压缩";
    const error = status === "failed" ? readString(raw, ["compact_error"]) : undefined;
    if (current && (current.status === "running" ||
        (boundary && current.status === "completed" && !current.boundarySeen))) {
      current.status = status;
      current.boundarySeen ||= boundary;
      return [this.timelineEvent(context, sourceId, "compaction-complete", {
        itemId: current.itemId, operation: "complete",
        patch: { kind: "compaction", status, summary, trigger, error, updatedAt: this.occurredAt(context, raw) },
      })];
    }
    const itemId = buildStableRuntimeId("claude-compaction", context.sessionId, context.turnId, sourceId);
    state.compaction = { itemId, status, boundarySeen: boundary };
    return this.ensureItem({
      itemId,
      sessionId: context.sessionId,
      turnId: context.turnId,
      kind: "compaction",
      createdAt: this.occurredAt(context, raw),
      updatedAt: this.occurredAt(context, raw),
      summary,
      status,
      trigger,
      error,
      providerMeta: this.providerMeta(raw, sourceId),
    }, context, state, sourceId, "compaction-create");
  }

  private interruptCompaction(context: ClaudeTimelineContext, state: TurnState, sourceId: string): AgentRuntimeEvent[] {
    if (state.compaction?.status !== "running") return [];
    state.compaction.status = "cancelled";
    return [this.timelineEvent(context, sourceId, "compaction-interrupted", {
      itemId: state.compaction.itemId, operation: "complete",
      patch: { kind: "compaction", status: "cancelled", summary: "上下文压缩已中断", updatedAt: this.occurredAt(context) },
    })];
  }

  private createNotification(
    message: string,
    level: "info" | "warning",
    code: string,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const itemId = buildStableRuntimeId("claude-notification", context.sessionId, context.turnId, sourceId, code);
    return this.ensureItem({
      itemId,
      sessionId: context.sessionId,
      turnId: context.turnId,
      kind: "notification",
      createdAt: this.occurredAt(context),
      updatedAt: this.occurredAt(context),
      level,
      message,
      code,
      providerMeta: { providerId: "claude-code", nativeId: sourceId },
    }, context, state, sourceId, `${code}-create`);
  }

  private createError(
    message: string,
    code: string,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
  ): AgentRuntimeEvent[] {
    const itemId = buildStableRuntimeId("claude-error", context.sessionId, context.turnId, sourceId, code);
    return this.ensureItem({
      itemId,
      sessionId: context.sessionId,
      turnId: context.turnId,
      kind: "error",
      createdAt: this.occurredAt(context),
      updatedAt: this.occurredAt(context),
      message,
      code,
      providerMeta: { providerId: "claude-code", nativeId: sourceId },
    }, context, state, sourceId, `${code}-create`);
  }

  private ensureTextItem(
    kind: "assistant-message" | "reasoning",
    itemId: string,
    text: string,
    redacted: boolean,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
    suffix: string,
  ): AgentRuntimeEvent[] {
    const common = {
      itemId,
      sessionId: context.sessionId,
      turnId: context.turnId,
      createdAt: this.occurredAt(context),
      updatedAt: this.occurredAt(context),
      text,
      status: "streaming" as const,
      providerMeta: { providerId: "claude-code", nativeId: sourceId },
    };
    const item: TimelineItemDraft = kind === "reasoning"
      ? { ...common, kind, ...(redacted ? { redacted: true } : {}) }
      : { ...common, kind };
    return this.ensureItem(item, context, state, sourceId, suffix);
  }

  private ensureToolItem(
    tool: ToolState,
    status: ToolCallTimelineItemDraft["status"],
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
    suffix: string,
    error?: string,
  ): AgentRuntimeEvent[] {
    return this.ensureItem({
      itemId: tool.itemId,
      sessionId: context.sessionId,
      turnId: context.turnId,
      kind: "tool-call",
      callId: tool.callId,
      name: tool.name,
      status: tool.permissionDenied ? "failed" : status,
      detail: tool.detail,
      ...(error ? { error } : {}),
      ...(tool.permissionDenied ? { permissionDenied: tool.permissionDenied, error: tool.permissionDenied.reason } : {}),
      createdAt: this.occurredAt(context),
      updatedAt: this.occurredAt(context),
      providerMeta: { providerId: "claude-code", nativeId: tool.callId },
    }, context, state, sourceId, suffix);
  }

  private ensureItem(
    item: TimelineItemDraft,
    context: ClaudeTimelineContext,
    state: TurnState,
    sourceId: string,
    suffix: string,
  ): AgentRuntimeEvent[] {
    if (state.createdItems.has(item.itemId)) {
      return [];
    }
    state.createdItems.add(item.itemId);
    return [this.timelineEvent(context, sourceId, suffix, {
      itemId: item.itemId,
      operation: "create",
      item,
    })];
  }

  private toolPatchEvent(
    tool: ToolState,
    context: ClaudeTimelineContext,
    sourceId: string,
    suffix: string,
  ): AgentRuntimeEvent {
    return this.timelineEvent(context, sourceId, suffix, {
      itemId: tool.itemId,
      operation: "patch",
      patch: {
        kind: "tool-call",
        name: tool.name,
        detail: tool.detail,
        ...(tool.permissionDenied ? { permissionDenied: tool.permissionDenied } : {}),
        updatedAt: this.occurredAt(context),
      },
    });
  }

  private timelineEvent(
    context: ClaudeTimelineContext,
    sourceId: string,
    suffix: string,
    mutation: TimelineMutation,
  ): AgentRuntimeEvent {
    return {
      type: "timeline",
      eventId: this.eventId(context, sourceId, suffix),
      sessionId: context.sessionId,
      turnId: context.turnId,
      occurredAt: this.occurredAt(context),
      mutation,
    };
  }

  private matchAssistantBlock(
    state: TurnState,
    messageId: string,
    kind: "assistant-message" | "reasoning",
  ): StreamBlockState | undefined {
    return [...state.blocks.values()]
      .sort((left, right) => left.index - right.index)
      .find((block) => (
        block.messageId === messageId
        && block.kind === kind
        && !block.finalizedByAssistant
      ));
  }

  private nextBlockOrdinal(
    state: TurnState,
    messageId: string,
    fallback: number,
  ): number {
    const next = state.nextBlockOrdinal.get(messageId) ?? fallback;
    state.nextBlockOrdinal.set(messageId, next + 1);
    return next;
  }

  private ensureTaskState(
    taskId: string,
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
    state: TurnState,
  ): ToolState {
    const existing = state.tasks.get(taskId);
    if (existing) {
      return existing;
    }
    const callId = `task:${taskId}`;
    const tool: ToolState = {
      itemId: this.toolItemId(callId, context),
      callId,
      name: "子任务",
      detail: compact({
        type: "subagent" as const,
        agentType: readString(raw, ["subagent_type", "task_type"]),
        task: readString(raw, ["description"]),
      }),
    };
    state.tasks.set(taskId, tool);
    return tool;
  }

  private turnState(context: ClaudeTimelineContext): TurnState {
    const key = turnStateKey(context);
    const existing = this.turns.get(key);
    if (existing) {
      this.turns.delete(key);
      this.turns.set(key, existing);
      return existing;
    }
    const state: TurnState = {
      blocks: new Map(),
      createdItems: new Set(),
      tools: new Map(),
      tasks: new Map(),
      hooks: new Map(),
      ambientTasks: new Set(),
      settledItems: new Set(),
      nextBlockOrdinal: new Map(),
      hasAssistantText: false,
      compactionSources: new Set(),
    };
    this.turns.set(key, state);
    while (this.turns.size > MAX_TURN_STATES) {
      const oldest = this.turns.keys().next().value as string | undefined;
      if (!oldest) {
        break;
      }
      this.turns.delete(oldest);
    }
    return state;
  }

  private sourceId(
    raw: Record<string, unknown>,
    context: ClaudeTimelineContext,
  ): string {
    const nativeId = readString(raw, ["uuid"]);
    if (nativeId) {
      return nativeId;
    }
    this.fallbackEventCounter += 1;
    return buildStableRuntimeId(
      "claude-source",
      context.sessionId,
      context.turnId,
      readString(raw, ["type"]),
      readString(raw, ["subtype"]),
      this.fallbackEventCounter,
    );
  }

  private messageItemId(
    kind: "assistant-message" | "reasoning",
    messageId: string,
    index: number,
    context: ClaudeTimelineContext,
  ): string {
    return buildStableRuntimeId(
      kind === "reasoning" ? "claude-reasoning" : "claude-message",
      context.sessionId,
      context.turnId,
      messageId,
      index,
    );
  }

  private toolItemId(callId: string, context: ClaudeTimelineContext): string {
    return buildStableRuntimeId(
      "claude-tool",
      context.sessionId,
      context.turnId,
      callId,
    );
  }

  private eventId(
    context: ClaudeTimelineContext,
    sourceId: string,
    suffix: string,
  ): string {
    return buildStableRuntimeId(
      "claude-event",
      context.sessionId,
      context.turnId,
      sourceId,
      suffix,
    );
  }

  private occurredAt(
    context: ClaudeTimelineContext,
    raw?: Record<string, unknown>,
  ): string {
    return readString(raw, ["timestamp"])
      ?? context.receivedAt
      ?? new Date().toISOString();
  }

  private providerMeta(
    raw: Record<string, unknown>,
    sourceId: string,
  ): TimelineItemDraft["providerMeta"] {
    return {
      providerId: "claude-code",
      nativeType: [readString(raw, ["type"]), readString(raw, ["subtype"])]
        .filter(Boolean)
        .join("/"),
      nativeId: sourceId,
    };
  }
}

function turnStateKey(context: ClaudeTimelineContext): string {
  return `${context.sessionId}\u0000${context.turnId}`;
}

function extractContextWindow(modelUsage: unknown): number | undefined {
  const usage = asRecord(modelUsage);
  if (!usage) {
    return undefined;
  }
  for (const value of Object.values(usage)) {
    const model = asRecord(value);
    const contextWindow = readInteger(model, ["contextWindow", "context_window"]);
    if (contextWindow !== undefined && contextWindow > 0) {
      return contextWindow;
    }
  }
  return undefined;
}

function parseJsonObject(value: string): Record<string, unknown> | undefined {
  if (!value.trim()) {
    return undefined;
  }
  try {
    return asRecord(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function readString(
  source: Record<string, unknown> | undefined,
  keys: string[],
): string | undefined {
  if (!source) {
    return undefined;
  }
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  return undefined;
}

function readNumber(
  source: Record<string, unknown> | undefined,
  keys: string[],
): number | undefined {
  if (!source) {
    return undefined;
  }
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }
  return undefined;
}

function readInteger(
  source: Record<string, unknown> | undefined,
  keys: string[],
): number | undefined {
  const value = readNumber(source, keys);
  return value === undefined ? undefined : Math.trunc(value);
}

function compact<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  ) as T;
}

/** 流式输入和最终 assistant 消息可能只携带部分字段，更新时保留已知详情。 */
function mergeToolInput(
  previous: ToolTimelineDetail,
  next: ToolTimelineDetail,
): ToolTimelineDetail {
  if (previous.type !== next.type) {
    return next;
  }
  return { ...previous, ...next } as ToolTimelineDetail;
}
