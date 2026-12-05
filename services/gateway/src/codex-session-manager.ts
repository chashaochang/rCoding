import type { TurnFileUndoService } from "./turn-file-undo-service.js";
import { TurnSpeedTracker } from "./turn-speed-tracker.js";
import { EventEmitter } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  ApprovalDecision,
  ApprovalPermissionMetadata,
  ApprovalRequest,
  ApprovalResolveMode,
} from "./approval.js";
import { ApprovalStore } from "./approval-store.js";
import { piApprovalMethod } from "./pi-agent-approval-policy.js";
import {
  AgentContentStore,
  type AgentContentPage,
} from "./agent-content-store.js";
import type { TimelineItem } from "./agent-runtime-event.js";
import { AgentTimelineSessionService } from "./agent-timeline-session-service.js";
import { AgentTimelineStore } from "./agent-timeline-store.js";
import type { AgentTimelineUpdate } from "./agent-timeline-stream.js";
import type { AntigravityRuntimeClient } from "./antigravity-runtime-client.js";
import { AntigravitySessionLifecycle, assertAntigravityTurnConfig } from "./antigravity-session-lifecycle.js";
import { DevecoCodeSessionLifecycle, assertDevecoCodeTurnConfig } from "./deveco-code-session-lifecycle.js";
import type { DevecoCodeRuntimeClient } from "./deveco-code-runtime-client.js";
import { appendAttachmentPrompt } from "./attachment.js";
import {
  ClaudeCodeRuntimeClient,
  ClaudeSteerUnavailableError,
  type ClaudeRuntimeEvent,
} from "./claude-code-runtime-client.js";
import {
  PiAgentRuntimeClient,
  type PiAgentRuntimeEvent,
} from "./pi-agent-runtime-client.js";
import {
  DeepSeekHarnessRuntimeClient,
  type DeepSeekHarnessRuntimeEvent,
} from "./deepseek-harness-runtime-client.js";
import { PI_RECOVERY_MAX_EVENTS, recoverPiPendingOutputs, latestPiTurnId } from './pi-agent-session-recovery.js';
import { buildDeepSeekHarnessPromptContent } from "./deepseek-harness-prompt.js";
import { ClaudeSessionImportService } from "./claude-session-import.js";
import {
  CodexAppServerClient,
  CodexAppServerTransientError,
  codexPermissionSettingsForMode,
} from "./codex-app-server-client.js";
import type {
  CodexSkillReference,
  CodexThreadOptions,
  ThreadStartResponse,
} from "./codex-app-server-client.js";
import {
  isObsoleteCodexTurnStart,
  markCodexTurnStarted,
  normalizeCodexTurnTimestamp,
} from "./codex-turn-lifecycle.js";
import {
  AssistantSessionPolicyService,
  type AssistantSessionPolicy,
} from "./assistant-session-policy.js";
import { AssistantSessionRuntime } from "./assistant-session-runtime.js";
import { AssistantApiTools } from "./assistant-api-tools.js";
import { AssistantApiSessionService, isAssistantApiSession } from "./assistant-api-session-service.js";
import type { AssistantSessionCapability } from "./codex-runtime-capabilities.js";
import {
  CodexSessionImportService,
  type CodexArchiveCursor,
  type CodexReplayImportProgress,
  type CodexReplayParseState,
  type ImportedSessionReplay,
  type ImportableThreadSummary,
  selectImportableThreadTitle,
  trimReplayEventsToRecentRounds,
} from "./codex-session-import.js";
import type { CodexImportSyncCursorStoreLike } from "./codex-import-sync-cursor.js";
import { loadGatewayConfig, type GatewayConfig } from "./config.js";
import {
  FileSystemGeneratedImageCollector,
  type GeneratedImageCollector,
  type GeneratedImageSnapshot,
} from "./generated-image-collector.js";
import {
  MAX_DIRECT_GENERATED_IMAGE_BYTES,
  MAX_GENERATED_IMAGES_PER_TURN,
  parseGeneratedImageBase64,
  persistGeneratedImageResult,
  type GeneratedImageResult,
} from "./generated-image-result.js";
import type { InputRequest } from "./input-request.js";
import { InputRequestStore } from "./input-request-store.js";
import { SessionInputService, type SubmitInputOptions } from "./session-input-service.js";
import { asyncQuestionFields } from "./structured-input.js";
import { attachInlineVisualizationBlocks } from "./inline-visualization.js";
import {
  buildImportableThreadGroups,
  buildGroupedImportCatalog,
} from "./importable-thread-groups.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionBranchCoordinator, SessionBranchError, type BranchSessionRequest } from "./session-branch.js";
import { SessionHandoffService } from "./session-handoff.js";
import { createHandoffSummarizer, type HandoffSummarizer } from "./session-handoff-model.js";
import { copyBranchHistory, type BranchHistoryResult } from "./session-branch-history.js";
import { recoverCodexBranchTurn } from "./session-branch-recovery.js";
import { reconcileCodexSession, matchesReconciliationTarget, type ReconciliationTarget } from "./codex-session-reconciliation.js";
import { SessionReconciliationService } from "./session-reconciliation-service.js";
import { copyAssistantBranchFiles, remapAssistantBranchPaths } from "./session-branch-files.js";
import { SessionBusyError, SessionTurnLock } from "./session-turn-lock.js";
import { SessionStartupOperation } from "./session-startup-operation.js";
import {
  type ApprovalRequestedPayload,
  type ApprovalResolvedPayload,
  type InputRequestedPayload,
  type InputResolvedPayload,
  type ServerMessage,
  type SessionFinishedPayload,
  type SessionGeneratedImagePayload,
  type SessionMemoryCitationPayload,
  type SessionOutputPayload,
  type SessionPlanStep,
  type SessionPlanStepStatus,
  type SessionPlanUpdatedPayload,
  type SessionSubagent,
  type SessionSubagentActivityType,
  type SessionSubagentStatus,
  type SessionSubagentOutputPayload,
  type SessionSubagentsUpdatedPayload,
  type SessionStartedPayload,
  type SessionStatusPayload,
  type SessionTimelinePayload,
  type SessionUserInputPayload,
} from "./protocol.js";
import { normalizeSessionMemoryCitation } from "./session-memory-citation.js";
import type { GatewayMemoryRuntime, MemoryTurnContext, PreparedMemory } from "./gateway-memory-types.js";
import { appendGatewayMemory, deliverGatewayMemory, gatewayMemoryReference, memoryTurnContext, prepareGatewayMemory } from "./gateway-memory-runtime.js";
import { SessionStore } from "./session-store.js";
import { SessionSubagentHistoryStore } from "./session-subagent-history.js";
import { isTerminalSubagentStatus, mergeSessionSubagentPayload } from "./session-subagent-state.js";
import type {
  ResolvedSessionProvider,
  SessionProviderResolver,
} from "./session-provider-resolver.js";
import { MAX_PROVIDER_CONFIGS, type StoredProviderConfig } from "./provider-config.js";
import {
  providerCapabilitiesForSessionProvider,
  type ProviderActionCapabilities,
} from "./provider-capabilities.js";
import { resolveProviderModelForStart } from "./provider-model-resolution.js";
import {
  RCODING_SCHEDULE_MCP_SERVER_NAME,
  ScheduleToolPolicy,
} from "./schedule-tool-policy.js";
import {
  rcodingScheduleDeveloperInstructions,
  resolveRcodingScheduleSkill,
} from "./schedule-skill-policy.js";
import {
  SESSION_REASONING_EFFORTS,
  isSessionPermissionMode,
  isSessionReasoningEffort,
  parseSessionType,
  sessionTypeOf,
  type RemoteSession,
  type SessionAttachment,
  type SessionMemoryMode,
  type SessionPermissionMode,
  type SessionReasoningEffort,
  type SessionServiceTier,
  type SessionType,
} from "./session.js";
import {
  appendWorkspaceFileReferencePrompt,
  type WorkspaceFileReference,
} from "./workspace-file.js";
import { prepareWorkspaceDirectory } from "./workspace-directory.js";
import { normalizeWorkspacePath } from "./workspace-path.js";

export interface SessionRuntimeConfigInput {
  model?: string;
  reasoningEffort?: SessionReasoningEffort | null;
  serviceTier?: SessionServiceTier | null;
  permissionMode?: SessionPermissionMode;
}

type NormalizedSessionRuntimeConfig = Omit<SessionRuntimeConfigInput, "reasoningEffort"> & {
  reasoningEffort?: SessionReasoningEffort;
};

export interface SessionRuntimeModelCapabilities {
  getReasoningCapabilities?(
    provider: RemoteSession["provider"] | undefined,
    model: string | undefined,
    providerConfigId?: string,
  ): Promise<import("./model-reasoning-capabilities.js").ModelReasoningCapabilities | undefined>;
  getDefaultReasoningEffort?(
    provider: RemoteSession["provider"] | undefined,
    model: string | undefined,
    providerConfigId?: string,
  ): SessionReasoningEffort | undefined | Promise<SessionReasoningEffort | undefined>;
  supportsReasoningEffort?(
    provider: RemoteSession["provider"] | undefined,
    model: string | undefined,
    reasoningEffort: SessionReasoningEffort,
    providerConfigId?: string,
  ): boolean | Promise<boolean>;
  supportsServiceTier(
    provider: RemoteSession["provider"] | undefined,
    model: string | undefined,
    serviceTier: SessionServiceTier,
    providerConfigId?: string,
  ): boolean | Promise<boolean>;
}

export interface StartSessionRequest {
  sessionType?: SessionType;
  workspacePath?: string;
  prompt: string;
  title?: string;
  args?: string[];
  provider?: RemoteSession["provider"];
  providerConfigId?: string;
  providerDisplayName?: string;
  /** 仅 Gateway 内部传递，禁止持久化到会话或通过 API 接收。 */
  providerConfig?: StoredProviderConfig;
  agentPreset?: string;
  forkedFromSessionId?: string;
  runtimeConfig?: SessionRuntimeConfigInput;
  skillName?: string;
  scheduleToolsEnabled?: boolean;
  scheduleId?: string;
  scheduleRunId?: string;
  hiddenAt?: string;
}

export interface ContinueSessionRequest {
  clientUserMessageId?: string;
  sessionId: string;
  prompt: string;
  attachments?: SessionAttachment[];
  workspaceFileRefs?: WorkspaceFileReference[];
  runtimeConfig?: SessionRuntimeConfigInput;
  skillName?: string;
  scheduleToolsEnabled?: boolean;
}

interface CodexSkillResolver {
  resolveEnabledSkill(cwd: string, name: string, providerId?: string): Promise<CodexSkillReference>;
}

interface CodexMemorySettingsReader {
  getSettings(providerId?: string): Promise<{ supported: boolean; enabled: boolean }>;
}

export interface SteerSessionRequest {
  deliveryMode?: "steer" | "followUp";
  clientUserMessageId?: string;
  sessionId: string;
  prompt: string;
  attachments?: SessionAttachment[];
  workspaceFileRefs?: WorkspaceFileReference[];
}

export interface ForkSessionRequest {
  sessionId: string;
  prompt?: string;
  title?: string;
  runtimeConfig?: SessionRuntimeConfigInput;
}

interface CodexSessionManagerOptions {
  handoffSummarizer?: HandoffSummarizer;
  gatewayMemory?: GatewayMemoryRuntime;
  assistantApiTools?: AssistantApiTools;
  assistantApiFetch?: typeof fetch;
  turnFileUndo?: Pick<TurnFileUndoService, "observe" | "beginRun">;
  providerPolicyService?: (providerId: string) => AssistantSessionPolicyService;
  capability?: AssistantSessionCapability;
  runtime?: AssistantSessionRuntime;
  policyService?: AssistantSessionPolicyService;
  scheduleToolPolicy?: ScheduleToolPolicy;
  timelineStore?: AgentTimelineStore;
  contentStore?: AgentContentStore;
  providerResolver?: SessionProviderResolver;
  antigravityClient?: AntigravityRuntimeClient;
  flushAntigravityBinding?: () => Promise<void>;
  devecoCodeClient?: DevecoCodeRuntimeClient;
  flushDevecoCodeBinding?: () => Promise<void>;
}

interface CodexExecutionContext {
  workspacePath: string;
  permissionMode?: SessionPermissionMode;
  assistantPolicy?: AssistantSessionPolicy;
  threadPermissionOptions: Pick<
    CodexThreadOptions,
    | "approvalPolicy"
    | "approvalsReviewer"
    | "sandbox"
    | "permissions"
    | "environments"
    | "runtimeWorkspaceRoots"
    | "baseInstructions"
    | "developerInstructions"
    | "config"
  >;
  turnPermissionOptions: Pick<
    import("./codex-app-server-client.js").CodexTurnInput,
    | "approvalPolicy"
    | "approvalsReviewer"
    | "sandboxPolicy"
    | "environments"
    | "runtimeWorkspaceRoots"
  >;
}

export class SessionActionUnavailableError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly sessionId?: string,
  ) {
    super(message);
    this.name = "SessionActionUnavailableError";
  }
}

type ProviderSessionAction = keyof ProviderActionCapabilities;

function sessionProviderDisplayName(session: RemoteSession): string {
  const configured = session.providerDisplayName?.trim();
  if (configured) return configured;
  switch (session.provider) {
    case "claude-code":
      return "Claude Code";
    case "pi-agent":
      return "PI Agent";
    case "deepseek-harness":
      return "DeepSeek Harness";
    case "antigravity":
      return "Antigravity CLI";
    case "deveco-code":
      return "DevEco Code";
    case "codex":
    case undefined:
      return "Codex";
    default:
      return "当前 Provider";
  }
}

function providerActionUnavailableError(
  session: RemoteSession,
  action: ProviderSessionAction,
): SessionActionUnavailableError {
  const providerName = sessionProviderDisplayName(session);
  const definitions: Record<ProviderSessionAction, { code: string; message: string }> = {
    continue: {
      code: "provider_continue_unsupported",
      message: `${providerName} 当前不支持继续已完成会话，请使用按此配置重建`,
    },
    interrupt: {
      code: "provider_interrupt_unsupported",
      message: `${providerName} 当前不支持中断会话`,
    },
    steer: {
      code: "provider_steer_unsupported",
      message: `${providerName} 当前不支持运行中插话，请等待本轮结束`,
    },
    fork: {
      code: "provider_fork_unsupported",
      message: `${providerName} 当前不支持原生分叉`,
    },
    handoff: { code: "handoff_unavailable", message: `${providerName} 不支持交接会话` },
    rebuild: {
      code: "provider_rebuild_unsupported",
      message: `${providerName} 当前不支持按现有会话重建`,
    },
    updateRuntimeConfig: {
      code: "provider_runtime_config_unsupported",
      message: `${providerName} 当前不支持修改现有会话的运行配置，请使用按此配置重建`,
    },
  };
  const definition = definitions[action];
  return new SessionActionUnavailableError(
    definition.code,
    definition.message,
    session.id,
  );
}

function requireProviderSessionAction(
  session: RemoteSession,
  action: ProviderSessionAction,
): void {
  const capabilities = providerCapabilitiesForSessionProvider(
    session.provider ?? "codex",
  );
  if (!capabilities.actions[action]) {
    throw providerActionUnavailableError(session, action);
  }
}

type SessionEventListener = (message: ServerMessage) => void;

interface ExternalSessionSyncState {
  subscriptionCount: number;
  archivePath?: string;
  offset: number;
  partialLine: string;
  parseState?: CodexReplayParseState;
  cursorTimestampMs: number;
  cursorBootstrapped: boolean;
  seenEventKeys: Set<string>;
  seenAgentMessageSemanticKeys: Map<string, number>;
  timer?: ReturnType<typeof setTimeout>;
  syncing: boolean;
  idlePolls: number;
}

type JsonRpcNotification = {
  method: string;
  params?: Record<string, unknown>;
};

type JsonRpcServerRequest = {
  id: string | number;
  method: string;
  params?: Record<string, unknown>;
};

interface CapturedGeneratedImage {
  sha256: string;
  relativePath: string;
}

const EXTERNAL_SYNC_ACTIVE_INTERVAL_MS = 1500;
const EXTERNAL_SYNC_IDLE_INTERVAL_MS = 5000;
const EXTERNAL_SYNC_IDLE_BACKOFF_POLLS = 4;
const EXTERNAL_SYNC_MAX_BYTES_PER_READ = 1024 * 1024;
const EXTERNAL_SYNC_MAX_READS_PER_TICK = 4;
const EXTERNAL_SYNC_SEMANTIC_DEDUPE_HISTORY_LIMIT = 500;
const EXTERNAL_SYNC_SEMANTIC_DEDUPE_MAX_KEYS = 1000;
const EXTERNAL_SYNC_AGENT_MESSAGE_DEDUPE_WINDOW_MS = 2 * 60 * 1000;
const PERSISTED_TERMINAL_STATUS_RECOVERY_EVENT_LIMIT = 1000;
const GENERATED_IMAGE_ARCHIVE_BYTES_PER_READ = 40 * 1024 * 1024;
const GENERATED_IMAGE_ARCHIVE_MAX_READS = 8;
const SUBAGENT_HISTORY_PAGE_SIZE = 500;
const SUBAGENT_HISTORY_MAX_PAGES = 4;
const SUBAGENT_HISTORY_MAX_ENTRIES = 2_000;

function nowIso(): string {
  return new Date().toISOString();
}

function toIsoFromEpochSeconds(value: number | undefined): string {
  if (!value || Number.isNaN(value)) {
    return nowIso();
  }

  return new Date(value * 1000).toISOString();
}

function createSessionTitle(input: StartSessionRequest): string {
  if (input.title && input.title.trim().length > 0) {
    return input.title.trim();
  }

  return input.prompt.slice(0, 32) || "Codex 会话";
}

function normalizeLatestPrompt(prompt: string): string | undefined {
  const normalizedPrompt = prompt.trim();
  return normalizedPrompt.length > 0 ? normalizedPrompt : undefined;
}

function normalizeRuntimeConfig(
  input: SessionRuntimeConfigInput | undefined,
): NormalizedSessionRuntimeConfig {
  const model = input?.model?.trim();
  const reasoningEffort = input?.reasoningEffort ?? undefined;
  const serviceTier = input?.serviceTier;
  const permissionMode = input?.permissionMode;
  if (reasoningEffort && !isSessionReasoningEffort(reasoningEffort)) {
    throw new Error(
      "reasoningEffort 必须是模型声明的推理档位",
    );
  }
  if (
    serviceTier !== undefined
    && serviceTier !== null
    && serviceTier !== "fast"
  ) {
    throw new Error("unsupported_service_tier");
  }
  if (permissionMode && !isSessionPermissionMode(permissionMode)) {
    throw new Error("unsupported_permission_mode");
  }

  return {
    model: model && model.length > 0 ? model : undefined,
    reasoningEffort,
    serviceTier,
    permissionMode,
  };
}

function assertReasoningEffortSupported(
  provider: RemoteSession["provider"] | undefined,
  model: string | undefined,
  reasoningEffort: SessionReasoningEffort | undefined,
): void {
  if (reasoningEffort && !isSessionReasoningEffort(reasoningEffort)) {
    throw new Error(
      `当前 Provider 或模型不支持 ${reasoningEffort} 推理强度`,
    );
  }
}

async function resolveSupportedReasoningEffort(
  capabilities: SessionRuntimeModelCapabilities | undefined,
  provider: RemoteSession["provider"] | undefined,
  model: string | undefined,
  reasoningEffort: SessionReasoningEffort | undefined,
  rejectUnsupported: boolean,
  providerConfigId?: string,
  useConfiguredDefault = true,
): Promise<SessionReasoningEffort | undefined> {
  const inheritPiDefault = provider === "pi-agent" && !reasoningEffort && useConfiguredDefault;
  // 开发会话保留人工默认档位；普通对话的空值表示不向上游传推理参数。
  if (!reasoningEffort && useConfiguredDefault && capabilities?.getDefaultReasoningEffort) {
    reasoningEffort = await capabilities.getDefaultReasoningEffort(provider, model, providerConfigId);
  }
  if (!reasoningEffort) {
    return undefined;
  }

  assertReasoningEffortSupported(provider, model, reasoningEffort);
  // 首次使用时发现目录可能尚无 SDK。继承值交给执行路径安装后、创建原生会话前校验，
  // 避免空目录阻断按需安装；显式选择和历史覆盖仍按目录检查。
  if (inheritPiDefault) return reasoningEffort;
  if (provider === "deepseek-harness" && capabilities?.getReasoningCapabilities) {
    const reasoning = await capabilities.getReasoningCapabilities(provider, model, providerConfigId);
    // 隐藏不支持的控件后，历史会话和旧客户端仍可能保留档位；仅在 DSH 明确
    // 不支持参数时清除它，目录未知/请求失败不能冒充不支持，也不影响其他协议。
    if (reasoning?.status === "unsupported") return undefined;
  }
  if (!capabilities?.supportsReasoningEffort) {
    return reasoningEffort;
  }

  let supported = false;
  try {
    supported = Boolean(
      await capabilities.supportsReasoningEffort(
        provider,
        model,
        reasoningEffort,
        providerConfigId,
      ),
    );
  } catch {
    supported = false;
  }
  if (supported) {
    return reasoningEffort;
  }
  // 显式或历史档位均不能静默降级；用户选择默认后才清除覆盖。
  throw new Error(
    `当前 Provider 或模型不支持 ${reasoningEffort} 推理强度，请选择默认或可用档位`,
  );
}

function mergeRuntimeConfig(
  session: RemoteSession,
  input: SessionRuntimeConfigInput | undefined,
): NormalizedSessionRuntimeConfig {
  const normalizedInput = normalizeRuntimeConfig(input);
  const capabilities = providerCapabilitiesForSessionProvider(
    session.provider ?? "codex",
  );
  const permissionModes = capabilities.runtimeConfig.permissionModes;
  if (
    normalizedInput.permissionMode
    && !permissionModes.includes(normalizedInput.permissionMode)
  ) {
    throw new SessionActionUnavailableError(
      "provider_permission_mode_unsupported",
      `${sessionProviderDisplayName(session)} 不支持该会话权限模式`,
      session.id,
    );
  }
  const storedPermissionMode = session.permissionMode
    && permissionModes.includes(session.permissionMode)
    ? session.permissionMode
    : undefined;
  const runtimeConfig = {
    model: normalizedInput.model ?? session.modelOverride,
    reasoningEffort: input?.reasoningEffort === null
      ? undefined
      : normalizedInput.reasoningEffort ?? session.reasoningEffort,
    serviceTier:
      normalizedInput.serviceTier !== undefined
        ? normalizedInput.serviceTier
        : session.serviceTier,
    permissionMode: sessionTypeOf(session) === "assistant"
      ? undefined
      : normalizedInput.permissionMode
        ?? storedPermissionMode
        ?? permissionModes[0],
  };
  assertReasoningEffortSupported(
    session.provider ?? "codex",
    runtimeConfig.model ?? session.modelLabel,
    runtimeConfig.reasoningEffort,
  );
  return runtimeConfig;
}

async function assertServiceTierSupported(
  capabilities: SessionRuntimeModelCapabilities | undefined,
  provider: RemoteSession["provider"] | undefined,
  model: string | undefined,
  serviceTier: SessionServiceTier | null | undefined,
  providerConfigId?: string,
): Promise<void> {
  if (!serviceTier) {
    return;
  }
  if (provider === "claude-code") {
    throw new Error("Claude Code 会话不支持快速模式");
  }

  let supported = false;
  try {
    supported = Boolean(
      await capabilities?.supportsServiceTier(provider, model, serviceTier, providerConfigId),
    );
  } catch {
    supported = false;
  }
  if (!supported) {
    throw new Error("当前模型不支持快速模式");
  }
}

function codexProviderName(
  providerConfig: StoredProviderConfig | undefined,
): string | undefined {
  return providerConfig?.type === "codex"
    || providerConfig?.type === "openai-compatible"
    ? providerConfig.providerName
    : undefined;
}

function isActiveSessionStatus(status: RemoteSession["status"]): boolean {
  return (
    status === "starting" ||
    status === "running" ||
    status === "waiting-approval"
  );
}

function isTerminalSessionStatus(status: RemoteSession["status"]): boolean {
  return (
    status === "completed" || status === "failed" || status === "cancelled"
  );
}

function hasContradictoryFinishedState(session: RemoteSession): boolean {
  return (
    isActiveSessionStatus(session.status) &&
    !session.activeTurnId &&
    Boolean(session.finishedAt || session.lastTurnFinishedAt)
  );
}

function terminalStatusFromHistoryMessage(
  message: ServerMessage,
): RemoteSession["status"] | undefined {
  if (
    message.type !== "session-status" &&
    message.type !== "session-finished"
  ) {
    return undefined;
  }

  const status = message.payload.session.status;
  return isTerminalSessionStatus(status) ? status : undefined;
}

function isMissingActiveTurnError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  const message = error.message.toLowerCase();
  return (
    message.includes("thread not found") || message.includes("turn not found")
  );
}

function getProviderSessionId(session: RemoteSession): string {
  return session.providerSessionId?.trim() || session.id;
}

function activePermissionProfileId(response: {
  activePermissionProfile?: { id?: string | null } | null;
}): string | undefined {
  const profileId = response.activePermissionProfile?.id?.trim();
  return profileId || undefined;
}

function mergePastProviderSessionIds(
  existing: string[] | undefined,
  previousId: string | undefined,
  currentId: string | undefined,
): string[] | undefined {
  const normalizedPreviousId = previousId?.trim();
  const normalizedCurrentId = currentId?.trim();
  if (!normalizedPreviousId || normalizedPreviousId === normalizedCurrentId) {
    return existing;
  }

  const merged = [...(existing ?? [])];
  if (!merged.includes(normalizedPreviousId)) {
    merged.push(normalizedPreviousId);
  }

  return merged.length > 0 ? merged : undefined;
}

function compactErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return truncateText(error.message, 500);
  }

  return truncateText(String(error), 500);
}

function applySessionProviderBinding(
  session: RemoteSession,
  resolved: ResolvedSessionProvider,
  touchLastUpdatedAt: boolean,
): RemoteSession {
  const currentProviderConfigId = session.providerConfigId?.trim();
  const bindingChanged = currentProviderConfigId !== resolved.config.id;
  const providerDisplayName = bindingChanged
    ? resolved.displayName
    : session.providerDisplayName ?? resolved.displayName;
  const provider = session.provider ?? resolved.sessionProvider;
  if (
    currentProviderConfigId === resolved.config.id
    && session.providerDisplayName === providerDisplayName
    && session.provider === provider
  ) {
    return session;
  }

  return {
    ...session,
    provider,
    providerConfigId: resolved.config.id,
    providerDisplayName,
    ...(touchLastUpdatedAt ? { lastUpdatedAt: nowIso() } : {}),
  };
}

function normalizePlanStepStatus(value: unknown): SessionPlanStepStatus {
  return value === "inProgress" || value === "completed" ? value : "pending";
}

function normalizeSessionPlanUpdatedPayload(
  sessionId: string,
  params: Record<string, unknown>,
): SessionPlanUpdatedPayload | undefined {
  const threadId = typeof params.threadId === "string" ? params.threadId : "";
  const turnId = typeof params.turnId === "string" ? params.turnId : "";
  const plan = Array.isArray(params.plan) ? params.plan : [];
  const steps = plan
    .map((item) => {
      if (!item || typeof item !== "object") {
        return undefined;
      }

      const current = item as Record<string, unknown>;
      const step = typeof current.step === "string" ? current.step.trim() : "";
      if (!step) {
        return undefined;
      }

      return {
        step,
        status: normalizePlanStepStatus(current.status),
      };
    })
    .filter((item): item is { step: string; status: SessionPlanStepStatus } =>
      Boolean(item),
    );

  if (!threadId || !turnId || steps.length === 0) {
    return undefined;
  }

  const explanation =
    typeof params.explanation === "string" ? params.explanation.trim() : "";

  return {
    sessionId,
    threadId,
    turnId,
    explanation: explanation.length > 0 ? explanation : null,
    steps: alignSessionPlanSteps(steps),
  };
}

function alignSessionPlanSteps(steps: SessionPlanStep[]): SessionPlanStep[] {
  const activeStepIndex = steps.findIndex((step) => step.status === "inProgress");
  if (activeStepIndex <= 0) {
    return steps;
  }

  // Codex 原生 plan 事件有时只移动当前 inProgress 指针，
  // 但不会同步把它前面的 pending 项改成 completed。这里在 Gateway 层补成单调进度，
  // 避免 App 浮窗出现“后一步进行中，前一步仍未完成”的错位。
  return steps.map((step, index) =>
    index < activeStepIndex && step.status === "pending"
      ? { ...step, status: "completed" }
      : step,
  );
}

function buildCompletedSessionPlanPayload(
  payload: SessionPlanUpdatedPayload | undefined,
): SessionPlanUpdatedPayload | undefined {
  if (!payload) {
    return undefined;
  }

  const hasUnfinishedStep = payload.steps.some(
    (step) => step.status !== "completed",
  );
  if (!hasUnfinishedStep) {
    return undefined;
  }

  return {
    ...payload,
    steps: payload.steps.map((step) => ({
      ...step,
      status: "completed",
    })),
  };
}

function normalizeOptionalText(value: unknown, maxLength = 600): string | undefined {
  if (typeof value === "string") {
    const text = value.trim();
    return text.length > 0 ? truncateText(text, maxLength) : undefined;
  }

  if (isRecord(value) && typeof value.message === "string") {
    return normalizeOptionalText(value.message, maxLength);
  }

  return undefined;
}

function isRemoteDeepSeekProviderConfig(
  providerConfig: StoredProviderConfig | undefined,
): boolean {
  return providerConfig?.type === "deepseek-harness"
    && Boolean(providerConfig.baseUrl?.trim());
}

function firstText(
  source: Record<string, unknown>,
  keys: string[],
  maxLength = 600,
): string | undefined {
  for (const key of keys) {
    const text = normalizeOptionalText(source[key], maxLength);
    if (text) {
      return text;
    }
  }

  return undefined;
}

function normalizeSubagentStatus(value: unknown): SessionSubagentStatus {
  const rawValue = isRecord(value) ? (value.type ?? value.status) : value;
  const normalized = String(rawValue ?? "").trim().toLowerCase();

  if (
    [
      "running",
      "inprogress",
      "in_progress",
      "active",
      "started",
      "working",
      "processing",
    ].includes(normalized)
  ) {
    return "running";
  }

  if (
    ["completed", "complete", "done", "succeeded", "success", "idle"].includes(
      normalized,
    )
  ) {
    return "completed";
  }

  if (
    [
      "failed",
      "failure",
      "error",
      "systemerror",
      "system_error",
      "cancelled",
      "canceled",
    ].includes(normalized)
  ) {
    return "failed";
  }

  if (["interrupted", "interrupt", "stopped", "aborted"].includes(normalized)) {
    return "interrupted";
  }

  if (
    [
      "waitingapproval",
      "waiting_approval",
      "approval",
      "blocked",
      "needsapproval",
      "needs_approval",
    ].includes(normalized)
  ) {
    return "waitingApproval";
  }

  return "pending";
}

const MAX_SESSION_SUBAGENTS = 20;
const MAX_SUBAGENT_NAME_LENGTH = 80;
const MAX_SUBAGENT_DETAIL_LENGTH = 400;
const SUBAGENT_ACTIVITY_PAGE_LIMIT = 12;
const SUBAGENT_REFRESH_INTERVAL_MS = 2000;

interface SubagentActivitySnapshot {
  activityType: SessionSubagentActivityType;
  activitySummary: string;
  turnId?: string;
  lastActivityAt?: string;
}

interface SubagentRefreshState {
  lastStartedAt: number;
  inFlight?: Promise<void>;
  pending: boolean;
  timer?: NodeJS.Timeout;
}

function normalizeSubagentActivityType(value: unknown): SessionSubagentActivityType | undefined {
  const normalized = typeof value === "string" ? value.trim() : "";
  return [
    "starting",
    "message",
    "command",
    "fileChange",
    "tool",
    "waiting",
    "approval",
    "completed",
    "interrupted",
    "failed",
  ].includes(normalized)
    ? normalized as SessionSubagentActivityType
    : undefined;
}

function normalizeTimestamp(value: unknown): string | undefined {
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) {
      return undefined;
    }
    const timestamp = Date.parse(text);
    return Number.isNaN(timestamp) ? undefined : new Date(timestamp).toISOString();
  }

  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }

  const milliseconds = value >= 1_000_000_000_000 ? value : value * 1000;
  const date = new Date(milliseconds);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function subagentThreadStatus(
  value: unknown,
  fallback: SessionSubagentStatus,
): SessionSubagentStatus {
  const status = normalizeSubagentStatus(value);
  if (status === "pending") {
    return fallback;
  }
  if (status === "running" && fallback === "interrupted") {
    return "interrupted";
  }
  return status;
}

function subagentActivityItem(entry: unknown): {
  item: Record<string, unknown>;
  turnId?: string;
  timestamp?: string;
} | undefined {
  if (!isRecord(entry)) {
    return undefined;
  }
  const item = isRecord(entry.item) ? entry.item : entry;
  const turnId = firstText(entry, ["turnId"], 160)
    ?? firstText(item, ["turnId"], 160);
  const timestamp = normalizeTimestamp(
    entry.updatedAt
      ?? entry.completedAt
      ?? entry.createdAt
      ?? item.updatedAt
      ?? item.completedAt
      ?? item.createdAt,
  );
  return { item, ...(turnId ? { turnId } : {}), ...(timestamp ? { timestamp } : {}) };
}

function subagentToolStatus(item: Record<string, unknown>): string | undefined {
  return firstText(item, ["status", "state", "phase"], 80)?.toLowerCase();
}

function extractSubagentActivity(
  entries: unknown,
  fallbackTimestamp: string | undefined,
): SubagentActivitySnapshot | undefined {
  if (!Array.isArray(entries)) {
    return undefined;
  }

  for (const entry of entries) {
    const normalized = subagentActivityItem(entry);
    if (!normalized) {
      continue;
    }
    const { item, turnId } = normalized;
    const timestamp = normalized.timestamp ?? fallbackTimestamp;
    const type = firstText(item, ["type"], 80);
    const status = subagentToolStatus(item);

    if (type === "agentMessage") {
      const summary = firstText(item, ["text", "message", "content"], MAX_SUBAGENT_DETAIL_LENGTH);
      if (summary) {
        return {
          activityType: "message",
          activitySummary: summary,
          ...(turnId ? { turnId } : {}),
          ...(timestamp ? { lastActivityAt: timestamp } : {}),
        };
      }
      continue;
    }

    if (type === "commandExecution") {
      const command = firstText(item, ["command"], MAX_SUBAGENT_DETAIL_LENGTH);
      const waitingApproval = Boolean(status?.includes("approval"));
      return {
        activityType: waitingApproval ? "approval" : "command",
        activitySummary: truncateText(
          waitingApproval
            ? `等待命令授权${command ? `：${command}` : ""}`
            : command
              ? `执行命令：${command}`
              : "正在执行命令",
          MAX_SUBAGENT_DETAIL_LENGTH,
        ),
        ...(turnId ? { turnId } : {}),
        ...(timestamp ? { lastActivityAt: timestamp } : {}),
      };
    }

    if (type === "fileChange") {
      const changes = Array.isArray(item.changes) ? item.changes.filter(isRecord) : [];
      const paths = changes
        .map((change) => firstText(change, ["path"], 160))
        .filter((path): path is string => Boolean(path))
        .slice(0, 3);
      const suffix = changes.length > paths.length ? ` 等 ${changes.length} 个文件` : "";
      return {
        activityType: "fileChange",
        activitySummary: truncateText(
          paths.length > 0
            ? `修改文件：${paths.join("、")}${suffix}`
            : changes.length > 0
              ? `修改 ${changes.length} 个文件`
              : "正在修改文件",
          MAX_SUBAGENT_DETAIL_LENGTH,
        ),
        ...(turnId ? { turnId } : {}),
        ...(timestamp ? { lastActivityAt: timestamp } : {}),
      };
    }

    if (type === "mcpToolCall" || type === "dynamicToolCall") {
      const toolName = firstText(
        item,
        ["tool", "toolName", "name", "server", "method"],
        MAX_SUBAGENT_DETAIL_LENGTH,
      );
      const waitingApproval = Boolean(status?.includes("approval"));
      return {
        activityType: waitingApproval ? "approval" : "tool",
        activitySummary: truncateText(
          waitingApproval
            ? `等待工具授权${toolName ? `：${toolName}` : ""}`
            : toolName
              ? `调用工具：${toolName}`
              : "正在调用工具",
          MAX_SUBAGENT_DETAIL_LENGTH,
        ),
        ...(turnId ? { turnId } : {}),
        ...(timestamp ? { lastActivityAt: timestamp } : {}),
      };
    }
  }

  return undefined;
}

function collabAgentState(
  states: unknown,
  agentId: string,
): unknown {
  if (!isRecord(states)) {
    return undefined;
  }
  return states[agentId];
}

function collabAgentIds(item: Record<string, unknown>): string[] {
  const receiverThreadIds = Array.isArray(item.receiverThreadIds)
    ? item.receiverThreadIds
        .map((value) => normalizeOptionalText(value, 160))
        .filter((value): value is string => Boolean(value))
    : [];
  if (receiverThreadIds.length > 0) {
    return [...new Set(receiverThreadIds)];
  }

  if (isRecord(item.agentsStates)) {
    const stateIds = Object.keys(item.agentsStates)
      .map((value) => normalizeOptionalText(value, 160))
      .filter((value): value is string => Boolean(value));
    if (stateIds.length > 0) {
      return [...new Set(stateIds)];
    }
  }

  // collabAgentToolCall.id 是工具调用 ID，不能当成子线程 ID。
  const fallbackId = firstText(item, ["agentId"], 160);
  return fallbackId ? [fallbackId] : [];
}

function collabAgentName(prompt: string | undefined, id: string): string {
  const firstLine = prompt
    ?.split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return firstLine
    ? truncateText(firstLine, MAX_SUBAGENT_NAME_LENGTH)
    : `Agent ${id.slice(0, 6)}`;
}

function subAgentActivityTask(agentPath: string | undefined): string | undefined {
  return agentPath
    ?.split(/[\\/]/)
    .map((segment) => segment.trim())
    .filter(Boolean)
    .at(-1)
    ?.slice(0, MAX_SUBAGENT_NAME_LENGTH);
}

function normalizeSubAgentActivityPayload(
  sessionId: string,
  params: Record<string, unknown>,
  fallbackThreadId: string,
  previous: SessionSubagentsUpdatedPayload | undefined,
): SessionSubagentsUpdatedPayload | undefined {
  const item = isRecord(params.item) ? params.item : undefined;
  if (item?.type !== "subAgentActivity") {
    return undefined;
  }

  const agentId = firstText(item, ["agentThreadId"], 160);
  const agentPath = firstText(item, ["agentPath"], 400);
  const kind = firstText(item, ["kind"], 40)?.toLowerCase();
  if (!agentId || !kind || !["started", "interacted", "interrupted"].includes(kind)) {
    return undefined;
  }

  const existing = previous?.agents.find((agent) => agent.id === agentId);
  const task = subAgentActivityTask(agentPath);
  const updatedAt = nowIso();
  const turnId = extractTurnId(params);
  const interrupted = kind === "interrupted";
  return {
    sessionId,
    threadId: firstText(params, ["threadId"], 160) ?? fallbackThreadId,
    ...(turnId ? { turnId } : {}),
    parentWaiting: false,
    agents: [{
      id: agentId,
      name: existing?.name ?? task ?? `Agent ${agentId.slice(0, 6)}`,
      // interrupted 的 Agent 仍可通过 followup_task 继续，不能提前锁死为失败终态。
      status: interrupted ? "interrupted" : "running",
      ...(!interrupted && existing
        && (isTerminalSubagentStatus(existing.status) || existing.status === "interrupted")
        ? { awaitingTurnStart: true } : {}),
      ...(existing?.task || task ? { task: existing?.task ?? task } : {}),
      threadId: agentId,
      // 只有启动项证明父派发位置；后续互动可能发生在另一轮。
      ...(kind === "started" && turnId ? {
        parentTurnId: turnId, originToolCallId: firstText(item, ["id"], 200),
      } : {}),
      activityType: interrupted ? "interrupted" : "starting",
      activitySummary: interrupted ? "子 Agent 已中断" : "子 Agent 正在处理任务",
      lastActivityAt: updatedAt,
      updatedAt,
    }],
  };
}

function normalizeCollabAgentToolCallPayload(
  sessionId: string,
  params: Record<string, unknown>,
  fallbackThreadId: string,
  previous: SessionSubagentsUpdatedPayload | undefined,
): SessionSubagentsUpdatedPayload | undefined {
  const item = isRecord(params.item) ? params.item : undefined;
  if (item?.type !== "collabAgentToolCall") {
    return undefined;
  }

  const tool = firstText(item, ["tool"], 80)?.toLowerCase();
  const ids = collabAgentIds(item);
  if (!tool || ids.length === 0) {
    return undefined;
  }

  const previousById = new Map(
    (previous?.agents ?? []).map((agent) => [agent.id, agent]),
  );
  const updatedAt = nowIso();
  const prompt = firstText(item, ["prompt"], MAX_SUBAGENT_DETAIL_LENGTH);
  const agents: SessionSubagent[] = [];

  for (const id of ids) {
    const existing = previousById.get(id);
    const rawState = collabAgentState(item.agentsStates, id);
    if (tool === "spawnagent") {
      const stateStatus = rawState === undefined
        ? "running"
        : normalizeSubagentStatus(rawState);
      agents.push({
        id,
        name: existing?.name ?? collabAgentName(prompt, id),
        status: isTerminalSubagentStatus(stateStatus) ? stateStatus : "running",
        ...(prompt ? { summary: prompt } : {}),
        threadId: id,
        parentTurnId: extractTurnId(params),
        originToolCallId: firstText(item, ["id"], 200),
        activityType: "starting",
        activitySummary: "子 Agent 正在启动",
        lastActivityAt: updatedAt,
        updatedAt,
      });
      continue;
    }

    // wait/close 只更新已经由 spawn 识别的 Agent，避免制造无法关联的占位项。
    if (!existing) {
      continue;
    }

    if (tool === "closeagent") {
      const stateStatus = normalizeSubagentStatus(rawState ?? item.status);
      agents.push({
        ...existing,
        status: stateStatus === "failed" ? "failed" : "completed",
        activityType: stateStatus === "failed" ? "failed" : "completed",
        activitySummary: stateStatus === "failed" ? "子 Agent 执行失败" : "子 Agent 已完成",
        lastActivityAt: updatedAt,
        updatedAt,
      });
      continue;
    }

    if (tool === "wait" && rawState !== undefined) {
      agents.push({
        ...existing,
        status: normalizeSubagentStatus(rawState),
        activityType: "waiting",
        activitySummary: "正在等待子 Agent",
        updatedAt,
      });
    }
  }

  if (agents.length === 0) {
    return undefined;
  }

  const threadId =
    firstText(item, ["senderThreadId"], 160) ??
    firstText(params, ["parentThreadId", "rootThreadId", "mainThreadId"], 160) ??
    fallbackThreadId;
  const turnId = extractTurnId(params);
  return {
    sessionId,
    threadId,
    ...(turnId ? { turnId } : {}),
    parentWaiting: tool === "wait",
    agents,
  };
}

function getSubagentRecordCandidates(
  method: string,
  params: Record<string, unknown>,
): Record<string, unknown>[] {
  const candidates: Record<string, unknown>[] = [];
  const arrayKeys = ["agents", "subagents", "agentThreads", "subagentThreads"];
  for (const key of arrayKeys) {
    const value = params[key];
    if (Array.isArray(value)) {
      candidates.push(...value.filter(isRecord));
    }
  }

  const objectKeys = ["agent", "subagent", "agentThread", "subagentThread"];
  for (const key of objectKeys) {
    const value = params[key];
    if (isRecord(value)) {
      candidates.push(value);
    }
  }

  const normalizedMethod = method.toLowerCase();
  const isDirectAgentMethod =
    normalizedMethod.startsWith("agent/") ||
    normalizedMethod.startsWith("agents/") ||
    normalizedMethod.includes("subagent");
  const isAgentMessageEvent = normalizedMethod.includes("agentmessage");
  if (candidates.length === 0 && isDirectAgentMethod && !isAgentMessageEvent) {
    candidates.push(params);
  }

  return candidates;
}

function normalizeSubagentRecord(
  record: Record<string, unknown>,
  fallbackUpdatedAt: string,
): SessionSubagent | undefined {
  const threadId = firstText(record, [
    "agentThreadId",
    "subagentThreadId",
    "childThreadId",
    "threadId",
  ]);
  const rawId = firstText(record, [
    "id",
    "agentId",
    "subagentId",
    "jobId",
    "taskId",
    "name",
    "nickname",
    "role",
  ]);
  const id = rawId ?? threadId;
  if (!id) {
    return undefined;
  }

  const role = firstText(record, ["role", "agentRole", "type"], 80);
  const name =
    firstText(record, ["name", "nickname", "displayName", "title", "label"], 80) ??
    role ??
    `子智能体 ${id.slice(0, 6)}`;
  const updatedAt =
    firstText(record, ["updatedAt", "timestamp", "completedAt"], 80) ??
    fallbackUpdatedAt;
  const activityType = normalizeSubagentActivityType(record.activityType);
  const activitySummary = firstText(
    record,
    ["activitySummary"],
    MAX_SUBAGENT_DETAIL_LENGTH,
  );
  const lastActivityAt = normalizeTimestamp(record.lastActivityAt);

  return {
    id,
    name,
    status: normalizeSubagentStatus(
      record.status ?? record.state ?? record.phase,
    ),
    ...(role ? { role } : {}),
    ...(firstText(record, ["task", "taskName", "currentTask"], 80) ? {
      task: firstText(record, ["task", "taskName", "currentTask"], 80),
    } : {}),
    ...(firstText(record, ["summary", "message", "currentTask", "description", "prompt"]) ? {
      summary: firstText(record, [
        "summary",
        "message",
        "currentTask",
        "description",
        "prompt",
      ]),
    } : {}),
    ...(firstText(record, ["result", "final", "conclusion", "output"]) ? {
      result: firstText(record, ["result", "final", "conclusion", "output"]),
    } : {}),
    ...(normalizeOptionalText(record.error) ? {
      error: normalizeOptionalText(record.error),
    } : {}),
    ...(threadId ? { threadId } : {}),
    ...(firstText(record, ["turnId"], 160) ? {
      turnId: firstText(record, ["turnId"], 160),
    } : {}),
    ...(firstText(record, ["parentTurnId"], 160) ? {
      parentTurnId: firstText(record, ["parentTurnId"], 160),
    } : {}),
    ...(firstText(record, ["originToolCallId"], 200) ? {
      originToolCallId: firstText(record, ["originToolCallId"], 200),
    } : {}),
    ...(activityType ? { activityType } : {}),
    ...(activitySummary ? { activitySummary } : {}),
    ...(lastActivityAt ? { lastActivityAt } : {}),
    updatedAt,
  };
}

function normalizeSessionSubagentsUpdatedPayload(
  sessionId: string,
  method: string,
  params: Record<string, unknown>,
  fallbackThreadId: string,
  previous?: SessionSubagentsUpdatedPayload,
): SessionSubagentsUpdatedPayload | undefined {
  const activityPayload = normalizeSubAgentActivityPayload(
    sessionId,
    params,
    fallbackThreadId,
    previous,
  );
  if (activityPayload) {
    return activityPayload;
  }

  const collabPayload = normalizeCollabAgentToolCallPayload(
    sessionId,
    params,
    fallbackThreadId,
    previous,
  );
  if (collabPayload) {
    return collabPayload;
  }

  const updatedAt = nowIso();
  const agents = getSubagentRecordCandidates(method, params)
    .map((record) => normalizeSubagentRecord(record, updatedAt))
    .filter((agent): agent is SessionSubagent => Boolean(agent));

  if (agents.length === 0) {
    return undefined;
  }

  const threadId =
    firstText(params, ["parentThreadId", "rootThreadId", "mainThreadId"]) ??
    fallbackThreadId;
  const turnId = extractTurnId(params);

  return {
    sessionId,
    threadId,
    ...(turnId ? { turnId } : {}),
    agents,
  };
}

function extractReplayHistoryText(replay: ImportedSessionReplay): string {
  const hasUserInputEvent = replay.events.some(
    (event) => event.type === "session-user-input",
  );
  const lines = hasUserInputEvent
    ? []
    : [`初始需求：${truncateText(replay.prompt, 1200)}`];

  for (const event of replay.events) {
    if (event.type === "session-user-input") {
      const prompt = (event.payload as { prompt?: unknown }).prompt;
      if (typeof prompt === "string" && prompt.trim().length > 0) {
        lines.push(`用户：${truncateText(prompt.trim(), 1200)}`);
      }
      continue;
    }

    if (event.type !== "session-output") {
      continue;
    }

    const payload = event.payload as {
      jsonPayload?: { item?: Record<string, unknown> };
    };
    const item = payload.jsonPayload?.item;
    if (!item) {
      continue;
    }

    if (item.type === "agentMessage" && typeof item.text === "string") {
      lines.push(`助手：${truncateText(item.text, 1600)}`);
      continue;
    }

    if (item.type === "commandExecution") {
      const command = typeof item.command === "string" ? item.command : "";
      const output =
        typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : "";
      lines.push(
        [
          command ? `命令：${truncateText(command, 800)}` : "",
          output ? `输出：${truncateText(output, 1200)}` : "",
        ]
          .filter((line) => line.length > 0)
          .join("\n"),
      );
    }
  }

  return truncateText(lines.filter((line) => line.length > 0).join("\n\n"), 12000);
}

function buildBridgePrompt(replay: ImportedSessionReplay, userPrompt: string): string {
  return [
    "以下是从本机 Codex CLI / IDE 历史导入的最近上下文。请在这个上下文基础上继续当前任务。",
    "",
    extractReplayHistoryText(replay),
    "",
    "用户新的继续指令：",
    userPrompt,
  ].join("\n");
}

function buildForkPrompt(session: RemoteSession, prompt?: string): string {
  const normalizedPrompt = prompt?.trim();
  if (normalizedPrompt) {
    return normalizedPrompt;
  }

  const latestPrompt =
    session.latestPrompt?.trim() ||
    session.prompt.trim() ||
    session.title.trim();
  return [
    "基于上一个不可恢复会话继续处理。",
    `原会话标题：${session.title}`,
    latestPrompt ? `最近需求：${latestPrompt}` : undefined,
    "请先快速恢复任务背景，再继续推进。",
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");
}

function rebindReplayEvent(
  event: ServerMessage,
  sessionId: string,
): ServerMessage {
  const payload =
    event.payload && typeof event.payload === "object"
      ? {
          ...(event.payload as unknown as Record<string, unknown>),
          sessionId,
        }
      : event.payload;

  return {
    ...event,
    sessionId,
    payload,
  } as ServerMessage;
}

function serverMessageDedupeKey(message: ServerMessage): string {
  return [
    message.type,
    message.sessionId ?? "",
    message.timestamp,
    JSON.stringify(message.payload ?? {}),
  ].join("\u0000");
}

function messageTimestampMs(message: ServerMessage): number {
  const timestamp = Date.parse(message.timestamp);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function extractCompletedAgentMessageText(message: ServerMessage): string | undefined {
  if (message.type !== "session-output" || !isRecord(message.payload)) {
    return undefined;
  }

  if (message.payload.eventType !== "item/completed") {
    return undefined;
  }

  const jsonPayload = message.payload.jsonPayload;
  if (!isRecord(jsonPayload) || !isRecord(jsonPayload.item)) {
    return undefined;
  }

  const item = jsonPayload.item;
  if (item.type !== "agentMessage" || typeof item.text !== "string") {
    return undefined;
  }

  const normalizedText = item.text.trim().replace(/\s+/gu, " ");
  return normalizedText.length > 0 ? normalizedText : undefined;
}

function agentMessageSemanticDedupeKey(message: ServerMessage): string | undefined {
  const text = extractCompletedAgentMessageText(message);
  if (!text) {
    return undefined;
  }

  const hash = createHash("sha256").update(text).digest("hex");
  return `agentMessage:${hash}`;
}

function mapTurnStatusToSessionStatus(
  turnStatus: unknown,
): RemoteSession["status"] {
  if (turnStatus === "failed") {
    return "failed";
  }

  if (turnStatus === "interrupted") {
    return "cancelled";
  }

  return "completed";
}

function extractTurnId(params: Record<string, unknown>): string | undefined {
  if (typeof params.turnId === "string" && params.turnId.trim().length > 0) {
    return params.turnId;
  }

  const turn = params.turn;
  if (!isRecord(turn)) {
    return undefined;
  }
  return typeof turn.id === "string" && turn.id.trim().length > 0
    ? turn.id
    : undefined;
}

function stringifyPayload(payload: unknown): string {
  return JSON.stringify(payload ?? {}, null, 0);
}

function approvalPermissionMetadataFromRawEvent(
  rawEvent: Record<string, unknown>,
): ApprovalPermissionMetadata | undefined {
  const allowedDecisions = Array.isArray(rawEvent.allowedDecisions)
    ? rawEvent.allowedDecisions.filter(
        (value): value is ApprovalResolveMode =>
          value === "approved" || value === "always" || value === "rejected",
      )
    : undefined;
  const permissionMode = typeof rawEvent.permissionMode === "string"
    ? rawEvent.permissionMode
    : undefined;
  if (allowedDecisions === undefined && permissionMode === undefined) {
    return undefined;
  }
  const metadata: ApprovalPermissionMetadata = {};
  if (allowedDecisions !== undefined) metadata.allowedDecisions = allowedDecisions;
  if (permissionMode !== undefined) metadata.permissionMode = permissionMode;
  return metadata;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function truncateText(input: string, maxLength = 4000): string {
  if (input.length <= maxLength) {
    return input;
  }

  return `${input.slice(0, maxLength)}…`;
}

function compactItemPayload(
  item: Record<string, unknown>,
): Record<string, unknown> {
  const type = String(item.type ?? "");
  const compact: Record<string, unknown> = {
    type,
    id: item.id,
    ...(type === "agentMessage" ? asyncQuestionFields(item) : {}),
  };

  if (typeof item.text === "string") {
    // 助手终态正文是历史恢复的唯一完整来源，不能沿用调试字段的长度限制。
    compact.text = type === "agentMessage" ? item.text : truncateText(item.text);
  }

  if (typeof item.phase === "string") {
    compact.phase = item.phase;
  }

  if (type === "contextCompaction") {
    // 可选字段兼容后续原生协议；当前无来源字段时保留“未知”，不推断自动压缩。
    if (["running", "completed", "failed", "cancelled"].includes(String(item.status))) compact.status = item.status;
    if (item.trigger === "auto" || item.trigger === "manual") compact.trigger = item.trigger;
    if (typeof item.error === "string") compact.error = truncateText(item.error, 2000);
  }

  if (typeof item.command === "string") {
    compact.command = truncateText(item.command, 1000);
  }

  if (typeof item.exitCode !== "undefined") {
    compact.exitCode = item.exitCode;
  }

  if (typeof item.aggregatedOutput === "string") {
    compact.aggregatedOutput = truncateText(item.aggregatedOutput);
  }

  if (Array.isArray(item.changes)) {
    compact.changes = item.changes;
  }

  if (typeof item.diff === "string") {
    compact.diff = truncateText(item.diff);
  }

  if (type === "subAgentActivity") {
    compact.kind = item.kind;
    compact.agentThreadId = item.agentThreadId;
    compact.agentPath = typeof item.agentPath === "string"
      ? truncateText(item.agentPath, 400)
      : item.agentPath;
  }

  return compact;
}

function compactUnknownValue(value: unknown): unknown {
  if (typeof value === "string") {
    return truncateText(value, 2000);
  }

  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => compactUnknownValue(item));
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).slice(
      0,
      40,
    );
    return Object.fromEntries(
      entries.map(([key, current]) => [key, compactUnknownValue(current)]),
    );
  }

  return value;
}

function compactSessionOutput(
  eventType: string | undefined,
  params: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!eventType) {
    return undefined;
  }

  if (eventType === "thread/tokenUsage/updated") {
    // 先保留底层 app-server 原始 token usage 事件，便于确认
    // 是否已经包含 context window / token 明细等字段。
    // 这里不做字段裁剪，避免研究阶段把关键线索提前丢掉。
    return params;
  }

  if (eventType === "item/agentMessage/delta") {
    return {
      threadId: params.threadId,
      turnId: params.turnId,
      itemId: params.itemId,
      delta: typeof params.delta === "string" ? truncateText(params.delta) : "",
    };
  }

  if (eventType === "item/completed") {
    const item = (params.item as Record<string, unknown> | undefined) ?? {};
    return {
      threadId: params.threadId,
      turnId: params.turnId,
      item: compactItemPayload(item),
      completedAtMs: params.completedAtMs,
    };
  }

  if (eventType === "item/started") {
    const item = (params.item as Record<string, unknown> | undefined) ?? {};
    if (item.type === "imageGeneration") {
      return {
        threadId: params.threadId,
        turnId: params.turnId,
        item: {
          type: item.type,
          id: item.id,
          status: item.status,
          revisedPrompt:
            typeof item.revisedPrompt === "string"
              ? truncateText(item.revisedPrompt, 2000)
              : undefined,
        },
        startedAtMs: params.startedAtMs,
      };
    }
  }

  if (eventType === "turn/diff/updated") {
    return {
      threadId: params.threadId,
      turnId: params.turnId,
      itemId: params.itemId,
      diff: typeof params.diff === "string" ? truncateText(params.diff) : "",
    };
  }

  if (eventType === "thread/status/changed") {
    return {
      threadId: params.threadId,
      status: params.status,
    };
  }

  if (eventType.startsWith("warning") || eventType.startsWith("error")) {
    return params;
  }

  // 默认保留一份紧凑版原始事件，供前端“详细事件”面板按需查看。
  // 这样主聊天流不必默认展示所有底层通知，但用户需要排查时仍然拿得到。
  return compactUnknownValue(params) as Record<string, unknown>;
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.map((item) => String(item));
}

function isApprovalRequestMethod(method: string): boolean {
  // 兼容不同版本的 Codex app-server 协议。
  // 旧版本会发 item/*/requestApproval，新版本里也可能直接发 execCommandApproval / applyPatchApproval。
  return (
    method === "item/commandExecution/requestApproval" ||
    method === "item/fileChange/requestApproval" ||
    method === "item/permissions/requestApproval" ||
    method === "execCommandApproval" ||
    method === "applyPatchApproval" ||
    method.endsWith("/requestApproval") ||
    method.endsWith("Approval")
  );
}

function codexApprovalRequestFamily(method: string): string {
  if (
    method === "execCommandApproval" ||
    method === "item/commandExecution/requestApproval"
  ) {
    return "command";
  }
  if (
    method === "applyPatchApproval" ||
    method === "item/fileChange/requestApproval"
  ) {
    return "file-change";
  }
  if (method === "item/permissions/requestApproval") {
    return "permissions";
  }
  return method;
}

function canReuseCodexApproval(input: {
  priorRequestMethod: string | undefined;
  nextRequestMethod: string;
}): boolean {
  return Boolean(
    input.priorRequestMethod &&
    codexApprovalRequestFamily(input.priorRequestMethod) ===
      codexApprovalRequestFamily(input.nextRequestMethod),
  );
}

function isTerminalTimelineItem(item: TimelineItem): boolean {
  if (item.kind === "assistant-message" || item.kind === "reasoning") {
    return item.status !== "streaming";
  }
  if (item.kind === "tool-call") {
    return item.status !== "running";
  }
  return true;
}

export class CodexSessionManager {
  private readonly branchCoordinator = new SessionBranchCoordinator();
  private readonly turnSpeedTracker = new TurnSpeedTracker();
  private readonly handoffs: SessionHandoffService;
  private readonly eventEmitter = new EventEmitter();
  private readonly agentTimelineService: AgentTimelineSessionService;
  private readonly agentTimelineStore?: AgentTimelineStore;
  private readonly agentContentStore?: AgentContentStore;
  private readonly hydratedAgentTimelineSessionIds = new Set<string>();
  private readonly agentTimelinePersistenceWarningSessionIds = new Set<string>();
  private readonly threadToSessionId = new Map<string, string>();
  private readonly latestPlanBySessionId = new Map<
    string,
    SessionPlanUpdatedPayload
  >();
  private readonly latestSubagentsBySessionId = new Map<
    string,
    SessionSubagentsUpdatedPayload
  >();
  private readonly subagentRefreshStates = new Map<string, SubagentRefreshState>();
  private readonly generatedImageSnapshots = new Map<
    string,
    GeneratedImageSnapshot
  >();
  private readonly capturedGeneratedImages = new Map<
    string,
    Map<string, CapturedGeneratedImage>
  >();
  private readonly generatedImageArchiveCursors = new Map<
    string,
    CodexArchiveCursor
  >();
  private readonly externalSessionSyncStates = new Map<
    string,
    ExternalSessionSyncState
  >();
  private readonly memoryModeMutationQueues = new Map<string, Promise<void>>();
  private readonly piConfigPending = new Map<string, number>();
  // 每个会话只保留当前/最近轮次，避免长期会话积累全量已结束 ID。
  private readonly piTurnStates = new Map<string, { id: string; completed: boolean }>();
  private readonly piTurnStartPending = new Set<string>();
  private piConfigPendingTotal = 0;
  private readonly runtimeConfigMutationQueues = new Map<
    string,
    Promise<void>
  >();
  private readonly appliedMemoryModesByThreadId = new Map<
    string,
    SessionMemoryMode
  >();
  private readonly turnFileUndo?: CodexSessionManagerOptions["turnFileUndo"];
  private readonly sessionInputs: SessionInputService;
  private readonly deliveringStructuredAnswers = new Set<string>();
  private readonly startupOperations = new Map<string, SessionStartupOperation>();
  private readonly sessionReconciliation: SessionReconciliationService;
  private readonly claudeImportService: ClaudeSessionImportService;
  private readonly assistantSessionRuntime: AssistantSessionRuntime;
  private readonly assistantApi: AssistantApiSessionService;
  private readonly gatewayMemory?: GatewayMemoryRuntime;
  private readonly assistantSessionPolicyService: AssistantSessionPolicyService;
  private readonly assistantSessionCapability: AssistantSessionCapability;
  private readonly scheduleToolPolicy?: ScheduleToolPolicy;
  private readonly sessionProviderResolver?: SessionProviderResolver;
  private readonly antigravitySessions?: AntigravitySessionLifecycle;
  private readonly devecoCodeSessions?: DevecoCodeSessionLifecycle;
  private readonly providerPolicyServices = new Map<string, AssistantSessionPolicyService>();
  private readonly providerPolicyFactory?: (providerId: string) => AssistantSessionPolicyService;

  constructor(
    private readonly config: GatewayConfig,
    private readonly sessionStore: SessionStore,
    private readonly approvalStore: ApprovalStore,
    private readonly inputRequestStore: InputRequestStore,
    private readonly historyStore: SessionHistoryStore,
    private readonly appServerClient: CodexAppServerClient,
    private readonly claudeCodeClient?: ClaudeCodeRuntimeClient,
    private readonly piAgentClient?: PiAgentRuntimeClient,
    private readonly deepseekHarnessClient?: DeepSeekHarnessRuntimeClient,
    private readonly importService = new CodexSessionImportService(),
    claudeImportService?: ClaudeSessionImportService,
    private readonly turnLock = new SessionTurnLock(),
    private readonly generatedImageCollector: GeneratedImageCollector = new FileSystemGeneratedImageCollector(),
    private readonly externalSyncCursorStore?: CodexImportSyncCursorStoreLike,
    private readonly skillResolver?: CodexSkillResolver,
    private readonly memorySettingsReader?: CodexMemorySettingsReader,
    private readonly subagentHistoryStore = new SessionSubagentHistoryStore(),
    private readonly runtimeModelCapabilities?: SessionRuntimeModelCapabilities,
    options: CodexSessionManagerOptions = {},
  ) {
    this.handoffs = new SessionHandoffService(path.join(config.dataDir, "session-handoffs"),
      options.handoffSummarizer ?? createHandoffSummarizer(appServerClient));
    this.sessionInputs = new SessionInputService(this.inputRequestStore, {
      getSession: (id) => {
        const session = this.getSessionById(id);
        return session ? { id, threadId: getProviderSessionId(session), activeTurnId: session.activeTurnId, status: session.status } : undefined;
      },
      respond: (id, result) => this.appServerClient.respond(id, result),
      respondClaude: (request, answers, skipped, cancel) => this.claudeCodeClient?.resolveInput(
        request.sessionId, request.ownerTurnId ?? request.turnId, String(request.backendRequestId), answers, skipped, cancel) ?? false,
      respondAcpElicitation: (request, answers, skipped, cancel) => options.antigravityClient?.resolveElicitation(
        request.sessionId, request.ownerTurnId ?? request.turnId, String(request.backendRequestId), answers, skipped, cancel) ?? false,
      sendAnswer: async (sessionId, prompt, followUp, clientUserMessageId) => {
        const key = `${sessionId}:${clientUserMessageId}`;
        this.deliveringStructuredAnswers.add(key);
        try {
          return await (followUp ? this.continueSession({ sessionId, prompt, clientUserMessageId })
            : this.steerSession({ sessionId, prompt, clientUserMessageId }));
        } finally { this.deliveringStructuredAnswers.delete(key); }
      },
      onChanged: (request) => {
        if (request.status === "pending") this.emitInputRequested(request.sessionId, request);
        else this.emitInputResolved(request.sessionId, request);
      },
      onRpcCompleted: (request) => {
        const session = this.getSessionById(request.sessionId);
        if (!request.isBlocking || session?.status !== "waiting-approval" || session.activeTurnId !== (request.ownerTurnId ?? request.turnId)) return;
        const pending = this.inputRequestStore.listBySession(session.id).some((r) => r.isBlocking && ["pending", "sending", "uncertain"].includes(r.status));
        if (pending || this.listApprovals(session.id).some((a) => a.status === "pending")) return;
        const resumed = this.sessionStore.updateSession(session.id, (current) => ({ ...current, status: "running", lastUpdatedAt: nowIso() }));
        if (resumed) this.emitSessionStatus(resumed);
      },
    });
    this.turnFileUndo = options.turnFileUndo;
    this.agentTimelineStore = options.timelineStore;
    this.agentContentStore = options.contentStore;
    this.agentTimelineService = new AgentTimelineSessionService(
      (updates) => {
        this.emitSessionTimeline(updates);
      },
      {},
      (event, item) => this.agentContentStore?.capture(event, item) ?? item,
      this.agentTimelineStore ? {
        loadItem: (sessionId, itemId) => this.agentTimelineStore!.find(sessionId, itemId),
        loadSnapshot: (sessionId) => this.agentTimelineStore!.load(sessionId),
      } : undefined,
    );
    this.agentTimelineStore?.onError((sessionId, error) => {
      this.reportAgentTimelinePersistenceError(sessionId, error);
    });
    this.agentContentStore?.onError((sessionId, error) => {
      this.reportAgentTimelinePersistenceError(sessionId, error);
    });
    this.scheduleToolPolicy = options.scheduleToolPolicy;
    this.sessionProviderResolver = options.providerResolver;
    this.providerPolicyFactory = options.providerPolicyService;
    this.claudeImportService =
      claudeImportService ??
      new ClaudeSessionImportService(this.config.claudeHomePath);
    this.assistantSessionRuntime = options.runtime
      ?? new AssistantSessionRuntime(this.config.assistantSessionDataDir);
    this.gatewayMemory = options.gatewayMemory;
    this.assistantApi = new AssistantApiSessionService({
      sessions: this.sessionStore, history: this.historyStore, files: this.assistantSessionRuntime,
      tools: options.assistantApiTools ?? new AssistantApiTools({
        memoryRoot: path.join(this.config.assistantSessionDataDir, "memories"),
      }),
      emit: (message) => this.emit(message), fetch: options.assistantApiFetch,
      gatewayMemory: this.gatewayMemory,
    });
    this.assistantSessionPolicyService = options.policyService
      ?? new AssistantSessionPolicyService(this.appServerClient, {
        memoryRootPath: path.join(
          path.dirname(this.config.codexConfigPath),
          "memories",
        ),
        allowedMcpServerNames: this.scheduleToolPolicy
          ? [RCODING_SCHEDULE_MCP_SERVER_NAME]
          : [],
      });
    this.assistantSessionCapability = options.capability
      ?? { supported: false, reason: "codex_version_unknown" };

    this.sessionReconciliation = new SessionReconciliationService({
      listSessions: () => this.listSessions(),
      getSession: (id) => this.getSessionById(id),
      reconcile: (target, signal) => reconcileCodexSession({
        client: this.appServerClient,
        history: this.historyStore,
        getSession: (id) => this.getSessionById(id),
        tryAcquire: (id) => this.turnLock.tryAcquire(id),
        restoreActive: (snapshot) => this.restoreReconciledActiveTurn(snapshot),
        recordReplayed: (event) => this.sessionReconciliation.recordReplayed(event),
        applyEvent: (event, skipOutput) => {
          if (event.type !== "session-output" || !event.payload.eventType) return;
          this.handleNotification({ method: event.payload.eventType,
            params: event.payload.jsonPayload as Record<string, unknown> }, { timestamp: event.timestamp, skipOutput });
        },
      }, target, signal),
    });
    this.appServerClient.onConnectionReady?.((providerId) => {
      for (const session of this.sessionStore.listSessions()) {
        if ((session.provider ?? "codex") === "codex" && (!providerId || session.providerConfigId === providerId)) {
          this.sessionInputs.connectionReset(session.id);
        }
      }
      this.sessionReconciliation.connectionReady(providerId);
    });

    this.appServerClient.onNotification((message) => {
      this.handleNotification(message);
    });

    this.appServerClient.onServerRequest((message) => {
      void this.handleServerRequest(message);
    });

    this.claudeCodeClient?.onEvent((event) => {
      this.handleClaudeRuntimeEvent(event);
    });

    this.piAgentClient?.onEvent((event) => {
      this.handlePiAgentRuntimeEvent(event);
    });

    this.deepseekHarnessClient?.onEvent((event) => {
      this.handleDeepSeekHarnessRuntimeEvent(event);
    });
    if (options.antigravityClient) {
      this.antigravitySessions = new AntigravitySessionLifecycle(options.antigravityClient, sessionStore, approvalStore, {
        plan: (plan) => this.emitSessionPlanUpdated(plan),
        started: (session) => this.emitSessionStarted(session),
        status: (session) => this.emitSessionStatus(session),
        finished: (session) => this.emitSessionFinished(session, null),
        input: (input) => this.emitSessionUserInput(input.sessionId, input.prompt, input.attachments, input.workspaceFileRefs, input.clientUserMessageId),
        output: (output) => this.emitSessionOutput(output),
        approval: (sessionId, approval) => this.emitApprovalRequested(sessionId, approval),
        resolved: (sessionId, approval, decision) => this.emitApprovalResolved(sessionId, approval, decision),
        inputRequested: (input) => {
          const request = this.sessionInputs.receiveRpc(input.sessionId, input.backendRequestId, {
            threadId: input.threadId,
            turnId: input.turnId,
            itemId: input.itemId,
            summary: input.summary,
            questions: input.questions,
          }, "acp-elicitation");
          return request?.status === "pending";
        },
        inputExpired: (sessionId, backendRequestId) => {
          this.sessionInputs.resolveNative(sessionId, backendRequestId);
        },
        closeInputs: (sessionId, resetConnection) => {
          if (resetConnection) this.sessionInputs.connectionReset(sessionId);
          else this.sessionInputs.closeInactive(sessionId);
        },
        hasPendingInput: (sessionId) => this.inputRequestStore.listBySession(sessionId).some(
          (r) => r.isBlocking && ["pending", "sending", "uncertain"].includes(r.status),
        ),
      }, config.allowedFilesystemRoots, options.flushAntigravityBinding, options.contentStore);
    }
    if (options.devecoCodeClient) {
      this.devecoCodeSessions = new DevecoCodeSessionLifecycle(options.devecoCodeClient, sessionStore, approvalStore, {
        plan: (plan) => this.emitSessionPlanUpdated(plan),
        started: (session) => this.emitSessionStarted(session),
        status: (session) => this.emitSessionStatus(session),
        finished: (session) => this.emitSessionFinished(session, null),
        input: (input) => this.emitSessionUserInput(input.sessionId, input.prompt, input.attachments, input.workspaceFileRefs, input.clientUserMessageId),
        output: (output) => this.emitSessionOutput(output),
        approval: (sessionId, approval) => this.emitApprovalRequested(sessionId, approval),
        resolved: (sessionId, approval, decision) => this.emitApprovalResolved(sessionId, approval, decision),
      }, config.allowedFilesystemRoots, options.flushDevecoCodeBinding, options.contentStore);
    }
  }

  onSessionEvent(listener: SessionEventListener): () => void {
    this.eventEmitter.on("session-event", listener);
    return () => {
      this.eventEmitter.off("session-event", listener);
    };
  }

  publishSessionEvent(message: ServerMessage): void {
    this.emit(message);
  }

  async waitForSessionTerminal(
    sessionId: string,
    timeoutMs: number,
  ): Promise<RemoteSession> {
    const isSettled = (session: RemoteSession): boolean =>
      session.status !== "starting" && session.status !== "running";
    const initial = this.getSessionById(sessionId);
    if (!initial) {
      throw new Error("session_not_found");
    }
    if (isSettled(initial)) {
      return initial;
    }

    return await new Promise<RemoteSession>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
        }
        this.eventEmitter.off("session-event", listener);
      };
      const finish = (session: RemoteSession) => {
        cleanup();
        resolve(session);
      };
      const listener: SessionEventListener = (message) => {
        if (message.sessionId !== sessionId) {
          return;
        }
        if (message.type === "session-status" && isSettled(message.payload.session)) {
          finish(message.payload.session);
          return;
        }
        if (message.type === "session-finished") {
          finish(message.payload.session);
        }
      };

      this.eventEmitter.on("session-event", listener);
      const afterSubscribe = this.getSessionById(sessionId);
      if (!afterSubscribe) {
        cleanup();
        reject(new Error("session_not_found"));
        return;
      }
      if (isSettled(afterSubscribe)) {
        finish(afterSubscribe);
        return;
      }
      timer = setTimeout(() => {
        cleanup();
        reject(new Error("session_terminal_wait_timeout"));
      }, Math.max(1, timeoutMs));
    });
  }

  listSessions(): RemoteSession[] {
    return this.sessionStore.listSessions();
  }

  getSessionById(sessionId: string): RemoteSession | undefined {
    return this.sessionStore.getSessionById(sessionId);
  }

  async updateSessionMemoryMode(
    sessionId: string,
    mode: SessionMemoryMode,
  ): Promise<RemoteSession | undefined> {
    return await this.enqueueMemoryModeMutation(sessionId, async () => {
      const session = this.getSessionById(sessionId);
      if (!session) {
        return undefined;
      }
      if (!providerCapabilitiesForSessionProvider(
        session.provider ?? "codex",
      ).features.memory) {
        throw new SessionActionUnavailableError(
          "session_memory_unsupported",
          `${sessionProviderDisplayName(session)} 会话不支持 Codex 记忆`,
          session.id,
        );
      }

      const threadId = getProviderSessionId(session);
      if (!isAssistantApiSession(session)) await this.appServerClient.setThreadMemoryMode(threadId, mode);
      this.appliedMemoryModesByThreadId.set(threadId, mode);

      const updatedSession = this.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          memoryMode: mode,
          lastUpdatedAt: nowIso(),
        }),
      );
      if (updatedSession) {
        if (mode === "disabled") {
          try { await this.gatewayMemory?.disableProjectCapture?.(session.id,session.providerConfigId ?? "default",session.workspacePath); }
          catch { console.warn("[gateway-memory] project_disable_failed"); }
        }
        this.emitSessionStatus(updatedSession);
      }
      return updatedSession;
    });
  }

  listApprovals(sessionId: string): ApprovalRequest[] {
    const session = this.getSessionById(sessionId);
    if (session && !isActiveSessionStatus(session.status)) {
      for (const approval of this.approvalStore.listApprovalsBySession(
        sessionId,
      )) {
        this.settleStaleApprovalIfNeeded(session, approval);
      }
    }

    return this.approvalStore.listApprovalsBySession(sessionId);
  }

  listApprovalRules() {
    return this.approvalStore.listRules();
  }

  deleteApprovalRule(ruleId: string): boolean {
    return this.approvalStore.deleteRule(ruleId);
  }

  hideSession(sessionId: string): RemoteSession | undefined {
    return this.sessionStore.updateSession(sessionId, (existingSession) => ({
      ...existingSession,
      hiddenAt: nowIso(),
      lastUpdatedAt: nowIso(),
    }));
  }

  unhideSession(sessionId: string): RemoteSession | undefined {
    return this.sessionStore.updateSession(sessionId, (existingSession) => ({
      ...existingSession,
      hiddenAt: undefined,
      lastUpdatedAt: nowIso(),
    }));
  }

  pinSession(sessionId: string): RemoteSession | undefined {
    return this.sessionStore.updateSession(sessionId, (existingSession) => ({
      ...existingSession,
      pinnedAt: existingSession.pinnedAt ?? nowIso(),
      lastUpdatedAt: nowIso(),
    }));
  }

  unpinSession(sessionId: string): RemoteSession | undefined {
    return this.sessionStore.updateSession(sessionId, (existingSession) => ({
      ...existingSession,
      pinnedAt: undefined,
      lastUpdatedAt: nowIso(),
    }));
  }

  updateSessionDisplayName(sessionId: string, displayName: string | undefined): RemoteSession | undefined {
    const normalizedDisplayName = displayName?.trim();
    if (normalizedDisplayName && Array.from(normalizedDisplayName).length > 80) {
      throw new Error("display_name_too_long");
    }

    return this.sessionStore.updateSession(sessionId, (existingSession) => ({
      ...existingSession,
      displayName: normalizedDisplayName || undefined,
      lastUpdatedAt: nowIso(),
    }));
  }

  deleteSession(sessionId: string): boolean {
    this.assistantApi.cancel(sessionId);
    const existingSession = this.getSessionById(sessionId);
    if (!existingSession) {
      return false;
    }

    const subagentSnapshot = this.getSessionSubagentSnapshot(sessionId);
    for (const agent of subagentSnapshot?.agents ?? []) {
      if (agent.threadId) {
        this.subagentHistoryStore.deleteThread(sessionId, agent.threadId);
      }
    }
    this.subagentHistoryStore.deleteSession(sessionId);
    this.agentTimelineService.delete(sessionId);
    this.hydratedAgentTimelineSessionIds.delete(sessionId);
    this.agentTimelinePersistenceWarningSessionIds.delete(sessionId);
    void this.agentTimelineStore?.delete(sessionId).catch(() => undefined);
    void this.agentContentStore?.delete(sessionId).catch(() => undefined);

    this.sessionStore.deleteSession(sessionId);
    if (existingSession.provider === "antigravity") this.antigravitySessions?.delete(sessionId);
    if (existingSession.provider === "deveco-code") this.devecoCodeSessions?.delete(sessionId);
    if (existingSession.handoffKind) void this.handoffs.remove(sessionId).catch(() => console.warn("[handoff] 清理摘要失败"));
    this.piTurnStates.delete(sessionId);
    this.historyStore.delete(sessionId);
    this.approvalStore.deleteBySession(sessionId);
    this.inputRequestStore.deleteBySession(sessionId);
    this.latestPlanBySessionId.delete(sessionId);
    this.latestSubagentsBySessionId.delete(sessionId);
    this.clearSessionSubagentRefreshStates(sessionId);
    // 子 Agent 与父线程共用同一张反向索引。删除会话时按 value 清理，
    // 避免已结束子线程长期残留或被后续同名线程错误复用。
    for (const [threadId, mappedSessionId] of this.threadToSessionId) {
      if (mappedSessionId === sessionId) {
        this.threadToSessionId.delete(threadId);
        this.appliedMemoryModesByThreadId.delete(threadId);
      }
    }
    // Memory 模式缓存按线程累积，会话删除后不会再复用，随会话一起释放。
    this.appliedMemoryModesByThreadId.delete(getProviderSessionId(existingSession));
    return true;
  }

  listInputRequests(sessionId: string): InputRequest[] {
    this.sessionInputs.closeInactive(sessionId);
    return this.inputRequestStore.listBySession(sessionId);
  }

  listSessionEvents(sessionId: string, maxRounds = 5) {
    return this.sessionInputs.decorateHistory(sessionId, this.historyStore.listRecentConversationEntries(sessionId, maxRounds));
  }

  async listSessionEventsAsync(sessionId: string, maxRounds = 5) {
    return this.sessionInputs.decorateHistory(sessionId, await this.historyStore.listRecentConversationEntriesAsync(sessionId, maxRounds));
  }

  listRecentSessionEvents(sessionId: string, maxEntries: number) {
    return this.sessionInputs.decorateHistory(sessionId, this.historyStore.listRecentEntries(sessionId, maxEntries));
  }

  async listSessionEventSnapshot(sessionId: string, maxEntries: number, cursor: { before?: string; after?: string }) {
    return this.sessionInputs.decorateHistory(sessionId, await this.historyStore.listSnapshot(sessionId, maxEntries, cursor));
  }

  listAgentTimelineItems(
    sessionId: string,
    limit: number,
    beforeSequence?: number,
  ): TimelineItem[] {
    // 阅读历史只访问有界磁盘页，不为每个点开的会话创建运行态投影。
    if (!this.agentTimelineStore) this.hydrateAgentTimeline(sessionId);
    if (beforeSequence !== undefined) {
      return this.agentTimelineStore?.before(sessionId, beforeSequence, limit)
        ?? this.agentTimelineService.latest(sessionId, limit).filter(
          (item) => item.firstSequence < beforeSequence,
        ).slice(-Math.max(0, Math.trunc(limit)));
    }
    return this.agentTimelineStore?.latest(sessionId, limit)
      ?? this.agentTimelineService.latest(sessionId, limit);
  }

  hasMaterializedAgentTimelineItem(
    sessionId: string,
    itemId: string,
  ): boolean {
    const normalizedItemId = itemId.trim();
    if (!normalizedItemId) {
      return false;
    }
    return this.agentTimelineService.find(sessionId, normalizedItemId) !== undefined;
  }

  getAgentTimelineSequence(sessionId: string): number {
    if (!this.agentTimelineStore) this.hydrateAgentTimeline(sessionId);
    return this.agentTimelineStore?.sequence(sessionId)
      ?? this.agentTimelineService.sequence(sessionId);
  }

  async readAgentContent(
    sessionId: string,
    contentRef: string,
    offset?: number,
    maxBytes?: number,
  ): Promise<AgentContentPage> {
    if (!this.agentContentStore) {
      throw new Error("agent_content_store_unavailable");
    }
    return await this.agentContentStore.read(
      sessionId,
      contentRef,
      offset,
      maxBytes,
    );
  }

  async readAllRetainedAgentContent(
    sessionId: string,
    contentRef: string,
  ): Promise<AgentContentPage> {
    if (!this.agentContentStore) {
      throw new Error("agent_content_store_unavailable");
    }
    return await this.agentContentStore.readAllRetained(sessionId, contentRef);
  }

  async flushAgentPersistence(): Promise<void> {
    await Promise.all([
      this.agentTimelineStore?.flush(),
      this.agentContentStore?.flush(),
    ]);
  }

  listRecentSessionEventsBefore(
    sessionId: string,
    maxEntries: number,
    beforeTimestamp: string,
  ) {
    return this.sessionInputs.decorateHistory(sessionId, this.historyStore.listRecentEntriesBefore(
      sessionId, maxEntries, beforeTimestamp));
  }

  listRecentSessionEventsAfter(
    sessionId: string,
    maxEntries: number,
    afterTimestamp: string,
  ) {
    return this.sessionInputs.decorateHistory(sessionId, this.historyStore.listRecentEntriesAfter(
      sessionId, maxEntries, afterTimestamp));
  }

  getSubagentStopCapabilities(sessionId: string) {
    if (this.getSessionById(sessionId)?.provider !== "claude-code") return [];
    return this.claudeCodeClient?.getSubagentStopCapabilities(sessionId) ?? [];
  }

  async stopSubagent(sessionId: string, threadId: string) {
    if (this.getSessionById(sessionId)?.provider !== "claude-code" || !this.claudeCodeClient) {
      return { threadId, status: "unavailable" as const };
    }
    return this.claudeCodeClient.stopSubagent(sessionId, threadId);
  }

  getSessionSubagentByThreadId(
    sessionId: string,
    threadId: string,
  ): SessionSubagent | undefined {
    const normalizedThreadId = threadId.trim();
    const session = this.getSessionById(sessionId);
    if (!normalizedThreadId || !session) {
      return undefined;
    }
    const latest = this.latestSubagentsBySessionId.get(sessionId)?.agents.find(
      (agent) => agent.threadId === normalizedThreadId,
    );
    if (latest) return this.restoreHistoricalSubagent(session, latest);

    // latest 仍只保留 20 项；详情授权必须来自指定父会话的快照，不能按任意 thread 直读。
    // 同毫秒组可能超过页大小，额外条目也占扫描预算；命中不回填 latest 或运行期线程映射。
    let beforeTimestamp: string | undefined;
    let scanned = 0;
    for (let page = 0; page < SUBAGENT_HISTORY_MAX_PAGES; page += 1) {
      const entries = beforeTimestamp
        ? this.historyStore.listRecentEntriesBefore(sessionId, SUBAGENT_HISTORY_PAGE_SIZE, beforeTimestamp)
        : this.historyStore.listRecentEntries(sessionId, SUBAGENT_HISTORY_PAGE_SIZE);
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        if (scanned >= SUBAGENT_HISTORY_MAX_ENTRIES) return undefined;
        scanned += 1;
        const message = entries[index]!.message;
        if (message.type !== "session-subagents-updated"
          || message.sessionId !== sessionId || message.payload.sessionId !== sessionId) continue;
        const agent = message.payload.agents.find((entry) => entry.threadId === normalizedThreadId);
        if (agent) return this.restoreHistoricalSubagent(session, agent);
      }
      const oldestTimestamp = entries[0]?.message.timestamp;
      const oldestMs = Date.parse(oldestTimestamp ?? "");
      // 首屏 loader 只读活动段，短页不代表备份历史耗尽，仍需用 before 探测下一页。
      if (entries.length === 0 || scanned >= SUBAGENT_HISTORY_MAX_ENTRIES
        || !Number.isFinite(oldestMs)
        || (beforeTimestamp && oldestMs >= Date.parse(beforeTimestamp))) return undefined;
      beforeTimestamp = oldestTimestamp;
    }
    return undefined;
  }

  listRecentSessionSubagentEvents(
    sessionId: string,
    threadId: string,
    maxEntries: number,
  ) {
    return this.subagentHistoryStore.listRecentEntries(
      sessionId,
      threadId,
      maxEntries,
    );
  }

  listRecentSessionSubagentEventsBefore(
    sessionId: string,
    threadId: string,
    maxEntries: number,
    beforeTimestamp: string,
  ) {
    return this.subagentHistoryStore.listRecentEntriesBefore(
      sessionId,
      threadId,
      maxEntries,
      beforeTimestamp,
    );
  }

  listRecentSessionSubagentEventsAfter(
    sessionId: string,
    threadId: string,
    maxEntries: number,
    afterTimestamp: string,
  ) {
    return this.subagentHistoryStore.listRecentEntriesAfter(
      sessionId,
      threadId,
      maxEntries,
      afterTimestamp,
    );
  }

  subscribeExternalSessionSync(sessionId: string): () => void {
    const session = this.getSessionById(sessionId);
    if (!this.isExternalCodexImportSession(session)) {
      return () => undefined;
    }

    const state = this.getOrCreateExternalSessionSyncState(session.id);
    const wasActive = state.subscriptionCount > 0;
    state.subscriptionCount += 1;
    if (!wasActive) {
      this.scheduleExternalSessionSync(session.id, 0);
    }

    let unsubscribed = false;
    return () => {
      if (unsubscribed) {
        return;
      }
      unsubscribed = true;

      const currentState = this.externalSessionSyncStates.get(session.id);
      if (!currentState) {
        return;
      }

      currentState.subscriptionCount = Math.max(
        0,
        currentState.subscriptionCount - 1,
      );
      if (currentState.subscriptionCount > 0) {
        return;
      }

      if (currentState.timer) {
        clearTimeout(currentState.timer);
      }
      this.externalSessionSyncStates.delete(session.id);
    };
  }

  async syncExternalSessionOnce(sessionId: string): Promise<number> {
    const session = this.getSessionById(sessionId);
    if (!this.isExternalCodexImportSession(session)) {
      return 0;
    }

    const state = this.getOrCreateExternalSessionSyncState(session.id);
    return this.pollExternalSessionArchive(session.id, state);
  }

  getSessionRuntimeDiagnostics() {
    const lockedSessionIds = this.turnLock.listLockedSessionIds();
    const lockedSessions = lockedSessionIds.map((sessionId) => {
      const session = this.getSessionById(sessionId);
      return {
        sessionId,
        title: session?.title ?? "",
        status: session?.status ?? "unknown",
        provider: session?.provider ?? "unknown",
        activeTurnId: session?.activeTurnId,
      };
    });

    return {
      reconciliation: this.sessionReconciliation.diagnostics(),
      turnLock: {
        lockedCount: lockedSessionIds.length,
        lockedSessionIds,
        lockedSessions,
      },
      ...(typeof this.appServerClient.getRequestDiagnostics === "function"
        ? { codexRequests: this.appServerClient.getRequestDiagnostics() }
        : {}),
    };
  }

  async listImportableThreads(): Promise<ImportableThreadSummary[]> {
    const existingProviderSessionIds = new Set(
      this.sessionStore
        .listSessions()
        .flatMap((session) => [
          getProviderSessionId(session),
          ...(session.pastProviderSessionIds ?? []),
        ]),
    );
    let codexThreads: ImportableThreadSummary[] = [];
    try {
      codexThreads = await this.importService.listLocalArchiveThreads(
        existingProviderSessionIds,
      );
    } catch (error) {
      console.warn(
        "[gateway] Codex local archive import unavailable:",
        error instanceof Error ? error.message : error,
      );
    }

    try {
      const threads = await this.appServerClient.listThreads();
      const appServerThreads = await this.importService.listImportableThreads(
        threads,
        existingProviderSessionIds,
      );
      const mergedThreads = new Map(
        codexThreads.map((thread) => [thread.id, thread]),
      );
      for (const thread of appServerThreads) {
        const existingThread = mergedThreads.get(thread.id);
        mergedThreads.set(thread.id, {
          ...thread,
          title: selectImportableThreadTitle(
            thread.title,
            existingThread?.title,
          ),
          preview:
            thread.preview.trim()
            || existingThread?.preview
            || "",
          workspacePath:
            thread.workspacePath.trim()
            || existingThread?.workspacePath
            || "",
          createdAt:
            thread.createdAt
            || existingThread?.createdAt
            || new Date(0).toISOString(),
          updatedAt:
            thread.updatedAt
            || existingThread?.updatedAt
            || new Date(0).toISOString(),
          hasReplayableHistory:
            thread.hasReplayableHistory ||
            existingThread?.hasReplayableHistory === true,
        });
      }
      codexThreads = [...mergedThreads.values()];
    } catch (error) {
      // Codex app-server 可能在 Gateway 运行期间退出；导入页应降级展示其他来源，而不是拖垮主进程。
      console.warn(
        "[gateway] Codex importable threads unavailable:",
        error instanceof Error ? error.message : error,
      );
    }
    const existingSessionIds = new Set(
      this.sessionStore.listSessions().map((session) => session.id),
    );
    const claudeThreads =
      await this.claudeImportService.listImportableThreads(existingSessionIds);
    return [...codexThreads, ...claudeThreads].sort((left, right) =>
      right.updatedAt.localeCompare(left.updatedAt),
    );
  }

  async listImportableThreadGroups(
    providers: readonly StoredProviderConfig[] = [],
    groupsOnly = false,
  ) {
    const buildCatalog = groupsOnly ? buildGroupedImportCatalog : buildImportableThreadGroups;
    return buildCatalog(await this.listImportableThreads(), {
      providers,
    });
  }

  async restorePersistedSessions(): Promise<void> {
    this.backfillPersistedSessionProviderBindings();
    // 在 resume 之前记住活动轮次，idle 先到也仍能补齐重启期间遗漏的回复。
    for (const session of this.sessionStore.listSessions()) this.sessionReconciliation.watch(session, true);
    const needsCodexRestore = this.sessionStore.listSessions().some((session) =>
      (session.provider ?? "codex") === "codex" && !isAssistantApiSession(session)
        && !(session.handoffPending && !session.providerSessionId));
    const availableThreads = needsCodexRestore ? await this.appServerClient.listThreads() : [];
    const availableThreadIds = new Set(
      availableThreads.map((thread) => thread.id),
    );

    for (const session of this.sessionStore.listSessions()) {
      if (session.handoffPending && !session.providerSessionId) {
        // 首次输入前没有原生线程是正常状态，不能降级为只能回看。
        if (session.status !== "completed" || session.activeTurnId || !session.canResume || session.resumeStatus !== "resumable") {
          this.sessionStore.updateSession(session.id, current => ({ ...current, status: "completed",
            activeTurnId: undefined, canResume: true, resumeStatus: "resumable" }));
        }
        continue;
      }
      if (isAssistantApiSession(session)) {
        this.assistantApi.restore(session);
        continue;
      }
      if (session.provider === "antigravity") {
        this.antigravitySessions?.restore(session);
        continue;
      }
      if (session.provider === "deveco-code") {
        this.devecoCodeSessions?.restore(session);
        continue;
      }
      const providerSessionId = getProviderSessionId(session);
      this.threadToSessionId.set(providerSessionId, session.id);
      for (const pastProviderSessionId of session.pastProviderSessionIds ??
        []) {
        this.threadToSessionId.set(pastProviderSessionId, session.id);
      }

      if (
        session.provider === "claude-code" &&
        (session.status === "starting" ||
          session.status === "running" ||
          session.status === "waiting-approval")
      ) {
        const recoveredSession = this.sessionStore.updateSession(
          session.id,
          (existingSession) => ({
            ...existingSession,
            status: "failed",
            activeTurnId: undefined,
            canResume: true,
            resumeStatus: "resumable",
            finishedAt: existingSession.finishedAt ?? nowIso(),
            lastTurnFinishedAt: existingSession.lastTurnFinishedAt ?? nowIso(),
            lastUpdatedAt: nowIso(),
          }),
        );
        if (recoveredSession) {
          this.emitSessionStatus(recoveredSession);
        }
        continue;
      }

      if (session.provider === "claude-code") {
        const isImportedHistory = session.args.includes("history/import");
        this.sessionStore.updateSession(session.id, (existingSession) => ({
          ...existingSession,
          canResume: !isImportedHistory,
          resumeStatus: isImportedHistory ? "history-only" : "resumable",
        }));
        continue;
      }

      if (session.provider === "pi-agent") {
        const wasActive = isActiveSessionStatus(session.status);
        // 进程重启后 SDK 的权限等待者已消失，旧审批必须同步失效。
        for (const approval of this.approvalStore.listApprovalsBySession(session.id)) {
          if (approval.status !== "pending") continue;
          const rejected = this.approvalStore.resolveApproval(approval.id, "rejected", "Gateway 已重启，授权请求已失效");
          if (rejected) this.emitApprovalResolved(session.id, rejected, "rejected");
        }
        const canResume = await this.piAgentClient?.canResume(session.id, session.providerSessionId,
          session.providerConfigId ?? "", session.workspacePath) ?? false;
        const recent = wasActive ? this.historyStore.listRecentEntries(session.id, PI_RECOVERY_MAX_EVENTS) : [];
        const turnId = session.activeTurnId ?? latestPiTurnId(recent) ?? randomUUID();
        if (wasActive) {
          for (const output of recoverPiPendingOutputs(recent, turnId)) {
            this.emitSessionOutput({ sessionId: session.id, stream: 'event', ...output });
          }
        }
        const restored = this.sessionStore.updateSession(session.id, current => ({ ...current,
          status: wasActive ? "failed" : current.status, activeTurnId: undefined,
          canResume, resumeStatus: canResume ? "resumable" : "history-only",
          ...(wasActive ? { finishedAt: nowIso(), lastTurnFinishedAt: nowIso(), lastUpdatedAt: nowIso(), lastCompletedTurnId: turnId } : {}),
        }));
        if (wasActive && restored) {
          this.completePiTurn(session, turnId, 'failed');
          this.emitSessionStatus(restored);
          this.emitSessionFinished(restored, null);
        }
        continue;
      }

      if (this.isRemoteDeepSeekSession(session)) {
        const wasActive = isActiveSessionStatus(session.status);
        const recoveredTerminalStatus = this.resolvePersistedTerminalStatus(
          session,
        );
        const nextStatus = wasActive
          ? "failed"
          : recoveredTerminalStatus ?? session.status;
        const canResume = Boolean(session.providerSessionId?.trim());
        const restoredSession = this.sessionStore.updateSession(
          session.id,
          (existingSession) => ({
            ...existingSession,
            status: nextStatus,
            activeTurnId:
              wasActive || recoveredTerminalStatus
                ? undefined
                : existingSession.activeTurnId,
            canResume,
            resumeStatus: canResume ? "resumable" : "history-only",
            finishedAt: wasActive
              ? existingSession.finishedAt ?? nowIso()
              : existingSession.finishedAt,
            lastTurnFinishedAt: wasActive
              ? existingSession.lastTurnFinishedAt ?? nowIso()
              : existingSession.lastTurnFinishedAt,
            lastUpdatedAt: nowIso(),
          }),
        );
        if (
          restoredSession
          && (
            wasActive
            || recoveredTerminalStatus !== undefined
            || restoredSession.canResume !== session.canResume
            || restoredSession.resumeStatus !== session.resumeStatus
          )
        ) {
          this.emitSessionStatus(restoredSession);
        }
        // 远程 Harness 不存在 Codex thread，不能继续走 app-server resume。
        // 只保留 providerSessionId，下一轮由 Harness session.create 复用它。
        continue;
      }

      const recoveredTerminalStatus = this.resolvePersistedTerminalStatus(
        session,
      );
      const restoredSession = this.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          providerSessionId,
          status: recoveredTerminalStatus ?? existingSession.status,
          activeTurnId: recoveredTerminalStatus
            ? undefined
            : existingSession.activeTurnId,
          canResume: availableThreadIds.has(providerSessionId),
          resumeStatus: availableThreadIds.has(providerSessionId)
            ? "resumable"
            : "history-only",
        }),
      );
      if (recoveredTerminalStatus && restoredSession) {
        this.emitSessionStatus(restoredSession);
      }
    }

    // 网关重启后，当前仍在运行或卡在审批中的 thread 需要重新挂回 app-server 连接，
    // 否则 App 只能看到历史状态，无法继续收到后续事件。
    for (const session of this.sessionStore.listSessions()) {
      if (session.provider === "antigravity" || session.provider === "deveco-code") continue;
      const providerSessionId = getProviderSessionId(session);
      if (!availableThreadIds.has(providerSessionId)) {
        continue;
      }

      if (
        session.status !== "running" &&
        session.status !== "waiting-approval" &&
        session.status !== "starting"
      ) {
        continue;
      }

      try {
        if (sessionTypeOf(session) === "assistant") {
          await this.assistantSessionRuntime.ensureWorkspace(session.id);
        }
        const executionContext = await this.resolveCodexExecutionContext({
          sessionType: sessionTypeOf(session),
          providerConfigId: session.providerConfigId,
          sessionId: session.id,
          workspacePath: session.workspacePath,
          permissionMode: session.permissionMode,
          prompt: session.latestPrompt ?? session.prompt,
          forceRefresh: sessionTypeOf(session) === "assistant",
          scheduleToolsEnabled: session.scheduleToolsEnabled,
        });
        await this.appServerClient.resumeThread(providerSessionId, {
          providerConfigId: session.providerConfigId,
          cwd: executionContext.workspacePath,
          ...executionContext.threadPermissionOptions,
          model: session.modelOverride,
          modelProvider: session.modelProvider,
          serviceTier: session.serviceTier,
        });
      } catch {
        // 不把恢复异常当成执行失败；后台以原生轮次重试对账。
        console.warn("[session-reconciliation]", JSON.stringify({ event: "startup_resume_deferred", sessionId: session.id }));
      }
    }
  }

  startSessionReconciliation(): void { this.sessionReconciliation.start(); }

  stopSessionReconciliation(): Promise<void> { return this.sessionReconciliation.stop(); }

  reconcileSessionsOnce(): Promise<void> { return this.sessionReconciliation.checkNow(); }

  private restoreReconciledActiveTurn(target: ReconciliationTarget): void {
    const current = this.getSessionById(target.sessionId);
    const prematureTerminal = current?.status === "completed"
      || (current?.status === "failed" && current.pendingReconciliationTurnId === target.turnId);
    if (!matchesReconciliationTarget(current, target) || !prematureTerminal || !current || current.activeTurnId) return;
    const restored = this.sessionStore.updateSession(target.sessionId, (session) => ({
      ...session, status: "running", activeTurnId: target.turnId,
      lastCompletedTurnId: target.previousCompletedTurnId, pendingReconciliationTurnId: undefined, finishedAt: undefined,
      lastTurnFinishedAt: undefined, exitCode: undefined, lastUpdatedAt: nowIso(),
    }));
    if (restored) this.emitSessionStatus(restored);
  }

  private resolvePersistedTerminalStatus(
    session: RemoteSession,
  ): RemoteSession["status"] | undefined {
    if (!hasContradictoryFinishedState(session)) {
      return undefined;
    }

    const recentEntries = this.historyStore.listRecentEntries(
      session.id,
      PERSISTED_TERMINAL_STATUS_RECOVERY_EVENT_LIMIT,
    );
    for (let index = recentEntries.length - 1; index >= 0; index -= 1) {
      const status = terminalStatusFromHistoryMessage(
        recentEntries[index]!.message,
      );
      if (status) {
        return status;
      }
    }

    // 旧数据可能没有终态事件；非零退出码明确按失败处理，其余按已完成收敛。
    return typeof session.exitCode === "number" && session.exitCode !== 0
      ? "failed"
      : "completed";
  }

  async resolveApproval(
    sessionId: string,
    approvalId: string,
    decision: ApprovalResolveMode,
    note?: string,
  ): Promise<ApprovalRequest | undefined> {
    const session = this.getSessionById(sessionId);
    const approval = this.approvalStore.getApprovalById(approvalId);

    // 注意：JSON-RPC 请求 id 允许合法地从 0 开始编号。
    // 这里必须只把 null/undefined 视为缺失，不能把 0 误判成“没有 backendRequestId”，
    // 否则首个审批请求会在 App 点击批准后直接返回 not_found，表现为审批动作卡住。
    if (
      !session ||
      !approval ||
      approval.sessionId !== sessionId ||
      approval.status !== "pending" ||
      approval.backendRequestId === undefined ||
      approval.backendRequestId === null
    ) {
      return undefined;
    }

    const staleApproval = this.settleStaleApprovalIfNeeded(session, approval);
    if (staleApproval) {
      return staleApproval;
    }
    if (session.provider === "antigravity") {
      if (!this.antigravitySessions) throw new Error("Antigravity CLI 未启用");
      return this.antigravitySessions.resolveApproval(session, approval, decision, note);
    }
    if (session.provider === "deveco-code") {
      if (!this.devecoCodeSessions) throw new Error("DevEco Code 未启用");
      return this.devecoCodeSessions.resolveApproval(session, approval, decision, note);
    }

    // Pi 先确认 Runtime 仍在等待，再落库或创建长期规则，过期请求不能变成已批准。
    if (session.provider === "pi-agent" && !this.piAgentClient?.resolvePermission(
      approval.backendRequestId, decision === "rejected" ? "rejected" : "approved")) {
      const expired = this.approvalStore.resolveApproval(approvalId, "rejected", "授权请求已过期");
      if (expired) this.emitApprovalResolved(sessionId, expired, "rejected");
      throw new Error("PI Agent 授权请求已失效，可能已经超时或被取消");
    }

    if (session.provider === "claude-code" && approval.rawEvent) {
      let allowedDecisions: unknown;
      try { allowedDecisions = JSON.parse(approval.rawEvent)?.allowedDecisions; } catch { /* 兼容旧记录。 */ }
      // 不支持的选项不是请求过期：保留待授权卡，让用户仍可单次批准或拒绝。
      if (Array.isArray(allowedDecisions) && !allowedDecisions.includes(decision)) {
        throw new Error("此授权请求不支持所选操作");
      }
    }

    // SDK 已决定需要人工授权；先交回仍待处理的请求，不能先把过期卡片写成已批准。
    if (session.provider === "claude-code" && !this.claudeCodeClient?.resolvePermission(
      approval.backendRequestId,
      decision === "rejected" ? "rejected" : "approved",
      decision === "always",
    )) {
      const expired = this.approvalStore.resolveApproval(approvalId, "rejected", "授权请求已过期或取消");
      if (expired) this.emitApprovalResolved(sessionId, expired, "rejected");
      this.resumeClaudeAfterApproval(sessionId);
      throw new Error("Claude Code 授权请求已失效，可能已经超时或被取消");
    }

    if (decision === "always" && session.provider !== "claude-code") {
      this.approvalStore.createRule({
        workspacePath: session.workspacePath,
        requestMethod: approval.requestMethod,
        command: approval.command,
      });
    }

    const finalDecision: ApprovalDecision =
      decision === "rejected" ? "rejected" : "approved";
    const resolvedApproval = this.approvalStore.resolveApproval(
      approvalId,
      finalDecision,
      decision === "always"
        ? session.provider === "claude-code" ? "approved-with-sdk-permissions" : "always-approved-for-workspace"
        : note,
    );
    if (!resolvedApproval) {
      return undefined;
    }

    if (session.provider === "claude-code") {
      // 拒绝单个工具不代表整轮结束；SDK 的后续事件负责推进轮次终态。
      this.resumeClaudeAfterApproval(sessionId);
      this.emitApprovalResolved(sessionId, resolvedApproval, finalDecision);
      return resolvedApproval;
    } else if (session.provider === "pi-agent") {
      // 拒绝是一次工具失败，不是假装整个 SDK 已结束；等待 Runtime 唯一终态。
      const updated = this.sessionStore.updateSession(session.id, current => ({ ...current,
        status: this.approvalStore.listApprovalsBySession(session.id).some(a => a.status === "pending")
          ? "waiting-approval" : "running", lastUpdatedAt: nowIso(),
      }));
      if (updated) this.emitSessionStatus(updated);
      this.emitApprovalResolved(session.id, resolvedApproval, finalDecision);
      return resolvedApproval;
    } else if (session.provider === "deepseek-harness") {
      const resolved = await this.deepseekHarnessClient?.resolvePermission(
        approval.backendRequestId,
        finalDecision,
      );
      if (!resolved) {
        throw new Error("DeepSeek Harness 授权请求已失效，可能已经超时或被取消");
      }
    } else {
      await this.appServerClient.respond(approval.backendRequestId, {
        decision: finalDecision === "approved" ? "accept" : "decline",
      });
    }

    const resumedSession = this.sessionStore.updateSession(
      sessionId,
      (existingSession) => ({
        ...existingSession,
        status: finalDecision === "approved" ? "running" : "cancelled",
        lastUpdatedAt: nowIso(),
        finishedAt:
          finalDecision === "rejected" ? nowIso() : existingSession.finishedAt,
      }),
    );

    if (resumedSession) {
      this.emitSessionStatus(resumedSession);
      if (finalDecision === "rejected") {
        this.emitSessionFinished(resumedSession, null);
      }
    }

    this.emitApprovalResolved(sessionId, resolvedApproval, finalDecision);
    return resolvedApproval;
  }

  private resumeClaudeAfterApproval(sessionId: string): void {
    const session = this.sessionStore.getSessionById(sessionId);
    // 并行工具可能仍在等其他授权或提问，且迟到的关闭事件不能复活终态会话。
    if (session?.status !== "waiting-approval"
      || this.approvalStore.listApprovalsBySession(sessionId).some((approval) => approval.status === "pending")
      || this.inputRequestStore.listBySession(sessionId).some((request) =>
        request.isBlocking && ["pending", "sending", "uncertain"].includes(request.status))) return;
    const resumed = this.sessionStore.updateSession(sessionId, (current) => ({
      ...current, status: "running", lastUpdatedAt: nowIso(),
    }));
    if (resumed) this.emitSessionStatus(resumed);
  }

  private settleStaleApprovalIfNeeded(
    session: RemoteSession,
    approval: ApprovalRequest,
  ): ApprovalRequest | undefined {
    if (
      approval.status !== "pending" ||
      isActiveSessionStatus(session.status)
    ) {
      return undefined;
    }

    // 会话已经离开等待授权态时，底层请求要么已超时，要么已随会话结束失效。
    // 这里只做本地结算，不再向后端 runtime 回写，避免对已失效 request id 误发送授权。
    const resolvedApproval = this.approvalStore.resolveApproval(
      approval.id,
      "rejected",
      "stale-session-not-waiting",
    );
    if (resolvedApproval) {
      this.emitApprovalResolved(session.id, resolvedApproval, "rejected");
    }
    return resolvedApproval;
  }

  async resolveInputRequest(
    sessionId: string,
    requestId: string,
    answers: Record<string, string[]>,
    options: SubmitInputOptions = {},
  ): Promise<InputRequest | undefined> {
    return this.sessionInputs.submit(sessionId, requestId, answers, options);
  }

  private assertAssistantSessionSupported(): void {
    if (!this.assistantSessionCapability.supported) {
      throw new SessionActionUnavailableError(
        "assistant_session_unsupported",
        "当前 Codex 版本不支持日常助手会话，请升级 Codex 与 Gateway",
      );
    }
  }

  private async resolveCodexExecutionContext(input: {
    providerConfigId?: string;
    sessionType: SessionType;
    sessionId: string;
    workspacePath?: string;
    permissionMode?: SessionPermissionMode;
    prompt: string;
    forceRefresh?: boolean;
    scheduleToolsEnabled?: boolean;
  }): Promise<CodexExecutionContext> {
    const scheduleToolsEnabled = Boolean(this.scheduleToolPolicy)
      && input.scheduleToolsEnabled !== false;
    const scheduleDeveloperInstructions = scheduleToolsEnabled
      ? rcodingScheduleDeveloperInstructions(input.sessionType, input.prompt)
      : undefined;
    if (input.sessionType === "assistant") {
      this.assertAssistantSessionSupported();
      const workspacePath = this.assistantSessionRuntime.workspacePath(
        input.sessionId,
      );
      let policyService = this.assistantSessionPolicyService;
      if (input.providerConfigId && this.providerPolicyFactory) {
        let providerService = this.providerPolicyServices.get(input.providerConfigId);
        if (!providerService) {
          providerService = this.providerPolicyFactory(input.providerConfigId);
          this.providerPolicyServices.set(input.providerConfigId, providerService);
          if (this.providerPolicyServices.size > MAX_PROVIDER_CONFIGS) this.providerPolicyServices.delete(this.providerPolicyServices.keys().next().value!);
        }
        policyService = providerService;
      }
      const assistantPolicy =
        await policyService.buildPolicy({
          workspacePath,
          prompt: input.prompt,
          forceRefresh: input.forceRefresh,
        });
      const config = this.scheduleToolPolicy?.mergeThreadConfig(
        input.sessionId,
        assistantPolicy.config,
        scheduleToolsEnabled,
      ) ?? assistantPolicy.config;
      return {
        workspacePath,
        assistantPolicy,
        threadPermissionOptions: {
          permissions: assistantPolicy.permissionProfile,
          // 空 environments 让纯对话会话不挂载本地执行环境。
          environments: [],
          runtimeWorkspaceRoots: assistantPolicy.runtimeWorkspaceRoots,
          baseInstructions: assistantPolicy.baseInstructions,
          developerInstructions: scheduleDeveloperInstructions
            ? `${assistantPolicy.developerInstructions}\n${scheduleDeveloperInstructions}`
            : assistantPolicy.developerInstructions,
          config,
        },
        turnPermissionOptions: {
          // 每轮重复声明，确保旧线程恢复后也不会回落到 local 环境。
          environments: [],
          runtimeWorkspaceRoots: assistantPolicy.runtimeWorkspaceRoots,
        },
      };
    }

    const configuredWorkspace = input.workspacePath?.trim();
    if (!configuredWorkspace) {
      throw new Error("workspace_required");
    }
    const workspacePath = normalizeWorkspacePath(configuredWorkspace);
    const permissionMode = input.permissionMode ?? "ask";
    const permissionSettings = codexPermissionSettingsForMode(
      permissionMode,
      workspacePath,
    );
    return {
      workspacePath,
      permissionMode,
      threadPermissionOptions: {
        approvalPolicy: permissionSettings.approvalPolicy,
        approvalsReviewer: permissionSettings.approvalsReviewer,
        sandbox: permissionSettings.sandbox,
        developerInstructions: scheduleDeveloperInstructions,
        config: this.scheduleToolPolicy?.mergeThreadConfig(
          input.sessionId,
          {},
          scheduleToolsEnabled,
        ),
      },
      turnPermissionOptions: {
        approvalPolicy: permissionSettings.approvalPolicy,
        approvalsReviewer: permissionSettings.approvalsReviewer,
        sandboxPolicy: permissionSettings.sandboxPolicy,
      },
    };
  }

  private async startAssistantApiSession(
    input: StartSessionRequest,
    provider: import("./provider-config.js").OpenAiCompatibleProviderConfig,
  ): Promise<RemoteSession> {
    const runtime = normalizeRuntimeConfig(input.runtimeConfig);
    runtime.model ??= provider.defaultModel;
    runtime.reasoningEffort = await resolveSupportedReasoningEffort(this.runtimeModelCapabilities,
      "codex", runtime.model, runtime.reasoningEffort, true, provider.id, false);
    await assertServiceTierSupported(this.runtimeModelCapabilities, "codex", runtime.model, runtime.serviceTier, provider.id);
    const id = randomUUID();
    const createdAt = nowIso();
    await this.assistantSessionRuntime.ensureWorkspace(id);
    const session: RemoteSession = {
      id, sessionType: "assistant", runtime: "assistant-api", provider: "codex",
      providerConfigId: provider.id, providerDisplayName: provider.displayName,
      title: createSessionTitle(input), prompt: input.prompt, workspacePath: "", status: "starting",
      command: "Provider API", args: ["responses"], memoryMode: "enabled",
      modelOverride: runtime.model ?? provider.defaultModel,
      reasoningEffort: runtime.reasoningEffort,
      serviceTier: runtime.serviceTier ?? undefined,
      scheduleToolsEnabled: input.scheduleToolsEnabled !== false, scheduleId: input.scheduleId,
      scheduleRunId: input.scheduleRunId, hiddenAt: input.hiddenAt, forkedFromSessionId: input.forkedFromSessionId,
      createdAt, lastUpdatedAt: createdAt,
    };
    this.sessionStore.saveSession(session);
    try {
      this.emitSessionStarted(session);
      return await this.assistantApi.start(session, provider, input.prompt);
    } catch (error) {
      this.deleteSession(id);
      await this.assistantSessionRuntime.removeWorkspace(id);
      throw error;
    }
  }

  private async branchAssistantApi(source: RemoteSession, id: string, turnId?: string, requestedTurnId?: string): Promise<RemoteSession> {
    if (!turnId) throw new SessionBranchError("branch_no_completed_turn", "请等第一轮回复完成后再分支");
    if (turnId === source.activeTurnId) throw new SessionBranchError("branch_turn_running", "这轮回复尚未完成");
    const sourceRoot = this.assistantSessionRuntime.workspacePath(source.id);
    const targetRoot = await this.assistantSessionRuntime.ensureWorkspace(id);
    try {
      await copyAssistantBranchFiles(sourceRoot, targetRoot);
      const copiedAttachmentDirectories = [".rcoding", ".rcodex"].map((directory) =>
        path.join(targetRoot, directory, "attachments", source.id));
      const targetAttachments = this.assistantSessionRuntime.attachmentDirectory(id);
      // 直连按当前会话的私有附件目录取图；分支复制后同步目录名和历史引用。
      for (const directory of copiedAttachmentDirectories) {
        const entries = await fs.readdir(directory).catch((error) => {
          if (error.code !== "ENOENT") throw error;
          return [];
        });
        if (!entries.length) continue;
        await fs.mkdir(targetAttachments, { recursive: true, mode: 0o700 });
        for (const entry of entries) {
          await fs.cp(path.join(directory, entry), path.join(targetAttachments, entry), {
            recursive: true, force: false, errorOnExist: true,
          });
        }
        await fs.rm(directory, { recursive: true });
      }
      const history = await copyBranchHistory(this.historyStore, source.id, id, turnId, {
        transform: (event) => {
          const remapped = copiedAttachmentDirectories.reduce(
            (value, directory) => remapAssistantBranchPaths(value, directory, targetAttachments),
            remapAssistantBranchPaths(event, sourceRoot, targetRoot),
          );
          if (remapped.type === "session-user-input" && remapped.payload.attachments) {
            return { ...remapped, payload: { ...remapped.payload, attachments: remapped.payload.attachments.map((attachment) => ({
              ...attachment, relativePath: path.posix.join(".rcoding", "attachments", id, path.basename(attachment.absolutePath)),
              extractedTextRelativePath: attachment.extractedTextAbsolutePath
                ? path.posix.join(".rcoding", "attachments", id, path.basename(attachment.extractedTextAbsolutePath))
                : undefined,
            })) } };
          }
          return remapped;
        },
      });
      const createdAt = nowIso();
      const session: RemoteSession = {
        ...source, id, runtime: "assistant-api", providerSessionId: `assistant-api:${id}`,
        title: `${source.displayName || source.title} · 分支`, displayName: undefined,
        status: "completed", activeTurnId: undefined, pendingReconciliationTurnId: undefined,
        pastProviderSessionIds: [], lastCompletedTurnId: turnId, latestPrompt: history.latestPrompt,
        forkedFromSessionId: source.id, forkedFromTurnId: turnId, forkedFromTitle: source.title,
        branchRequestedTurnId: requestedTurnId, branchCutoffAt: history.cutoffAt,
        scheduleId: undefined, scheduleRunId: undefined, hiddenAt: undefined,
        createdAt, lastUpdatedAt: createdAt,
      };
      this.sessionStore.saveSession(session);
      this.emitSessionStarted(session);
      return session;
    } catch (error) {
      this.historyStore.delete(id);
      await this.assistantSessionRuntime.removeWorkspace(id);
      throw error;
    }
  }

  async startSession(input: StartSessionRequest): Promise<RemoteSession> {
    const release = this.turnFileUndo && input.sessionType !== "assistant" && input.workspacePath?.trim()
      ? await this.turnFileUndo?.beginRun(normalizeWorkspacePath(input.workspacePath)) : undefined;
    try { return await this.startSessionWithWorkspaceLease(input); }
    finally { release?.(); }
  }

  private async startSessionWithWorkspaceLease(input: StartSessionRequest): Promise<RemoteSession> {
    const sessionType = parseSessionType(input.sessionType);
    if (sessionType === "assistant") {
      if (input.provider && input.provider !== "codex") {
        throw new Error("assistant_provider_must_be_codex");
      }
      if (input.skillName) {
        throw new Error("assistant_skill_unsupported");
      }
      if (input.runtimeConfig?.permissionMode) {
        throw new Error("assistant_permission_fixed");
      }
    }

    if (this.sessionProviderResolver) {
      const resolved = this.sessionProviderResolver.resolveForStart({
        provider: input.provider,
        providerConfigId: input.providerConfigId,
      });
      input = {
        ...input,
        provider: resolved.sessionProvider,
        providerConfigId: resolved.config.id,
        providerDisplayName: resolved.displayName,
        providerConfig: resolved.config,
      };
    }

    if (input.providerConfig) {
      const resolvedModel = resolveProviderModelForStart(
        input.providerConfig,
        input.runtimeConfig?.model,
      );
      input = {
        ...input,
        runtimeConfig: {
          ...input.runtimeConfig,
          model: resolvedModel.model,
        },
      };
    }

    if (sessionType === "assistant" && input.providerConfig?.type === "openai-compatible") {
      return this.startAssistantApiSession(input, input.providerConfig);
    }
    if (sessionType === "assistant") this.assertAssistantSessionSupported();

    if (input.agentPreset && input.provider !== "deepseek-harness") {
      throw new Error("agent_preset_provider_unsupported");
    }

    if (input.provider === "antigravity") {
      if (sessionType !== "development") throw new Error("assistant_provider_must_be_codex");
      return this.startAntigravitySession(input);
    }

    if (input.provider === "deveco-code") {
      if (sessionType !== "development") throw new Error("assistant_provider_must_be_codex");
      return this.startDevecoCodeSession(input);
    }

    if (input.provider === "claude-code") {
      if (input.skillName) {
        throw new Error("Claude Code 会话不支持 Codex Skill");
      }
      if (input.runtimeConfig?.permissionMode) {
        throw new Error("Claude Code 会话不支持 Codex 权限模式");
      }
      return this.startClaudeSession({
        ...input,
        workspacePath: normalizeWorkspacePath(input.workspacePath ?? ""),
      });
    }

    if (input.provider === "pi-agent") {
      if (input.skillName) {
        throw new Error("PI Agent 会话不支持 Codex Skill");
      }
      if (input.runtimeConfig?.permissionMode) {
        throw new Error("PI Agent 会话权限由 Provider 配置管理");
      }
      return this.startPiAgentSession({
        ...input,
        workspacePath: normalizeWorkspacePath(input.workspacePath ?? ""),
      });
    }

    if (input.provider === "deepseek-harness") {
      if (input.runtimeConfig?.permissionMode === "auto") {
        throw new Error("DeepSeek Harness 会话权限仅支持 ask 或 full");
      }
      return this.startDeepSeekHarnessSession({
        ...input,
        workspacePath: normalizeWorkspacePath(input.workspacePath ?? ""),
      });
    }

    const sessionId = randomUUID();
    let assistantWorkspaceCreated = false;
    const runtimeConfig = normalizeRuntimeConfig(input.runtimeConfig);
    try {
      if (sessionType === "assistant") {
        await this.assistantSessionRuntime.ensureWorkspace(sessionId);
        assistantWorkspaceCreated = true;
      }
      const executionContext = await this.resolveCodexExecutionContext({
        sessionType,
        providerConfigId: input.providerConfigId,
        sessionId,
        workspacePath: input.workspacePath,
        permissionMode: runtimeConfig.permissionMode,
        prompt: input.prompt,
        forceRefresh: sessionType === "assistant",
        scheduleToolsEnabled: input.scheduleToolsEnabled,
      });
      const workspacePath = executionContext.workspacePath;
      const memoryMode = sessionType === "assistant"
        ? "enabled"
        : await this.resolveDefaultSessionMemoryMode(input.providerConfigId);
      const explicitSkill = input.skillName
        ? await this.requireSkillResolver().resolveEnabledSkill(
            workspacePath,
            input.skillName,
            input.providerConfigId,
          )
        : undefined;
      const skill = explicitSkill ?? (
        this.scheduleToolPolicy && input.scheduleToolsEnabled !== false
          ? resolveRcodingScheduleSkill(sessionType, input.prompt)
          : undefined
      );
      runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
        this.runtimeModelCapabilities,
        "codex",
        runtimeConfig.model,
        runtimeConfig.reasoningEffort,
        true,
        input.providerConfigId,
        sessionType !== "assistant",
      );
      await assertServiceTierSupported(
        this.runtimeModelCapabilities,
        "codex",
        runtimeConfig.model,
        runtimeConfig.serviceTier,
        input.providerConfigId,
      );
      const threadOptions: CodexThreadOptions = {
        providerConfigId: input.providerConfigId,
        cwd: workspacePath,
        ...executionContext.threadPermissionOptions,
        model: runtimeConfig.model,
        modelProvider: codexProviderName(input.providerConfig),
        serviceTier: runtimeConfig.serviceTier,
      };
      const threadResponse = typeof this.appServerClient.startThread === "function"
        ? await this.appServerClient.startThread(threadOptions)
        : await this.appServerClient.request<ThreadStartResponse>("thread/start", {
            ...threadOptions,
            ephemeral: false,
          });

      const providerSessionId = threadResponse.thread?.id;
      if (!providerSessionId) {
        throw new Error("Codex app-server 未返回 thread id");
      }
      if (
        sessionType === "assistant"
        && executionContext.assistantPolicy
        && activePermissionProfileId(threadResponse)
          !== executionContext.assistantPolicy.permissionProfile
      ) {
        throw new Error("assistant_permission_profile_mismatch");
      }
      this.threadToSessionId.set(providerSessionId, sessionId);
      await this.applyMemoryModeBestEffort(providerSessionId, memoryMode);
      const createdAt = nowIso();
      const session: RemoteSession = {
        id: sessionId,
        sessionType,
        provider: "codex",
        providerConfigId: input.providerConfigId,
        providerDisplayName: input.providerDisplayName,
        providerSessionId,
        title: createSessionTitle(input),
        latestPrompt: normalizeLatestPrompt(input.prompt),
        workspacePath: sessionType === "assistant" ? "" : workspacePath,
        status: "starting",
        canResume: true,
        resumeStatus: "resumable",
        command: `${this.config.codexCommandDisplay} app-server`,
        args: ["thread/start", "turn/start"],
        prompt: input.prompt,
        modelOverride: runtimeConfig.model,
        modelLabel: runtimeConfig.model ?? threadResponse.model,
        modelProvider:
          codexProviderName(input.providerConfig)
          ?? threadResponse.modelProvider,
        reasoningEffort: runtimeConfig.reasoningEffort,
        serviceTier: runtimeConfig.serviceTier ?? undefined,
        permissionMode: executionContext.permissionMode,
        scheduleToolsEnabled: input.scheduleToolsEnabled !== false,
        scheduleId: input.scheduleId,
        scheduleRunId: input.scheduleRunId,
        memoryMode,
        forkedFromSessionId: input.forkedFromSessionId,
        createdAt,
        lastUpdatedAt: createdAt,
        hiddenAt: input.hiddenAt,
      };

      this.sessionStore.saveSession(session);
      this.emitSessionStarted(session);
      const memoryContext = memoryTurnContext(session, input.prompt, "codex");
      const preparedMemory = await prepareGatewayMemory(this.gatewayMemory, memoryContext);
      const generatedImageSnapshot = this.generatedImageCollector.snapshot();
      const generatedImageArchiveCursor =
        await this.captureGeneratedImageArchiveCursor(providerSessionId);
      const activeTurnId = await this.appServerClient.startTurn({
        threadId: providerSessionId,
        prompt: input.prompt,
        gatewayMemoryReference: gatewayMemoryReference(preparedMemory),
        attachments: [],
        cwd: workspacePath,
        ...executionContext.turnPermissionOptions,
        model: runtimeConfig.model,
        reasoningEffort: runtimeConfig.reasoningEffort,
        serviceTier: runtimeConfig.serviceTier,
        skill,
      });
      this.rememberGeneratedImageSnapshot(
        sessionId,
        activeTurnId,
        generatedImageSnapshot,
      );
      this.rememberGeneratedImageArchiveCursor(
        sessionId,
        activeTurnId,
        generatedImageArchiveCursor,
      );
      this.emitSessionUserInput(sessionId, input.prompt);

      const runningSession = this.sessionStore.updateSession(
        sessionId,
        (existingSession) => ({
          ...existingSession,
          status: "running",
          activeTurnId,
          startedAt: nowIso(),
          lastTurnStartedAt: nowIso(),
          lastUpdatedAt: nowIso(),
        }),
      );
      if (runningSession) {
        this.emitSessionStatus(runningSession);
        void this.refreshSessionModelMetadata(runningSession.id);
        await this.recordMemoryDelivery(memoryContext, preparedMemory, activeTurnId);
        return this.getSessionById(sessionId) ?? runningSession;
      }
      return session;
    } catch (error) {
      if (this.getSessionById(sessionId)) {
        this.deleteSession(sessionId);
      }
      if (assistantWorkspaceCreated) {
        await this.assistantSessionRuntime.removeWorkspace(sessionId).catch(() => undefined);
      }
      throw error;
    }
  }

  async importSession(input: {
    threadId: string;
    title?: string;
    provider?: RemoteSession["provider"];
    onProgress?: (
      progress: CodexReplayImportProgress,
    ) => Promise<void> | void;
  }): Promise<RemoteSession | undefined> {
    if (input.provider === "antigravity") throw new Error("Antigravity CLI 暂不支持导入终端会话");
    if (input.provider === "deveco-code") throw new Error("DevEco Code 暂不支持导入终端会话");
    const existing =
      this.findSessionByProviderSessionId(input.threadId) ??
      this.getSessionById(input.threadId);
    if (existing) {
      return existing;
    }

    if (input.provider === "claude-code") {
      const replay = await this.claudeImportService.loadReplayBySessionId(
        input.threadId,
      );
      if (!replay) {
        return undefined;
      }

      const sessionId = randomUUID();
      const session: RemoteSession = {
        id: sessionId,
        provider: "claude-code",
        providerSessionId: input.threadId,
        title: input.title?.trim() || replay.title,
        latestPrompt: normalizeLatestPrompt(
          replay.latestPrompt ?? replay.prompt,
        ),
        workspacePath: normalizeWorkspacePath(replay.workspacePath),
        status: "completed",
        canResume: false,
        resumeStatus: "history-only",
        command: this.config.claudeCommand,
        args: ["history/import"],
        prompt: replay.prompt,
        modelLabel: replay.modelLabel,
        modelProvider: replay.modelProvider,
        createdAt: replay.createdAt,
        lastUpdatedAt: replay.updatedAt,
        startedAt: replay.createdAt,
        finishedAt: replay.updatedAt,
        lastTurnFinishedAt: replay.updatedAt,
      };

      this.threadToSessionId.set(input.threadId, session.id);
      this.sessionStore.saveSession(session);

      for (const event of replay.events) {
        if (event.type === "session-finished") {
          const reboundEvent = rebindReplayEvent(event, session.id);
          this.historyStore.append(session.id, {
            ...reboundEvent,
            payload: {
              ...(reboundEvent.payload as unknown as Record<string, unknown>),
              session,
            },
          } as ServerMessage);
          continue;
        }

        this.historyStore.append(
          session.id,
          rebindReplayEvent(event, session.id),
        );
      }

      return session;
    }

    const sessionId = randomUUID();
    let replay: ImportedSessionReplay | undefined;
    let streamedReplay = false;
    try {
      const streamReplayByThreadId = (
        this.importService as CodexSessionImportService & {
          streamReplayByThreadId?: CodexSessionImportService["streamReplayByThreadId"];
        }
      ).streamReplayByThreadId;
      if (typeof streamReplayByThreadId === "function") {
        streamedReplay = true;
        replay = await streamReplayByThreadId.call(
          this.importService,
          input.threadId,
          {
            onProgress: input.onProgress,
            onBatch: async (events) => {
              for (const event of events) {
                this.historyStore.append(
                  sessionId,
                  rebindReplayEvent(event, sessionId),
                );
              }
              // 进度只在本批事件进入持久化队列后推进，避免 UI 先显示完成。
              await this.historyStore.flush(sessionId);
            },
          },
        );
      } else {
        replay = await this.importService.loadReplayByThreadId(input.threadId);
      }
    } catch (error) {
      await this.historyStore.flush(sessionId).catch(() => undefined);
      this.historyStore.delete(sessionId);
      throw error;
    }
    let thread:
      | {
          id: string;
          preview?: string;
          cwd?: string;
          createdAt?: number;
          updatedAt?: number;
        }
      | undefined;
    try {
      const availableThreads = await this.appServerClient.listThreads();
      thread = availableThreads.find((item) => item.id === input.threadId);
    } catch {
      // 本地 Codex 历史导入不应依赖 app-server 当前在线；继续时会再尝试原生恢复。
    }

    if (!thread && !replay) {
      this.historyStore.delete(sessionId);
      return undefined;
    }

    const createdAt =
      replay?.createdAt ?? toIsoFromEpochSeconds(thread?.createdAt);
    const updatedAt =
      replay?.updatedAt ?? toIsoFromEpochSeconds(thread?.updatedAt);
    const metadata =
      replay ??
      (await this.importService.loadMetadataByThreadId(input.threadId));
    const runtime = this.appServerClient as CodexAppServerClient & {
      resolveThreadProviderId?: (threadId: string) => Promise<string | undefined>;
    };
    const importedProviderId = await runtime.resolveThreadProviderId?.(input.threadId);
    let importedProvider: ResolvedSessionProvider | undefined;
    try { importedProvider = importedProviderId ? this.sessionProviderResolver?.resolveBound(importedProviderId) : undefined; }
    catch { /* 停用配置的归档仍可导入回看，但不能改绑到其他服务。 */ }
    const unresolvedArchive = Boolean(runtime.resolveThreadProviderId && !importedProvider);
    const memoryMode = await this.resolveDefaultSessionMemoryMode(importedProviderId);
    const session: RemoteSession = {
      id: sessionId,
      provider: "codex",
      providerSessionId: input.threadId,
      providerConfigId: importedProviderId,
      providerDisplayName: importedProvider?.displayName,
      title:
        input.title?.trim() ||
        replay?.title ||
        String(thread?.preview ?? "已导入会话"),
      latestPrompt: normalizeLatestPrompt(
        replay?.latestPrompt ?? replay?.prompt ?? String(thread?.preview ?? ""),
      ),
      workspacePath: normalizeWorkspacePath(
        replay?.workspacePath || String(thread?.cwd ?? ""),
      ),
      status: "completed",
      canResume: !unresolvedArchive && Boolean(thread || replay?.workspacePath),
      resumeStatus: !unresolvedArchive && (thread || replay?.workspacePath) ? "resumable" : "history-only",
      command: `${this.config.codexCommandDisplay} app-server`,
      args: thread
        ? ["thread/import", "history/replay"]
        : ["history/import", "history/replay"],
      prompt: replay?.prompt || String(thread?.preview ?? "已导入会话"),
      modelLabel: metadata?.modelLabel,
      modelProvider: metadata?.modelProvider,
      memoryMode,
      createdAt,
      lastUpdatedAt: updatedAt,
      startedAt: createdAt,
      finishedAt: updatedAt,
      lastTurnFinishedAt: updatedAt,
    };

    if (replay && streamedReplay) {
      const finishedPayload: SessionFinishedPayload = {
        sessionId: session.id,
        status: "completed",
        exitCode: 0,
        session,
      };
      this.historyStore.append(session.id, {
        type: "session-finished",
        sessionId: session.id,
        timestamp: replay.updatedAt,
        payload: finishedPayload,
      });
      await this.historyStore.flush(session.id);
    }

    this.threadToSessionId.set(input.threadId, session.id);
    this.sessionStore.saveSession(session);
    if (!unresolvedArchive) await this.applyMemoryModeBestEffort(input.threadId, memoryMode);
    if (replay) {
      this.saveImportedReplayCursor(input.threadId, replay);
    }

    if (replay && !streamedReplay) {
      for (const event of replay.events) {
        if (event.type === "session-finished") {
          const payload = {
            ...event.payload,
            session,
          };
          const reboundEvent = rebindReplayEvent(event, session.id);
          this.historyStore.append(session.id, {
            ...reboundEvent,
            payload: {
              ...payload,
              session,
              sessionId: session.id,
            },
          } as ServerMessage);
          continue;
        }

        this.historyStore.append(
          session.id,
          rebindReplayEvent(event, session.id),
        );
      }
      await this.historyStore.flush(session.id);
    }

    return session;
  }

  async continueSession(
    input: ContinueSessionRequest,
  ): Promise<RemoteSession | undefined> {
    const session = this.getSessionById(input.sessionId);
    const release = this.turnFileUndo && session && session.sessionType !== "assistant" && session.workspacePath
      ? await this.turnFileUndo?.beginRun(session.workspacePath) : undefined;
    try { return await this.continueSessionWithWorkspaceLease(input); }
    finally { release?.(); }
  }

  private async continueSessionWithWorkspaceLease(
    input: ContinueSessionRequest,
  ): Promise<RemoteSession | undefined> {
    let session = this.getSessionById(input.sessionId);
    if (!session) {
      return undefined;
    }

    if (isActiveSessionStatus(session.status)) {
      throw new SessionBusyError(session.id, "active_session");
    }

    requireProviderSessionAction(session, "continue");

    // 旧普通对话即使 CLI 线程已回收，也可以用 Gateway 历史迁移到同一 Provider。
    const assistantBinding = sessionTypeOf(session) === "assistant"
      ? this.ensureSessionProviderBinding(session) : undefined;
    if (session.canResume === false && assistantBinding?.providerConfig?.type !== "openai-compatible") {
      throw new SessionActionUnavailableError(
        "session_not_resumable",
        "当前会话只能回看历史，底层线程已不可恢复",
        session.id,
      );
    }

    const providerBinding = assistantBinding ?? this.ensureSessionProviderBinding(session);
    session = providerBinding.session;

    const release = this.turnLock.tryAcquire(session.id);
    if (!release) {
      throw new SessionBusyError(session.id, "turn_lock");
    }

    const operation = (session.provider ?? "codex") === "codex"
      ? new SessionStartupOperation(this.config.codexAppServerRequestTimeoutMs ?? 60_000)
      : undefined;
    if (operation) this.startupOperations.set(session.id, operation);
    try {
      const startingSession = this.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          status: "starting",
          activeTurnId: undefined,
          pendingReconciliationTurnId: undefined,
          finishedAt: undefined,
          lastUpdatedAt: nowIso(),
        }),
      );
      if (startingSession) {
        this.emitSessionStatus(startingSession);
      }
      const continuation = this.continueSessionLocked(
        session,
        input,
        providerBinding.providerConfig,
        operation,
      );
      return operation ? await operation.wait(continuation) : await continuation;
    } catch (error) {
      this.restoreSessionAfterContinueFailure(session);
      throw error;
    } finally {
      if (operation && this.startupOperations.get(session.id) === operation) {
        this.startupOperations.delete(session.id);
      }
      release();
      operation?.finish();
    }
  }

  private restoreSessionAfterContinueFailure(previousSession: RemoteSession): void {
    const currentSession = this.getSessionById(previousSession.id);
    if (
      !currentSession ||
      currentSession.status !== "starting" ||
      currentSession.activeTurnId
    ) {
      return;
    }

    const restoredSession = this.sessionStore.updateSession(
      previousSession.id,
      (existingSession) => ({
        ...existingSession,
        status: previousSession.status,
        activeTurnId: previousSession.activeTurnId,
        finishedAt: previousSession.finishedAt,
        lastTurnStartedAt: previousSession.lastTurnStartedAt,
        lastTurnFinishedAt: previousSession.lastTurnFinishedAt,
        lastUpdatedAt: nowIso(),
      }),
    );
    if (restoredSession) {
      this.emitSessionStatus(restoredSession);
    }
  }

  private ensureSessionProviderBinding(session: RemoteSession): {
    session: RemoteSession;
    providerConfig?: StoredProviderConfig;
  } {
    if (!this.sessionProviderResolver) {
      return { session };
    }
    const expectedProvider = session.provider ?? "codex";
    if ((expectedProvider === "antigravity" || expectedProvider === "deveco-code") && !session.providerConfigId?.trim()) {
      throw new Error("session_provider_config_missing");
    }
    const resolved = this.sessionProviderResolver.resolveForExistingSession({
      provider: expectedProvider,
      providerConfigId: session.providerConfigId,
    });
    if (resolved.sessionProvider !== expectedProvider) {
      throw new Error("session_provider_type_mismatch");
    }
    const nextSession = applySessionProviderBinding(session, resolved, true);
    if (nextSession === session) {
      return { session, providerConfig: resolved.config };
    }
    const boundSession = this.sessionStore.updateSession(
      session.id,
      (current) => applySessionProviderBinding(current, resolved, true),
    ) ?? session;
    return { session: boundSession, providerConfig: resolved.config };
  }

  private isRemoteDeepSeekSession(session: RemoteSession): boolean {
    if (session.provider !== "deepseek-harness") {
      return false;
    }
    if (session.canResume === true && session.providerSessionId?.trim()) {
      return true;
    }
    if (!this.sessionProviderResolver) {
      return false;
    }

    try {
      const resolved = this.sessionProviderResolver.resolveForExistingSession({
        provider: "deepseek-harness",
        providerConfigId: session.providerConfigId,
      });
      return isRemoteDeepSeekProviderConfig(resolved.config);
    } catch {
      return false;
    }
  }

  private backfillPersistedSessionProviderBindings(): void {
    const resolver = this.sessionProviderResolver;
    if (!resolver) {
      return;
    }

    const fallbackByProvider = new Map<
      NonNullable<RemoteSession["provider"]>,
      ResolvedSessionProvider | null
    >();
    const resolveFallback = (
      provider: NonNullable<RemoteSession["provider"]>,
    ): ResolvedSessionProvider | undefined => {
      if (fallbackByProvider.has(provider)) {
        return fallbackByProvider.get(provider) ?? undefined;
      }
      try {
        const resolved = resolver.resolveForExistingSession({ provider });
        fallbackByProvider.set(provider, resolved);
        return resolved;
      } catch {
        fallbackByProvider.set(provider, null);
        return undefined;
      }
    };

    const updated = this.sessionStore.updateSessions((session) => {
      const expectedProvider = session.provider ?? "codex";
      const providerConfigId = session.providerConfigId?.trim();
      let resolved: ResolvedSessionProvider | undefined;

      if (providerConfigId) {
        try {
          resolved = resolver.resolveBound(providerConfigId);
        } catch {
          // 孤儿绑定也要原样保留；更换 Provider 必须由用户明确选择。
          return undefined;
        }
      } else {
        if (expectedProvider === "antigravity" || expectedProvider === "deveco-code") return undefined;
        if (session.canResume === false && session.args.includes("history/import")) return undefined;
        resolved = resolveFallback(expectedProvider);
      }

      if (!resolved || resolved.sessionProvider !== expectedProvider) {
        return undefined;
      }
      const nextSession = applySessionProviderBinding(session, resolved, false);
      return nextSession === session ? undefined : nextSession;
    });

    if (updated.length > 0) {
      console.info(
        `[gateway] 已补全 ${updated.length} 个历史会话的 Provider 绑定`,
      );
    }
  }

  private async continueSessionLocked(
    session: RemoteSession,
    input: ContinueSessionRequest,
    providerConfig?: StoredProviderConfig,
    operation?: SessionStartupOperation,
  ): Promise<RemoteSession | undefined> {
    if (session.provider === "antigravity") {
      if (!this.antigravitySessions || providerConfig?.type !== "antigravity") {
        throw new Error("Antigravity CLI 会话配置不可用");
      }
      return this.antigravitySessions.continue(session, input, () => this.checkAntigravityBinding(providerConfig.id));
    }
    if (session.provider === "deveco-code") {
      if (!this.devecoCodeSessions || providerConfig?.type !== "deveco-code") {
        throw new Error("DevEco Code 会话配置不可用");
      }
      return this.devecoCodeSessions.continue(session, input, () => this.checkDevecoCodeBinding(providerConfig.id));
    }
    if (sessionTypeOf(session) === "assistant" && providerConfig?.type === "openai-compatible") {
      if (input.skillName || input.workspaceFileRefs?.length || input.runtimeConfig?.permissionMode) {
        throw new Error("普通对话不支持编程工具、工作区引用或权限设置");
      }
      const runtime = mergeRuntimeConfig(session, input.runtimeConfig);
      runtime.reasoningEffort = await resolveSupportedReasoningEffort(this.runtimeModelCapabilities,
        "codex", runtime.model, runtime.reasoningEffort, true, providerConfig.id, false);
      await assertServiceTierSupported(this.runtimeModelCapabilities, "codex", runtime.model, runtime.serviceTier, providerConfig.id);
      return this.assistantApi.start({ ...session, modelOverride: runtime.model,
        reasoningEffort: runtime.reasoningEffort, serviceTier: runtime.serviceTier ?? undefined,
        scheduleToolsEnabled: input.scheduleToolsEnabled ?? session.scheduleToolsEnabled,
      }, providerConfig, input.prompt, input.attachments, input.clientUserMessageId);
    }
    if (session.provider === "claude-code") {
      if (input.skillName) {
        throw new Error("Claude Code 会话不支持 Codex Skill");
      }
      return this.continueClaudeSession(
        session,
        input.prompt,
        input.attachments ?? [],
        input.workspaceFileRefs ?? [],
        input.runtimeConfig,
        providerConfig?.type === "claude-code" ? providerConfig : undefined,
      );
    }

    if (session.provider === "deepseek-harness") {
      return this.continueDeepSeekHarnessSession(
        session,
        input,
        providerConfig?.type === "deepseek-harness"
          ? providerConfig
          : undefined,
      );
    }

    if (session.provider === "pi-agent") {
      if (!this.piAgentClient || !session.providerSessionId || !providerConfig || providerConfig.type !== "pi-agent") {
        throw new Error("PI Agent 会话配置不可用");
      }
      if (input.skillName || input.runtimeConfig?.permissionMode) {
        throw new Error("PI Agent 暂不支持 Skill 或单轮权限覆盖");
      }
      if (!await this.piAgentClient.canResume(session.id, session.providerSessionId, providerConfig.id, session.workspacePath)) {
        throw new Error("PI Agent 会话上下文不可恢复，请新建会话");
      }
      const runtime = mergeRuntimeConfig(session, input.runtimeConfig);
      runtime.reasoningEffort = await resolveSupportedReasoningEffort(this.runtimeModelCapabilities,
        "pi-agent", runtime.model, runtime.reasoningEffort, true, providerConfig.id, false);
      const preparing = this.sessionStore.updateSession(session.id, current => ({ ...current,
        status: "starting", activeTurnId: undefined, finishedAt: undefined,
        lastTurnStartedAt: nowIso(), lastTurnFinishedAt: undefined, lastUpdatedAt: nowIso(),
        latestPrompt: normalizeLatestPrompt(input.prompt),
        // 校验/启动await期间用户可能保存了下一轮配置；不能用本轮旧快照覆盖新值。
        ...(current.modelOverride === session.modelOverride && current.reasoningEffort === session.reasoningEffort
          ? { modelOverride: runtime.model, reasoningEffort: runtime.reasoningEffort } : {}),
      }));
      this.emitSessionUserInput(session.id, input.prompt, input.attachments, input.workspaceFileRefs, input.clientUserMessageId);
      if (preparing) this.emitSessionStatus(preparing);
      return this.executePiTurn({ sessionId: session.id, workspacePath: session.workspacePath,
        prompt: input.prompt, attachments: input.attachments, workspaceFileRefs: input.workspaceFileRefs,
        providerSessionId: session.providerSessionId, providerConfig,
        model: runtime.model, reasoningEffort: runtime.reasoningEffort });
    }

    if (session.provider !== undefined && session.provider !== "codex") {
      throw new SessionActionUnavailableError(
        "session_provider_unsupported",
        "当前会话使用了 Gateway 无法识别的 Provider",
        session.id,
      );
    }

    const sessionType = sessionTypeOf(session);
    if (sessionType === "assistant") {
      if (input.skillName) {
        throw new Error("assistant_skill_unsupported");
      }
      if ((input.workspaceFileRefs?.length ?? 0) > 0) {
        throw new Error("assistant_workspace_reference_unsupported");
      }
      if (input.runtimeConfig?.permissionMode) {
        throw new Error("assistant_permission_fixed");
      }
      if ((input.attachments ?? []).some((attachment) => attachment.kind !== "image")) {
        throw new Error("assistant_attachment_type_unsupported");
      }
    }

    const freshHandoff = session.handoffPending === true && !session.providerSessionId;
    let providerSessionId = freshHandoff ? "" : getProviderSessionId(session);
    const previousProviderSessionId = providerSessionId;
    const runtimeConfig = mergeRuntimeConfig(session, input.runtimeConfig);
    runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
      this.runtimeModelCapabilities,
      "codex",
      runtimeConfig.model ?? session.modelLabel,
      runtimeConfig.reasoningEffort,
      input.runtimeConfig?.reasoningEffort !== undefined,
      session.providerConfigId,
      sessionType !== "assistant",
    );
    operation?.assertActive();
    const boundModelProvider = codexProviderName(providerConfig);
    const executionContext = await this.resolveCodexExecutionContext({
      sessionType,
      providerConfigId: session.providerConfigId,
      sessionId: session.id,
      workspacePath: session.workspacePath,
      permissionMode: runtimeConfig.permissionMode,
      prompt: input.prompt,
      scheduleToolsEnabled: session.scheduleToolsEnabled !== false
        && input.scheduleToolsEnabled !== false,
    });
    operation?.assertActive();
    const workspacePath = executionContext.workspacePath;
    const explicitSkill = input.skillName
      ? await this.requireSkillResolver().resolveEnabledSkill(
          workspacePath,
          input.skillName,
          session.providerConfigId,
        )
      : undefined;
    const scheduleToolsEnabled = Boolean(this.scheduleToolPolicy)
      && session.scheduleToolsEnabled !== false
      && input.scheduleToolsEnabled !== false;
    const skill = explicitSkill ?? (
      scheduleToolsEnabled
        ? resolveRcodingScheduleSkill(sessionType, input.prompt)
        : undefined
    );
    await assertServiceTierSupported(
      this.runtimeModelCapabilities,
      "codex",
      runtimeConfig.model ?? session.modelLabel,
      runtimeConfig.serviceTier,
      session.providerConfigId,
    );
    operation?.assertActive();
    const memoryMode = session.memoryMode
      ?? await this.resolveDefaultSessionMemoryMode(session.providerConfigId);
    operation?.assertActive();
    let bridgeReplay: ImportedSessionReplay | undefined;
    let bridgeModelLabel: string | undefined;
    let bridgeModelProvider: string | undefined;
    const threadOptions: CodexThreadOptions = {
      providerConfigId: session.providerConfigId,
      cwd: workspacePath,
      ...executionContext.threadPermissionOptions,
      model: runtimeConfig.model,
      modelProvider: boundModelProvider,
      serviceTier: runtimeConfig.serviceTier,
    };
    let resumedThreadActive = false;
    try {
      const resumeResponse = freshHandoff ? await this.appServerClient.startThread(threadOptions,
        operation ? { signal: operation.controller.signal } : undefined) : await this.appServerClient.resumeThread(
        providerSessionId,
        threadOptions,
        operation ? { signal: operation.controller.signal } : undefined,
      );
      operation?.assertActive();
      if (freshHandoff) {
        providerSessionId = resumeResponse.thread?.id ?? "";
        const owner = this.threadToSessionId.get(providerSessionId);
        if (!providerSessionId || (owner && owner !== session.id)) throw new Error("未能创建独立的目标线程");
        this.threadToSessionId.set(providerSessionId, session.id);
        this.sessionStore.updateSession(session.id, current => ({ ...current, providerSessionId }));
      }
      resumedThreadActive = (resumeResponse?.thread?.status as { type?: string } | undefined)?.type === "active";
      const expectedAssistantProfile =
        executionContext.assistantPolicy?.permissionProfile;
      if (
        sessionType === "assistant"
        && expectedAssistantProfile
        && activePermissionProfileId(resumeResponse)
          !== expectedAssistantProfile
      ) {
        // Codex 0.147 会恢复线程原有的活动权限，而不会应用 resume 请求中的
        // 自定义 profile。仅在档位变化时分叉，既保持历史连续性，也避免每轮复制。
        const forkResponse = await this.appServerClient.forkThread(
          providerSessionId,
          threadOptions,
          operation ? { signal: operation.controller.signal } : undefined,
        );
        operation?.assertActive();
        const forkedProviderSessionId = forkResponse.thread?.id?.trim();
        if (
          !forkedProviderSessionId
          || forkedProviderSessionId === providerSessionId
          || activePermissionProfileId(forkResponse)
            !== expectedAssistantProfile
        ) {
          throw new Error("assistant_permission_profile_mismatch");
        }
        providerSessionId = forkedProviderSessionId;
        bridgeModelLabel = runtimeConfig.model ?? forkResponse.model;
        bridgeModelProvider = forkResponse.modelProvider;
        this.threadToSessionId.set(providerSessionId, session.id);
      }
    } catch (error) {
      operation?.assertActive();
      // 暂态传输失败不代表线程丢失，禁止触发全历史回放和新线程桥接。
      if (freshHandoff) throw error;
      if (error instanceof CodexAppServerTransientError) throw error;
      if (error instanceof Error && /^codex_(?:thread_provider|archive_)/.test(error.message)) throw error;
      const fullBridgeReplay = await this.importService.loadReplayByThreadId(
        providerSessionId,
      );
      operation?.assertActive();
      bridgeReplay = fullBridgeReplay
        ? {
            ...fullBridgeReplay,
            events: trimReplayEventsToRecentRounds(
              fullBridgeReplay.events,
              5,
            ),
          }
        : undefined;
      if (bridgeReplay?.workspacePath) {
        try {
          const threadResponse = typeof this.appServerClient.startThread === "function"
            ? await this.appServerClient.startThread(threadOptions)
            : await this.appServerClient.request<ThreadStartResponse>(
                "thread/start",
                { ...threadOptions, ephemeral: false },
              );
          operation?.assertActive();
          providerSessionId = threadResponse.thread?.id ?? "";
          if (!providerSessionId) {
            throw new Error("Codex app-server 未返回 thread id");
          }
          if (
            sessionType === "assistant"
            && executionContext.assistantPolicy
            && activePermissionProfileId(threadResponse)
              !== executionContext.assistantPolicy.permissionProfile
          ) {
            throw new Error("assistant_permission_profile_mismatch");
          }
          bridgeModelLabel = runtimeConfig.model ?? threadResponse.model;
          bridgeModelProvider = threadResponse.modelProvider;
          this.threadToSessionId.set(providerSessionId, session.id);
        } catch (bridgeError) {
          operation?.assertActive();
          const failedSession = this.sessionStore.updateSession(
            session.id,
            (existingSession) => ({
              ...existingSession,
              status: session.status,
              activeTurnId: session.activeTurnId,
              canResume: false,
              resumeStatus: "resume-failed",
              resumeFailureReason: compactErrorMessage(bridgeError),
              finishedAt: session.finishedAt,
              lastTurnStartedAt: session.lastTurnStartedAt,
              lastTurnFinishedAt: session.lastTurnFinishedAt,
              lastUpdatedAt: nowIso(),
            }),
          );
          if (failedSession) {
            this.emitSessionStatus(failedSession);
          }
          return failedSession;
        }
      } else {
        const failedSession = this.sessionStore.updateSession(
          session.id,
          (existingSession) => ({
            ...existingSession,
            status: session.status,
            activeTurnId: session.activeTurnId,
            canResume: false,
            resumeStatus: "resume-failed",
            resumeFailureReason: compactErrorMessage(error),
            finishedAt: session.finishedAt,
            lastTurnStartedAt: session.lastTurnStartedAt,
            lastTurnFinishedAt: session.lastTurnFinishedAt,
            lastUpdatedAt: nowIso(),
          }),
        );
        if (failedSession) {
          this.emitSessionStatus(failedSession);
        }
        return failedSession;
      }
    }

    operation?.assertActive();
    if (resumedThreadActive && providerSessionId === previousProviderSessionId) {
      const activeTurn = await this.appServerClient.readActiveTurn(
        providerSessionId, operation ? { signal: operation.controller.signal } : undefined,
      );
      operation?.assertActive();
      if (activeTurn) {
        const activeSession = this.sessionStore.updateSession(session.id, (current) =>
          markCodexTurnStarted(current, activeTurn.id, activeTurn.startedAt, nowIso()),
        );
        if (activeSession) this.emitSessionStatus(activeSession);
      }
      throw new SessionBusyError(session.id, "active_session");
    }
    const attachments = input.attachments ?? [];
    const workspaceFileRefs = input.workspaceFileRefs ?? [];
    const latestPrompt = normalizeLatestPrompt(input.prompt);
    let providerPrompt = appendAttachmentPrompt(input.prompt, attachments);
    if (session.handoffPending) providerPrompt = await this.handoffs.firstPrompt(session, providerPrompt);
    if (sessionType === "development") {
      providerPrompt = await appendWorkspaceFileReferencePrompt(
        providerPrompt,
        workspacePath,
        workspaceFileRefs,
      );
    }
    if (bridgeReplay && providerSessionId !== previousProviderSessionId) {
      providerPrompt = buildBridgePrompt(bridgeReplay, providerPrompt);
    }
    operation?.assertActive();
    // 清除继承设置仍属于准备阶段，失败或取消不能误判成已发送 turn/start。
    if (!runtimeConfig.reasoningEffort && this.appServerClient.updateThreadSettings) {
      await this.appServerClient.updateThreadSettings(
        providerSessionId,
        { reasoningEffort: null },
        operation ? { signal: operation.controller.signal } : undefined,
      );
      operation?.assertActive();
    }
    await this.applyMemoryModeBestEffort(
      providerSessionId, memoryMode, operation?.controller.signal,
    );
    operation?.assertActive();
    const generatedImageSnapshot = this.generatedImageCollector.snapshot();
    const generatedImageArchiveCursor =
      await this.captureGeneratedImageArchiveCursor(providerSessionId);
    if (previousProviderSessionId && providerSessionId !== previousProviderSessionId) await this.resetMemoryContext(session);
    const memoryContext = memoryTurnContext(session, input.prompt, "codex", input.clientUserMessageId);
    const preparedMemory = await prepareGatewayMemory(this.gatewayMemory, memoryContext);
    operation?.assertActive();
    operation?.beginTurn();
    let activeTurnId: string | undefined;
    try {
      activeTurnId = await this.appServerClient.startTurn({
        threadId: providerSessionId,
        clientUserMessageId: input.clientUserMessageId,
        prompt: providerPrompt,
        gatewayMemoryReference: gatewayMemoryReference(preparedMemory),
        attachments,
        cwd: workspacePath,
        ...executionContext.turnPermissionOptions,
        model: runtimeConfig.model,
        reasoningEffort: runtimeConfig.reasoningEffort,
        serviceTier: runtimeConfig.serviceTier,
        skill,
      });
    } catch (error) {
      // 已发送但未确认的启动不能恢复为可重试终态，避免重复执行用户任务。
      const current = this.getSessionById(session.id);
      if (
        error instanceof CodexAppServerTransientError && error.requestSent
        && current?.status === "starting"
      ) {
        const unconfirmed = this.sessionStore.updateSession(session.id, (existing) => ({
          ...existing, status: "running", providerSessionId,
          ...(session.handoffPending ? { handoffPending: false } : {}),
          finishedAt: undefined, lastUpdatedAt: nowIso(),
        }));
        if (unconfirmed) this.emitSessionStatus(unconfirmed);
      }
      if (operation?.cancellationRequested && this.getSessionById(session.id)?.activeTurnId) {
        await this.cancelStartedCodexTurn(session.id, providerSessionId);
      }
      throw error;
    }
    // ACK 已到达，即使用户此时停止，本次原文中的明确纠正仍是已送达证据。
    if (session.handoffPending) this.sessionStore.updateSession(session.id, current => ({ ...current, handoffPending: false }));
    this.emitSessionUserInput(session.id, input.prompt, attachments, workspaceFileRefs, input.clientUserMessageId);
    if (operation?.cancellationRequested) {
      await this.recordMemoryDelivery(memoryContext, preparedMemory, activeTurnId);
      await this.cancelStartedCodexTurn(session.id, providerSessionId, activeTurnId);
      throw new CodexAppServerTransientError("cancelled", "会话启动已取消");
    }
    this.rememberGeneratedImageSnapshot(
      session.id,
      activeTurnId,
      generatedImageSnapshot,
    );
    this.rememberGeneratedImageArchiveCursor(
      session.id,
      activeTurnId,
      generatedImageArchiveCursor,
    );

    const runningSession = this.sessionStore.updateSession(
      session.id,
      (existingSession) => ({
        ...existingSession,
        workspacePath: sessionType === "assistant" ? "" : workspacePath,
        providerSessionId,
        pastProviderSessionIds: mergePastProviderSessionIds(
          existingSession.pastProviderSessionIds,
          previousProviderSessionId,
          providerSessionId,
        ),
        title: latestPrompt ?? existingSession.title,
        status: "running",
        activeTurnId,
        latestPrompt: latestPrompt ?? existingSession.latestPrompt,
        canResume: true,
        resumeStatus: "resumable",
        resumeFailureReason: undefined,
        modelOverride: runtimeConfig.model,
        modelLabel:
          bridgeModelLabel ?? runtimeConfig.model ?? existingSession.modelLabel,
        modelProvider:
          boundModelProvider
          ?? bridgeModelProvider
          ?? existingSession.modelProvider,
        reasoningEffort: runtimeConfig.reasoningEffort,
        serviceTier: runtimeConfig.serviceTier ?? undefined,
        permissionMode: executionContext.permissionMode,
        scheduleToolsEnabled: existingSession.scheduleToolsEnabled !== false
          && input.scheduleToolsEnabled !== false,
        memoryMode,
        finishedAt: undefined,
        lastTurnStartedAt: nowIso(),
        lastUpdatedAt: nowIso(),
      }),
    );

    if (runningSession) {
      this.emitSessionStatus(runningSession);
      void this.refreshSessionModelMetadata(runningSession.id);
      await this.recordMemoryDelivery(memoryContext, preparedMemory, activeTurnId);
      return this.getSessionById(session.id) ?? runningSession;
    }

    return this.getSessionById(session.id);
  }

  private requireSkillResolver(): CodexSkillResolver {
    if (!this.skillResolver) {
      throw new Error("当前 Gateway 未启用 Codex Skill 能力");
    }
    return this.skillResolver;
  }

  private async recordMemoryDelivery(context: MemoryTurnContext, prepared: PreparedMemory | undefined,
    turnId: string | undefined): Promise<void> {
    if (!this.gatewayMemory || !prepared) return;
    const current = this.getSessionById(context.sessionId);
    if (!current || current.memoryMode === "disabled") return;
    try { await this.historyStore.flush(context.sessionId); }
    catch { console.warn("[gateway-memory] history_flush_failed"); return; }
    if (this.getSessionById(context.sessionId)?.memoryMode === "disabled") return;
    await deliverGatewayMemory(this.gatewayMemory, { ...context, turnId: turnId ?? context.sourceId,
      structuredAnswer: this.deliveringStructuredAnswers.has(context.sourceId) }, prepared);
  }

  private async resetMemoryContext(session: RemoteSession, preserveReferences = false): Promise<void> {
    if (!this.gatewayMemory?.resetContext || session.memoryMode === "disabled") return;
    try { await this.gatewayMemory.resetContext(session.id, preserveReferences); }
    catch { console.warn("[gateway-memory] context_reset_failed"); }
  }

  private async resolveDefaultSessionMemoryMode(providerId?: string): Promise<SessionMemoryMode> {
    try {
      // Gateway 统一记忆独立于原生 Codex 功能支持，不能被原生关闭状态挡住新会话。
      if (await this.gatewayMemory?.isEnabled?.()) return "enabled";
    } catch {
      console.warn("[gateway-memory] default_mode_read_failed");
    }
    if (!this.memorySettingsReader) {
      return "disabled";
    }

    try {
      const settings = await this.memorySettingsReader.getSettings(providerId);
      return settings.supported && settings.enabled ? "enabled" : "disabled";
    } catch (error) {
      console.warn(
        `[gateway] 读取空间记忆配置失败，新会话已降级为关闭记忆：${compactErrorMessage(error)}`,
      );
      return "disabled";
    }
  }

  private async applyMemoryModeBestEffort(
    threadId: string,
    mode: SessionMemoryMode,
    signal?: AbortSignal,
  ): Promise<void> {
    if (typeof this.appServerClient.setThreadMemoryMode !== "function") {
      return;
    }
    if (this.appliedMemoryModesByThreadId.get(threadId) === mode) {
      return;
    }

    try {
      await this.appServerClient.setThreadMemoryMode(threadId, mode, { signal });
      this.appliedMemoryModesByThreadId.set(threadId, mode);
    } catch (error) {
      // Memory 是附加能力，应用默认值失败不能阻断会话主流程。
      console.warn(
        `[gateway] Codex 会话 ${threadId} 应用记忆模式失败：${compactErrorMessage(error)}`,
      );
    }
  }

  private async enqueueMemoryModeMutation<T>(
    sessionId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.memoryModeMutationQueues.get(sessionId)
      ?? Promise.resolve();
    const current = previous.then(operation, operation);
    const tail = current.then(
      () => undefined,
      () => undefined,
    );
    this.memoryModeMutationQueues.set(sessionId, tail);

    try {
      return await current;
    } finally {
      if (this.memoryModeMutationQueues.get(sessionId) === tail) {
        this.memoryModeMutationQueues.delete(sessionId);
      }
    }
  }

  private async enqueueRuntimeConfigMutation<T>(
    sessionId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.runtimeConfigMutationQueues.get(sessionId)
      ?? Promise.resolve();
    const current = previous.then(operation, operation);
    const tail = current.then(
      () => undefined,
      () => undefined,
    );
    this.runtimeConfigMutationQueues.set(sessionId, tail);

    try {
      return await current;
    } finally {
      if (this.runtimeConfigMutationQueues.get(sessionId) === tail) {
        this.runtimeConfigMutationQueues.delete(sessionId);
      }
    }
  }

  private async cancelStartedCodexTurn(
    sessionId: string,
    threadId: string,
    confirmedTurnId?: string,
  ): Promise<void> {
    const session = this.getSessionById(sessionId);
    const turnId = confirmedTurnId ?? session?.activeTurnId;
    if (!turnId) {
      throw new CodexAppServerTransientError(
        "disconnected", "尚未确认活动轮次，请稍后检查会话状态",
      );
    }
    try {
      await this.appServerClient.interruptTurn(threadId, turnId);
    } catch (error) {
      if (!isMissingActiveTurnError(error)) throw error;
    }
    const current = this.getSessionById(sessionId);
    if (!current || isTerminalSessionStatus(current.status)) return;
    const finishedAt = nowIso();
    const cancelled = this.sessionStore.updateSession(sessionId, (existing) => ({
      ...existing, status: "cancelled", activeTurnId: undefined,
      canResume: true, resumeStatus: "resumable",
      finishedAt, lastTurnFinishedAt: finishedAt, lastUpdatedAt: finishedAt,
    }));
    if (cancelled) {
      this.emitSessionStatus(cancelled);
      this.emitSessionFinished(cancelled, 1);
    }
  }

  async interruptSession(
    sessionId: string,
  ): Promise<RemoteSession | undefined> {
    const session = this.getSessionById(sessionId);
    if (!session) {
      return undefined;
    }
    if (isAssistantApiSession(session)) return this.assistantApi.interrupt(sessionId);

    const startup = this.startupOperations.get(sessionId);
    if (startup) {
      startup.cancel();
      await startup.finished;
      const remaining = this.getSessionById(sessionId);
      if (remaining && isActiveSessionStatus(remaining.status)) {
        // 启动确认丢失时仍需核对真实轮次，停止按钮不能静默返回“仍在运行”。
        return await this.interruptSession(sessionId);
      }
      return this.getSessionById(sessionId);
    }
    if (!isActiveSessionStatus(session.status)) {
      throw new SessionActionUnavailableError(
        "session_interrupt_unavailable",
        "当前会话没有正在执行或等待处理的任务，无法中断",
        session.id,
      );
    }

    requireProviderSessionAction(session, "interrupt");

    if (session.provider === "antigravity") {
      if (!this.antigravitySessions) throw new Error("Antigravity CLI 未启用");
      return this.antigravitySessions.interrupt(session.id);
    }

    if (session.provider === "deveco-code") {
      if (!this.devecoCodeSessions) throw new Error("DevEco Code 未启用");
      return this.devecoCodeSessions.interrupt(session.id);
    }

    if (session.provider === "claude-code") {
      if (!this.claudeCodeClient) {
        throw new Error("Claude Code provider 未启用");
      }

      try {
        await this.claudeCodeClient.interruptSession(session.id);
      } catch (error) {
        const recoveredSession = this.sessionStore.updateSession(
          session.id,
          (existingSession) => ({
            ...existingSession,
            status: "failed",
            activeTurnId: undefined,
            canResume: true,
            resumeStatus: "resumable",
            finishedAt: existingSession.finishedAt ?? nowIso(),
            lastTurnFinishedAt: existingSession.lastTurnFinishedAt ?? nowIso(),
            lastUpdatedAt: nowIso(),
          }),
        );
        if (recoveredSession) {
          this.emitSessionStatus(recoveredSession);
          this.emitSessionFinished(recoveredSession, 1);
          return recoveredSession;
        }
        throw error;
      }

      return this.sessionStore.updateSession(session.id, (existingSession) => ({
        ...existingSession,
        lastUpdatedAt: nowIso(),
      }));
    }

    if (session.provider === "deepseek-harness") {
      if (!this.deepseekHarnessClient) {
        throw new Error("DeepSeek Harness provider 未启用");
      }

      await this.deepseekHarnessClient.interruptSession(session.id);
      return this.sessionStore.updateSession(session.id, (existingSession) => ({
        ...existingSession,
        lastUpdatedAt: nowIso(),
      }));
    }

    if (session.provider === "pi-agent") {
      if (!this.piAgentClient) {
        throw new Error("PI Agent provider 未启用");
      }

      await this.piAgentClient.interruptSession(session.id);
      return this.sessionStore.updateSession(session.id, (existingSession) => ({
        ...existingSession,
        lastUpdatedAt: nowIso(),
      }));
    }

    if (session.provider !== undefined && session.provider !== "codex") {
      throw new SessionActionUnavailableError(
        "session_provider_unsupported",
        "当前会话使用了 Gateway 无法识别的 Provider",
        session.id,
      );
    }

    let activeTurnId = session.activeTurnId;
    if (!activeTurnId) {
      // 启动回包可能丢失；只查询最近轮次元数据，不读取或重放用户历史。
      activeTurnId = await this.appServerClient.readActiveTurnId(getProviderSessionId(session));
      if (!activeTurnId) {
        const finishedAt = nowIso();
        const recovered = this.sessionStore.updateSession(session.id, (existing) => ({
          ...existing, status: "failed", activeTurnId: undefined,
          canResume: true, resumeStatus: "resumable",
          finishedAt, lastTurnFinishedAt: finishedAt, lastUpdatedAt: finishedAt,
        }));
        if (recovered) {
          this.emitSessionStatus(recovered);
          this.emitSessionFinished(recovered, 1);
        }
        return recovered;
      }
      this.sessionStore.updateSession(session.id, (existing) => ({
        ...existing, activeTurnId, lastUpdatedAt: nowIso(),
      }));
    }

    try {
      await this.appServerClient.interruptTurn(
        getProviderSessionId(session),
        activeTurnId,
      );
    } catch (error) {
      if (!isMissingActiveTurnError(error)) {
        throw error;
      }

      // app-server 被外部清理或重建后，Gateway 可能仍保留旧活动轮次。
      // 此时底层任务已经不存在，应收敛本地状态，避免 App 永久显示运行中。
      const finishedAt = nowIso();
      const recoveredSession = this.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          status: "failed",
          activeTurnId: undefined,
          canResume: true,
          resumeStatus: "resumable",
          finishedAt: existingSession.finishedAt ?? finishedAt,
          lastTurnFinishedAt:
            existingSession.lastTurnFinishedAt ?? finishedAt,
          lastUpdatedAt: finishedAt,
        }),
      );
      if (recoveredSession) {
        this.emitSessionStatus(recoveredSession);
        this.emitSessionFinished(recoveredSession, 1);
        return recoveredSession;
      }

      throw error;
    }

    return this.sessionStore.updateSession(session.id, (existingSession) => ({
      ...existingSession,
      lastUpdatedAt: nowIso(),
    }));
  }

  async steerSession(
    input: SteerSessionRequest,
  ): Promise<RemoteSession | undefined> {
    const session = this.getSessionById(input.sessionId);
    if (!session) {
      return undefined;
    }

    if (isAssistantApiSession(session)) {
      throw new SessionActionUnavailableError("session_steer_unavailable",
        "请先停止当前回复，再发送新消息", session.id);
    }

    requireProviderSessionAction(session, "steer");

    if (!session.activeTurnId) {
      throw new Error("当前没有可插话的活动轮次");
    }

    if (session.status !== "running") {
      throw new SessionActionUnavailableError(
        "session_steer_unavailable",
        "当前会话不在执行中，暂时不能插话",
        session.id,
      );
    }

    const attachments = input.attachments ?? [];
    const workspaceFileRefs = input.workspaceFileRefs ?? [];
    const sessionType = sessionTypeOf(session);
    if (sessionType === "assistant") {
      if (workspaceFileRefs.length > 0) {
        throw new Error("assistant_workspace_reference_unsupported");
      }
      if (attachments.some((attachment) => attachment.kind !== "image")) {
        throw new Error("assistant_attachment_type_unsupported");
      }
    }
    const latestPrompt = normalizeLatestPrompt(input.prompt);
    let providerPrompt = session.provider === 'pi-agent' ? input.prompt : appendAttachmentPrompt(input.prompt, attachments);
    if (sessionType === "development" && session.provider !== 'pi-agent') {
      providerPrompt = await appendWorkspaceFileReferencePrompt(
        providerPrompt,
        session.workspacePath,
        workspaceFileRefs,
      );
    }
    if (session.provider === "pi-agent") {
      if (!this.piAgentClient) throw new Error("PI Agent 未启用");
      const memoryContext = memoryTurnContext(session, input.prompt, "pi-agent", input.clientUserMessageId);
      const preparedMemory = await prepareGatewayMemory(this.gatewayMemory, memoryContext);
      try {
        await this.piAgentClient.steerSession(session.id, appendGatewayMemory(providerPrompt, preparedMemory),
          input.clientUserMessageId, input.deliveryMode ?? "steer", { attachments, workspaceFileRefs });
      } catch (error) {
        throw new SessionActionUnavailableError("session_steer_unavailable",
          error instanceof Error ? error.message : "当前会话暂不可插话", session.id);
      }
      this.emitSessionUserInput(session.id, input.prompt, attachments, workspaceFileRefs, input.clientUserMessageId);
      await this.recordMemoryDelivery(memoryContext, preparedMemory, session.activeTurnId);
      // await 期间可能已经结束；只更新提示和时间，不能把终态回写为 running。
      return this.sessionStore.updateSession(session.id, current => ({ ...current,
        latestPrompt: latestPrompt ?? current.latestPrompt, lastUpdatedAt: nowIso(),
      }));
    }
    if (input.deliveryMode === "followUp") throw new Error("此 Provider 不支持排队输入");
    if (session.provider === "claude-code") {
      return this.steerClaudeSession(
        session,
        input.prompt,
        providerPrompt,
        attachments,
        workspaceFileRefs,
      );
    }
    if (session.provider === "antigravity") {
      return this.steerAntigravitySession(
        session,
        input.prompt,
        providerPrompt,
        attachments,
        workspaceFileRefs,
        input.clientUserMessageId,
      );
    }
    if (session.provider === "deveco-code") {
      return this.steerDevecoCodeSession(
        session,
        input.prompt,
        providerPrompt,
        attachments,
        workspaceFileRefs,
        input.clientUserMessageId,
      );
    }
    const generatedImageSnapshot = this.generatedImageCollector.snapshot();
    const generatedImageArchiveCursor =
      await this.captureGeneratedImageArchiveCursor(
        getProviderSessionId(session),
      );
    const memoryContext = memoryTurnContext(session, input.prompt, "codex", input.clientUserMessageId);
    const preparedMemory = await prepareGatewayMemory(this.gatewayMemory, memoryContext);
    const nextTurnId = await this.appServerClient.steerTurn(
      getProviderSessionId(session),
      session.activeTurnId,
      providerPrompt,
      attachments,
      input.clientUserMessageId,
      gatewayMemoryReference(preparedMemory),
    );
    this.rememberGeneratedImageSnapshot(
      session.id,
      nextTurnId ?? session.activeTurnId,
      generatedImageSnapshot,
    );
    this.rememberGeneratedImageArchiveCursor(
      session.id,
      nextTurnId ?? session.activeTurnId,
      generatedImageArchiveCursor,
    );
    this.emitSessionUserInput(
      session.id,
      input.prompt,
      attachments,
      workspaceFileRefs,
      input.clientUserMessageId,
    );

    this.sessionStore.updateSession(session.id, (existingSession) => ({
      ...existingSession,
      title: latestPrompt ?? existingSession.title,
      status: "running",
      activeTurnId: nextTurnId ?? existingSession.activeTurnId,
      latestPrompt: latestPrompt ?? existingSession.latestPrompt,
      lastUpdatedAt: nowIso(),
    }));
    await this.recordMemoryDelivery(memoryContext, preparedMemory, nextTurnId ?? session.activeTurnId);
    return this.getSessionById(session.id);
  }

  /**
   * Claude Code 插话：消息写入当前轮次的长驻 SDK 进程，不新建轮次，activeTurnId 保持不变。
   * 轮次已在收尾（输入已关闭）时返回 session_steer_unavailable，客户端可改为继续对话。
   */
  private async steerClaudeSession(
    session: RemoteSession,
    prompt: string,
    providerPrompt: string,
    attachments: SessionAttachment[],
    workspaceFileRefs: WorkspaceFileReference[],
  ): Promise<RemoteSession | undefined> {
    if (!this.claudeCodeClient) {
      throw new Error("Claude Code provider 未启用");
    }
    const memoryContext = memoryTurnContext(session, prompt, "claude-code");
    const preparedMemory = await prepareGatewayMemory(this.gatewayMemory, memoryContext);
    try {
      this.claudeCodeClient.steerSession(session.id, appendGatewayMemory(providerPrompt, preparedMemory));
    } catch (error) {
      if (error instanceof ClaudeSteerUnavailableError) {
        throw new SessionActionUnavailableError(
          "session_steer_unavailable",
          error.message,
          session.id,
        );
      }
      throw error;
    }
    this.emitSessionUserInput(session.id, prompt, attachments, workspaceFileRefs);
    await this.recordMemoryDelivery(memoryContext, preparedMemory, session.activeTurnId);

    const latestPrompt = normalizeLatestPrompt(prompt);
    return this.sessionStore.updateSession(session.id, (existingSession) => ({
      ...existingSession,
      title: latestPrompt ?? existingSession.title,
      latestPrompt: latestPrompt ?? existingSession.latestPrompt,
      lastUpdatedAt: nowIso(),
    }));
  }

  /**
   * Antigravity（ACP）插话：取消当前运行中轮次并在同一原生会话上无缝发起新轮次。
   * 当旧轮次在取消前已自然收尾或已有并发插话时，抛出 session_steer_unavailable 供客户端降级处理。
   */
  private async steerAntigravitySession(
    session: RemoteSession,
    prompt: string,
    providerPrompt: string,
    attachments: SessionAttachment[],
    workspaceFileRefs: WorkspaceFileReference[],
    clientUserMessageId?: string,
  ): Promise<RemoteSession | undefined> {
    if (!this.antigravitySessions || !session.providerConfigId) {
      throw new Error("Antigravity CLI 会话配置不可用");
    }
    const providerConfigId = session.providerConfigId;
    let result: { session: RemoteSession | undefined; turnId: string };
    try {
      result = await this.antigravitySessions.steer(
        session,
        {
          prompt,
          providerPrompt,
          attachments,
          workspaceFileRefs,
          clientUserMessageId,
        },
        () => this.checkAntigravityBinding(providerConfigId),
      );
    } catch (error) {
      if (
        error instanceof Error
        && "code" in error
        && (error.code === "cancelled" || error.code === "busy" || error.code === "closed")
      ) {
        throw new SessionActionUnavailableError(
          "session_steer_unavailable",
          error.code === "busy" ? "当前会话正在处理上一条插话，请稍候" : "当前轮次已结束，请改为继续发送",
          session.id,
        );
      }
      throw error;
    }
    return result.session;
  }

  /**
   * DevEco Code（ACP）插话：取消当前运行中轮次并在同一原生会话上无缝发起新轮次。
   * 当旧轮次在取消前已自然收尾或已有并发插话时，抛出 session_steer_unavailable 供客户端降级处理。
   */
  private async steerDevecoCodeSession(
    session: RemoteSession,
    prompt: string,
    providerPrompt: string,
    attachments: SessionAttachment[],
    workspaceFileRefs: WorkspaceFileReference[],
    clientUserMessageId?: string,
  ): Promise<RemoteSession | undefined> {
    if (!this.devecoCodeSessions || !session.providerConfigId) {
      throw new Error("DevEco Code 会话配置不可用");
    }
    const providerConfigId = session.providerConfigId;
    let result: { session: RemoteSession | undefined; turnId: string };
    try {
      result = await this.devecoCodeSessions.steer(
        session,
        {
          prompt,
          providerPrompt,
          attachments,
          workspaceFileRefs,
          clientUserMessageId,
        },
        () => this.checkDevecoCodeBinding(providerConfigId),
      );
    } catch (error) {
      if (
        error instanceof Error
        && "code" in error
        && (error.code === "cancelled" || error.code === "busy" || error.code === "closed")
      ) {
        throw new SessionActionUnavailableError(
          "session_steer_unavailable",
          error.code === "busy" ? "当前会话正在处理上一条插话，请稍候" : "当前轮次已结束，请改为继续发送",
          session.id,
        );
      }
      throw error;
    }
    return result.session;
  }

  private findSessionByThreadId(
    threadId: string | undefined,
  ): RemoteSession | undefined {
    if (!threadId) {
      return undefined;
    }

    const mappedSessionId = this.threadToSessionId.get(threadId);
    if (mappedSessionId) {
      const mappedSession = this.getSessionById(mappedSessionId);
      if (mappedSession && !isAssistantApiSession(mappedSession)) {
        return mappedSession;
      }
      this.threadToSessionId.delete(threadId);
    }

    const directSession =
      this.getSessionById(threadId) ?? this.findSessionByProviderSessionId(threadId);
    if (directSession && !isAssistantApiSession(directSession)) {
      this.registerSessionThread(directSession.id, threadId);
      return directSession;
    }

    // 子 Agent 可能在 started 快照写入映射前立即请求授权。
    // 快照每个会话最多 20 个 Agent，因此这里的竞态回退保持有界，
    // 命中后补写 O(1) 索引，后续请求不再重复扫描。
    for (const [sessionId, payload] of this.latestSubagentsBySessionId) {
      if (!payload.agents.some((agent) => agent.threadId === threadId)) {
        continue;
      }
      const session = this.getSessionById(sessionId);
      if (!session || isAssistantApiSession(session)) {
        continue;
      }
      this.registerSessionThread(session.id, threadId);
      return session;
    }

    return undefined;
  }

  private restoreHistoricalSubagent(session: RemoteSession, agent: SessionSubagent): SessionSubagent {
    // 旧 Claude 快照的 agent.turnId 记录父轮次；Codex 的同名字段是子轮次，不能通用推断。
    // 只补缺失的父锚，不使用快照当前 turnId，也不伪造 originToolCallId。
    if (session.provider === "claude-code" && !agent.parentTurnId && agent.turnId?.trim()) {
      return { ...agent, parentTurnId: agent.turnId };
    }
    return agent;
  }

  private getSessionSubagentSnapshot(
    sessionId: string,
  ): SessionSubagentsUpdatedPayload | undefined {
    const latest = this.latestSubagentsBySessionId.get(sessionId);
    if (latest) {
      return latest;
    }

    const historicalSnapshot = this.historyStore
      .listRecentEntries(sessionId, 500)
      .reverse()
      .find(
        (entry) => entry.message.type === "session-subagents-updated"
          && entry.message.sessionId === sessionId && entry.message.payload.sessionId === sessionId,
      )?.message;
    if (!historicalSnapshot || historicalSnapshot.type !== "session-subagents-updated") {
      return undefined;
    }

    const session = this.getSessionById(sessionId);
    if (!session) return undefined;
    const payload = {
      ...historicalSnapshot.payload,
      agents: historicalSnapshot.payload.agents.map((agent) => this.restoreHistoricalSubagent(session, agent)),
    };
    this.latestSubagentsBySessionId.set(sessionId, payload);
    for (const agent of payload.agents) {
      if (agent.threadId) {
        this.registerSessionThread(sessionId, agent.threadId);
      }
    }
    return payload;
  }

  private registerSessionThread(sessionId: string, threadId: string): void {
    const normalizedThreadId = threadId.trim();
    if (!normalizedThreadId || !this.getSessionById(sessionId)) {
      return;
    }

    const mappedSessionId = this.threadToSessionId.get(normalizedThreadId);
    if (mappedSessionId && mappedSessionId !== sessionId) {
      console.warn(
        `[gateway] Codex 线程映射已更新: threadId=${normalizedThreadId} oldSessionId=${mappedSessionId} newSessionId=${sessionId}`,
      );
    }
    this.threadToSessionId.set(normalizedThreadId, sessionId);
  }

  private findSessionByProviderSessionId(
    providerSessionId: string | undefined,
  ): RemoteSession | undefined {
    if (!providerSessionId) {
      return undefined;
    }

    return this.sessionStore
      .listSessions()
      .find(
        (session) =>
          getProviderSessionId(session) === providerSessionId ||
          (session.pastProviderSessionIds ?? []).includes(providerSessionId),
      );
  }

  async branchSession(input: BranchSessionRequest): Promise<RemoteSession | undefined> {
    // 先按请求标识对账，成功后的重试不重新选择最新轮次。
    return this.branchCoordinator.run(input, (id) => this.getSessionById(id), async (sessionId) => {
      const source = this.getSessionById(input.sessionId);
      if (!source) throw new SessionBranchError("session_not_found", "原会话不存在", 404);
      if (source.handoffPending) throw new SessionBranchError("branch_no_completed_turn", "请等第一轮回复完成后再分支");
      if (input.targetProviderConfigId) {
        const branch = await this.handoffs.create(sessionId, input, source, this.historyStore, this.sessionProviderResolver,
          () => !!this.getSessionById(source.id), this.config.codexCommandDisplay ?? this.config.codexCommand);
        if (!this.getSessionById(source.id)) {
          await this.handoffs.remove(sessionId);
          throw new SessionBranchError("session_not_found", "原会话已删除", 404);
        }
        this.sessionStore.saveSession(branch);
        this.emitSessionStarted(branch);
        return branch;
      }
      const binding = this.ensureSessionProviderBinding(source);
      requireProviderSessionAction(binding.session, "fork");
      if (isAssistantApiSession(binding.session)) {
        return this.branchAssistantApi(binding.session, sessionId,
          input.lastTurnId ?? binding.session.lastCompletedTurnId, input.lastTurnId);
      }
      const lastTurnId = input.lastTurnId
        ?? await this.appServerClient.readLatestCompletedTurnId(getProviderSessionId(binding.session));
      if (!lastTurnId) throw new SessionBranchError("branch_no_completed_turn", "请等第一轮回复完成后再分支");
      if (lastTurnId === binding.session.activeTurnId) {
        throw new SessionBranchError("branch_turn_running", "这轮回复尚未完成，请选择之前的回复");
      }
      const result = await this.forkCodexSession(binding.session, { sessionId: source.id }, binding.providerConfig,
        { sessionId, lastTurnId, requestedTurnId: input.lastTurnId });
      if (!result) throw new SessionBranchError("branch_failed", "未能创建分支，请重试");
      return result;
    });
  }

  async forkSession(
    input: ForkSessionRequest,
  ): Promise<RemoteSession | undefined> {
    const source = this.getSessionById(input.sessionId);
    const release = this.turnFileUndo && source && source.sessionType !== "assistant" && source.workspacePath
      ? await this.turnFileUndo.beginRun(source.workspacePath) : undefined;
    try { return await this.forkSessionWithWorkspaceLease(input); }
    finally { release?.(); }
  }

  private async forkSessionWithWorkspaceLease(input: ForkSessionRequest): Promise<RemoteSession | undefined> {
    let sourceSession = this.getSessionById(input.sessionId);
    if (!sourceSession) {
      return undefined;
    }
    const providerBinding = this.ensureSessionProviderBinding(sourceSession);
    sourceSession = providerBinding.session;
    requireProviderSessionAction(sourceSession, "rebuild");
    if (
      sourceSession.provider === "claude-code"
      && input.runtimeConfig?.permissionMode
    ) {
      throw new Error("Claude Code 会话不支持 Codex 权限模式");
    }
    if (
      sessionTypeOf(sourceSession) === "assistant"
      && input.runtimeConfig?.permissionMode
    ) {
      throw new Error("assistant_permission_fixed");
    }

    const runtimeConfig = mergeRuntimeConfig(
      sourceSession,
      input.runtimeConfig,
    );
    runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
      this.runtimeModelCapabilities,
      sourceSession.provider ?? "codex",
      runtimeConfig.model ?? sourceSession.modelLabel,
      runtimeConfig.reasoningEffort,
      input.runtimeConfig?.reasoningEffort !== undefined,
      sourceSession.providerConfigId,
      sessionTypeOf(sourceSession) !== "assistant",
    );
    // 下游再次合并源会话时必须保留显式清除语义，undefined 会重新继承旧档位。
    const resolvedInput = {
      ...input,
      runtimeConfig: { ...runtimeConfig, reasoningEffort: runtimeConfig.reasoningEffort ?? null },
    };

    if (isAssistantApiSession(sourceSession)) {
      const branch = await this.branchAssistantApi(sourceSession, randomUUID(), sourceSession.lastCompletedTurnId);
      return this.continueSession({ sessionId: branch.id, prompt: input.prompt?.trim() || "请继续。", runtimeConfig: input.runtimeConfig });
    }

    if (providerCapabilitiesForSessionProvider(
      sourceSession.provider ?? "codex",
    ).actions.fork) {
      const forkedCodexSession = await this.forkCodexSession(
        sourceSession,
        resolvedInput,
        providerBinding.providerConfig,
      ).catch(() => undefined);
      if (forkedCodexSession) {
        return forkedCodexSession;
      }
    }

    return this.startSession({
      sessionType: sessionTypeOf(sourceSession),
      workspacePath: sourceSession.workspacePath,
      prompt: buildForkPrompt(sourceSession, resolvedInput.prompt),
      title: resolvedInput.title?.trim() || `${sourceSession.title}（新会话）`,
      provider: sourceSession.provider,
      providerConfigId: sourceSession.providerConfigId,
      ...(sourceSession.provider === "deepseek-harness" && sourceSession.agentPreset
        ? { agentPreset: sourceSession.agentPreset }
        : {}),
      forkedFromSessionId: sourceSession.id,
      runtimeConfig,
    });
  }

  async updateSessionRuntimeConfig(
    sessionId: string,
    input: SessionRuntimeConfigInput,
  ): Promise<RemoteSession | undefined> {
    const configProvider = this.getSessionById(sessionId)?.provider;
    const isPi = configProvider === 'pi-agent';
    if (isPi) {
      if ((this.piConfigPending.get(sessionId) ?? 0) >= 8 || this.piConfigPendingTotal >= 64) {
        throw new Error('会话配置保存繁忙，请稍后重试');
      }
      this.piConfigPending.set(sessionId, (this.piConfigPending.get(sessionId) ?? 0) + 1);
      this.piConfigPendingTotal++;
    }
    try { return await this.enqueueRuntimeConfigMutation(sessionId, async () => {
      const session = this.getSessionById(sessionId);
      if (!session) {
        return undefined;
      }

      requireProviderSessionAction(session, "updateRuntimeConfig");
      if (session.provider === 'pi-agent') return this.updatePiSessionConfig(session, input);
      if (session.provider === "antigravity") {
        assertAntigravityTurnConfig({ runtimeConfig: normalizeRuntimeConfig(input) });
        const runtimeConfig = mergeRuntimeConfig(session, normalizeRuntimeConfig(input));
        const updated = this.sessionStore.updateSession(sessionId, (existingSession) => ({
          ...existingSession,
          modelOverride: runtimeConfig.model,
          modelLabel: this.antigravitySessions?.resolveModelLabel(runtimeConfig.model)
            ?? runtimeConfig.model ?? existingSession.modelLabel,
          reasoningEffort: runtimeConfig.reasoningEffort,
          permissionMode: runtimeConfig.permissionMode,
          lastUpdatedAt: nowIso(),
        }));
        if (updated) this.emitSessionStatus(updated);
        return updated;
      }
      if (session.provider === "deveco-code") {
        assertDevecoCodeTurnConfig({ runtimeConfig: normalizeRuntimeConfig(input) });
        const runtimeConfig = mergeRuntimeConfig(session, normalizeRuntimeConfig(input));
        const updated = this.sessionStore.updateSession(sessionId, (existingSession) => ({
          ...existingSession,
          modelOverride: runtimeConfig.model,
          modelLabel: this.devecoCodeSessions?.resolveModelLabel(runtimeConfig.model)
            ?? runtimeConfig.model ?? existingSession.modelLabel,
          reasoningEffort: runtimeConfig.reasoningEffort,
          permissionMode: runtimeConfig.permissionMode,
          lastUpdatedAt: nowIso(),
        }));
        // 运行中切换权限模式立即同步到活跃槽位，确保从 full/auto 切回 ask 时即时拦截后续工具审批。
        this.devecoCodeSessions?.updatePermissionMode(sessionId, runtimeConfig.permissionMode);
        if (updated) this.emitSessionStatus(updated);
        return updated;
      }

      const runtimeConfig = normalizeRuntimeConfig(input);
      if (
        sessionTypeOf(session) === "assistant"
        && runtimeConfig.permissionMode
      ) {
        throw new SessionActionUnavailableError(
          "assistant_permission_fixed",
          "日常助手使用固定访问权限",
          session.id,
        );
      }
      const selectedModel =
        runtimeConfig.model ?? session.modelOverride ?? session.modelLabel;
      runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
        this.runtimeModelCapabilities,
        session.provider ?? "codex",
        selectedModel,
        runtimeConfig.reasoningEffort,
        true,
        session.providerConfigId,
        sessionTypeOf(session) !== "assistant",
      );
      await assertServiceTierSupported(
        this.runtimeModelCapabilities,
        session.provider ?? "codex",
        selectedModel,
        runtimeConfig.serviceTier,
        session.providerConfigId,
      );

      // 非活动会话的旧 thread 可能已经被 Codex 回收；这里先持久化下一轮配置，
      // 继续会话时会通过 resume/thread/start 和 turn/start 直接携带最新值。
      if (session.provider === "claude-code") {
        if (runtimeConfig.permissionMode) {
          throw new Error("Claude Code 会话不支持 Codex 权限模式");
        }
        if (runtimeConfig.serviceTier) {
          throw new Error("Claude Code 会话不支持快速模式");
        }
      } else if (
        session.provider !== "deepseek-harness" && !isAssistantApiSession(session)
        && isActiveSessionStatus(session.status)
        && (
          runtimeConfig.model !== session.modelOverride
          || runtimeConfig.reasoningEffort !== session.reasoningEffort
          || (runtimeConfig.serviceTier ?? undefined) !== session.serviceTier
        )
      ) {
        // 权限只在下一轮 turn 参数中生效，不依赖可能已回收的旧 thread。
        // 仅模型、推理强度或速度真实变化时同步 app-server thread 设置。
        await this.appServerClient.updateThreadSettings(
          getProviderSessionId(session),
          {
            model: runtimeConfig.model ?? null,
            reasoningEffort: runtimeConfig.reasoningEffort ?? null,
            serviceTier: runtimeConfig.serviceTier ?? null,
          },
        );
      }

      const updatedSession = this.sessionStore.updateSession(
        sessionId,
        (existingSession) => ({
          ...existingSession,
          modelOverride: runtimeConfig.model,
          modelLabel: runtimeConfig.model ?? existingSession.modelLabel,
          reasoningEffort: runtimeConfig.reasoningEffort,
          serviceTier: runtimeConfig.serviceTier ?? undefined,
          permissionMode: mergeRuntimeConfig(
            existingSession,
            runtimeConfig,
          ).permissionMode,
          lastUpdatedAt: nowIso(),
        }),
      );

      if (updatedSession) {
        this.emitSessionStatus(updatedSession);
      }

      return updatedSession;
    }); } finally {
      if (isPi) {
        const pending = (this.piConfigPending.get(sessionId) ?? 1) - 1;
        if (pending) this.piConfigPending.set(sessionId, pending); else this.piConfigPending.delete(sessionId);
        this.piConfigPendingTotal--;
      }
    }
  }

  private async updatePiSessionConfig(session: RemoteSession, input: SessionRuntimeConfigInput): Promise<RemoteSession | undefined> {
    const resolved = session.providerConfigId ? this.sessionProviderResolver?.resolveBound(session.providerConfigId) : undefined;
    const provider = resolved?.config;
    if (!this.piAgentClient || provider?.type !== 'pi-agent' || !provider.enabled || provider.id !== session.providerConfigId) {
      throw new Error('PI Agent 会话配置不可用');
    }
    if (input.serviceTier || input.permissionMode) throw new Error('PI 会话仅支持模型和推理档位配置');
    const normalized = normalizeRuntimeConfig(input);
    // 省略保持当前值，null/空模型清除覆盖；清除档位后使用绑定Provider默认，不混用其他Provider默认。
    const model = input.model === undefined ? session.modelOverride : normalized.model;
    const effort = input.reasoningEffort === undefined ? session.reasoningEffort : normalized.reasoningEffort;
    await this.piAgentClient.validateSessionConfig(provider, model || provider.defaultModel, effort || provider.thinkingLevel || 'medium');
    const current = this.getSessionById(session.id);
    if (!current || current.providerConfigId !== session.providerConfigId) throw new Error('PI Agent 会话配置不可用');
    const latestProvider = this.sessionProviderResolver?.resolveBound(session.providerConfigId!)?.config;
    if (latestProvider?.type !== 'pi-agent' || !latestProvider.enabled
      || latestProvider.updatedAt !== provider.updatedAt) throw new Error('PI Provider配置已变化，请重新保存');
    const updated = this.sessionStore.updateSession(session.id, latest => ({ ...latest,
      modelOverride: model, modelLabel: model || provider.defaultModel, reasoningEffort: effort,
      lastUpdatedAt: nowIso(),
    }));
    // 只更新会话默认；在途SDK、steer/followUp与审批均保持原快照，终态不被覆盖。
    if (updated) this.emitSessionStatus(updated);
    return updated;
  }

  private async forkCodexSession(
    sourceSession: RemoteSession,
    input: ForkSessionRequest,
    providerConfig?: StoredProviderConfig,
    branch?: { sessionId: string; lastTurnId: string; requestedTurnId?: string },
  ): Promise<RemoteSession | undefined> {
    const sourceProviderSessionId = getProviderSessionId(sourceSession);
    const sessionType = sessionTypeOf(sourceSession);
    if (sessionType === "assistant" && input.runtimeConfig?.permissionMode) {
      throw new Error("assistant_permission_fixed");
    }
    const runtimeConfig = mergeRuntimeConfig(
      sourceSession,
      input.runtimeConfig,
    );
    const prompt = branch ? sourceSession.prompt : buildForkPrompt(sourceSession, input.prompt);
    const sessionId = branch?.sessionId ?? randomUUID();
    let assistantWorkspaceCreated = false;
    let branchHistory: BranchHistoryResult | undefined;
    let createdThreadId: string | undefined;
    try {
      if (sessionType === "assistant") {
        await this.assistantSessionRuntime.ensureWorkspace(sessionId);
        assistantWorkspaceCreated = true;
      }
      const executionContext = await this.resolveCodexExecutionContext({
        sessionType,
        providerConfigId: sourceSession.providerConfigId,
        sessionId,
        workspacePath: sourceSession.workspacePath,
        permissionMode: runtimeConfig.permissionMode,
        prompt,
        forceRefresh: sessionType === "assistant",
        scheduleToolsEnabled: sourceSession.scheduleToolsEnabled,
      });
      const workspacePath = executionContext.workspacePath;
      if (branch) {
        const sourceWorkspace = sessionType === "assistant"
          ? this.assistantSessionRuntime.workspacePath(sourceSession.id) : undefined;
        branchHistory = await copyBranchHistory(this.historyStore, sourceSession.id, sessionId, branch.lastTurnId, {
          recoverTurn: (completedItemIds) => recoverCodexBranchTurn(
            this.appServerClient, sourceProviderSessionId, sourceSession.id, branch.lastTurnId, completedItemIds,
          ),
          transform: sourceWorkspace
            ? (event) => remapAssistantBranchPaths(event, sourceWorkspace, workspacePath) : undefined,
        });
        if (sourceWorkspace) {
          await copyAssistantBranchFiles(sourceWorkspace, workspacePath);
          executionContext.threadPermissionOptions.developerInstructions = [
            executionContext.threadPermissionOptions.developerInstructions,
            `此会话继承了历史上下文和工作文件。历史中的工作目录 ${JSON.stringify(sourceWorkspace)} 现在对应 ${JSON.stringify(workspacePath)}，访问历史文件时使用新目录。`,
          ].filter(Boolean).join("\n");
        }
      }
      await assertServiceTierSupported(
        this.runtimeModelCapabilities,
        "codex",
        runtimeConfig.model ?? sourceSession.modelLabel,
        runtimeConfig.serviceTier,
        sourceSession.providerConfigId,
      );
      const forkResponse = await this.appServerClient.forkThread(
        sourceProviderSessionId,
        {
          ...(branch ? { lastTurnId: branch.lastTurnId } : {}),
          cwd: workspacePath,
          providerConfigId: sourceSession.providerConfigId,
          ...executionContext.threadPermissionOptions,
          model: runtimeConfig.model,
          modelProvider: codexProviderName(providerConfig),
          serviceTier: runtimeConfig.serviceTier,
        },
      );
      const providerSessionId = forkResponse.thread?.id;
      if (!providerSessionId) {
        if (branch) throw new SessionBranchError("branch_failed", "未能创建独立会话，请重试");
        if (assistantWorkspaceCreated) {
          await this.assistantSessionRuntime.removeWorkspace(sessionId);
        }
        return undefined;
      }
      if (branch && providerSessionId === sourceProviderSessionId) {
        throw new SessionBranchError("branch_failed", "未能创建独立会话，请重试");
      }
      createdThreadId = providerSessionId;
      if (
        sessionType === "assistant"
        && executionContext.assistantPolicy
        && activePermissionProfileId(forkResponse)
          !== executionContext.assistantPolicy.permissionProfile
      ) {
        throw new Error("assistant_permission_profile_mismatch");
      }

      const memoryMode = sourceSession.memoryMode ?? (sessionType === "assistant"
        ? "enabled"
        : await this.resolveDefaultSessionMemoryMode(sourceSession.providerConfigId));
      const createdAt = nowIso();
      this.threadToSessionId.set(providerSessionId, sessionId);
      if (!runtimeConfig.reasoningEffort && this.appServerClient.updateThreadSettings) {
        await this.appServerClient.updateThreadSettings(providerSessionId, { reasoningEffort: null });
      }
      await this.applyMemoryModeBestEffort(providerSessionId, memoryMode);
      const session: RemoteSession = {
        id: sessionId,
        sessionType,
        provider: "codex",
        providerConfigId: sourceSession.providerConfigId,
        providerDisplayName: sourceSession.providerDisplayName,
        providerSessionId,
        // 分支来源不是运行时迁移历史，不能接管原线程的消息路由。
        pastProviderSessionIds: branch ? [] : [sourceProviderSessionId],
        title: input.title?.trim() || `${sourceSession.displayName || sourceSession.title}${branch ? ' · 分支' : '（新会话）'}`,
        latestPrompt: normalizeLatestPrompt(prompt),
        workspacePath: sessionType === "assistant" ? "" : workspacePath,
        status: branch ? "completed" : "starting",
        canResume: true,
        resumeStatus: "resumable",
        command: `${this.config.codexCommandDisplay} app-server`,
        args: branch ? ["thread/fork"] : ["thread/fork", "turn/start"],
        prompt: branchHistory?.prompt ?? prompt,
        modelOverride: runtimeConfig.model,
        modelLabel:
          runtimeConfig.model ?? forkResponse.model ?? sourceSession.modelLabel,
        modelProvider:
          codexProviderName(providerConfig)
          ?? forkResponse.modelProvider
          ?? sourceSession.modelProvider,
        reasoningEffort: runtimeConfig.reasoningEffort,
        serviceTier: runtimeConfig.serviceTier ?? undefined,
        permissionMode: executionContext.permissionMode,
        scheduleToolsEnabled: sourceSession.scheduleToolsEnabled !== false,
        memoryMode,
        forkedFromSessionId: sourceSession.id,
        ...(branch ? {
          forkedFromTurnId: branch.lastTurnId,
          forkedFromTitle: sourceSession.displayName || sourceSession.title,
          branchRequestedTurnId: branch.requestedTurnId,
          branchCutoffAt: branchHistory?.cutoffAt,
          lastCompletedTurnId: branch.lastTurnId,
          latestPrompt: normalizeLatestPrompt(branchHistory?.latestPrompt ?? prompt),
        } : {}),
        createdAt,
        lastUpdatedAt: createdAt,
      };

      this.sessionStore.saveSession(session);
      this.emitSessionStarted(session);
      if (branch) {
        await this.historyStore.flush(sessionId);
        return session;
      }
      // 自动生成的“继续”及继承历史不构成新的用户观察；只学习显式分叉输入。
      const memoryContext = memoryTurnContext(session, input.prompt ?? "", "codex");
      memoryContext.learningDisabled ||= !input.prompt?.trim();
      const preparedMemory = await prepareGatewayMemory(this.gatewayMemory, memoryContext);
      const generatedImageSnapshot = this.generatedImageCollector.snapshot();
      const generatedImageArchiveCursor =
        await this.captureGeneratedImageArchiveCursor(providerSessionId);
      const activeTurnId = await this.appServerClient.startTurn({
        threadId: providerSessionId,
        prompt,
        gatewayMemoryReference: gatewayMemoryReference(preparedMemory),
        attachments: [],
        cwd: workspacePath,
        ...executionContext.turnPermissionOptions,
        model: runtimeConfig.model,
        reasoningEffort: runtimeConfig.reasoningEffort,
        serviceTier: runtimeConfig.serviceTier,
      });
      this.rememberGeneratedImageSnapshot(
        sessionId,
        activeTurnId,
        generatedImageSnapshot,
      );
      this.rememberGeneratedImageArchiveCursor(
        sessionId,
        activeTurnId,
        generatedImageArchiveCursor,
      );
      this.emitSessionUserInput(sessionId, prompt);
      const runningSession = this.sessionStore.updateSession(
        sessionId,
        (existingSession) => ({
          ...existingSession,
          status: "running",
          activeTurnId,
          startedAt: nowIso(),
          lastTurnStartedAt: nowIso(),
          lastUpdatedAt: nowIso(),
        }),
      );
      if (runningSession) {
        this.emitSessionStatus(runningSession);
        void this.refreshSessionModelMetadata(runningSession.id);
        await this.recordMemoryDelivery(memoryContext, preparedMemory, activeTurnId);
        return this.getSessionById(sessionId) ?? runningSession;
      }
      return session;
    } catch (error) {
      if (this.getSessionById(sessionId)) {
        this.deleteSession(sessionId);
      }
      if (assistantWorkspaceCreated) {
        await this.assistantSessionRuntime.removeWorkspace(sessionId).catch(() => undefined);
      }
      if (branch) {
        await this.historyStore.flush(sessionId).catch(() => undefined);
        this.historyStore.delete(sessionId);
        if (createdThreadId) {
          this.threadToSessionId.delete(createdThreadId);
          await this.appServerClient.request("thread/archive", { threadId: createdThreadId }).catch(() => undefined);
        }
      }
      throw error;
    }
  }

  private async startClaudeSession(
    input: StartSessionRequest,
  ): Promise<RemoteSession> {
    if (!this.claudeCodeClient) {
      throw new Error("Claude Code provider 未启用");
    }
    if (!input.workspacePath?.trim()) {
      throw new Error("workspace_required");
    }
    const runtimeConfig = normalizeRuntimeConfig(input.runtimeConfig);
    runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
      this.runtimeModelCapabilities, "claude-code",
      runtimeConfig.model,
      runtimeConfig.reasoningEffort,
      true, input.providerConfigId,
    );
    await assertServiceTierSupported(
      this.runtimeModelCapabilities,
      "claude-code",
      runtimeConfig.model,
      runtimeConfig.serviceTier,
    );
    const workspacePath = await prepareWorkspaceDirectory(
      input.workspacePath,
      this.config.allowedFilesystemRoots,
    );
    const createdAt = nowIso();
    const sessionId = randomUUID();
    const session: RemoteSession = {
      id: sessionId,
      provider: "claude-code",
      providerConfigId: input.providerConfigId,
      providerDisplayName: input.providerDisplayName,
      title: createSessionTitle(input),
      latestPrompt: normalizeLatestPrompt(input.prompt),
      workspacePath,
      status: "starting",
      canResume: true,
      resumeStatus: "resumable",
      command: this.config.claudeCommand,
      args: ["agent-sdk", "query"],
      prompt: input.prompt,
      scheduleId: input.scheduleId,
      scheduleRunId: input.scheduleRunId,
      hiddenAt: input.hiddenAt,
      forkedFromSessionId: input.forkedFromSessionId,
      modelProvider: "Anthropic",
      modelOverride: runtimeConfig.model,
      modelLabel:
        runtimeConfig.model ?? (this.config.claudeDefaultModel || undefined),
      reasoningEffort: runtimeConfig.reasoningEffort,
      createdAt,
      lastUpdatedAt: createdAt,
    };

    this.sessionStore.saveSession(session);
    this.emitSessionStarted(session);

    const memoryContext = memoryTurnContext(session, input.prompt, "claude-code");
    memoryContext.learningDisabled ||= Boolean(input.forkedFromSessionId);
    const preparedMemory = await prepareGatewayMemory(this.gatewayMemory, memoryContext);
    const generatedImageSnapshot = this.generatedImageCollector.snapshot();
    const turn = await this.claudeCodeClient
      .startTurn({
        sessionId,
        workspacePath,
        prompt: appendGatewayMemory(input.prompt, preparedMemory),
        model: runtimeConfig.model,
        reasoningEffort: runtimeConfig.reasoningEffort,
        providerConfig:
          input.providerConfig?.type === "claude-code"
            ? input.providerConfig
            : undefined,
      })
      .catch((error: unknown) => {
        const failedSession = this.sessionStore.updateSession(
          sessionId,
          (existingSession) => ({
            ...existingSession,
            status: "failed",
            activeTurnId: undefined,
            canResume: true,
            resumeStatus: "resumable",
            finishedAt: nowIso(),
            lastTurnFinishedAt: nowIso(),
            lastUpdatedAt: nowIso(),
          }),
        );
        if (failedSession) {
          this.emitSessionStatus(failedSession);
          this.emitSessionFinished(failedSession, 1);
        }
        throw error;
      });
    this.rememberGeneratedImageSnapshot(
      sessionId,
      turn.activeTurnId,
      generatedImageSnapshot,
    );
    this.emitSessionUserInput(sessionId, input.prompt);

    const runningSession = this.sessionStore.updateSession(
      sessionId,
      (existingSession) => ({
        ...existingSession,
        pastProviderSessionIds: mergePastProviderSessionIds(
          existingSession.pastProviderSessionIds,
          existingSession.providerSessionId,
          turn.providerSessionId,
        ),
        providerSessionId: turn.providerSessionId,
        status: "running",
        activeTurnId: turn.activeTurnId,
        startedAt: nowIso(),
        lastTurnStartedAt: nowIso(),
        lastUpdatedAt: nowIso(),
      }),
    );

    if (runningSession) {
      this.emitSessionStatus(runningSession);
    }

    // 记忆持久化期间可能收到终态，返回存储中的最新状态，避免复活会话。
    await this.recordMemoryDelivery(memoryContext, preparedMemory, turn.activeTurnId);
    return this.getSessionById(sessionId) ?? session;
  }

  private async continueClaudeSession(
    session: RemoteSession,
    prompt: string,
    attachments: SessionAttachment[],
    workspaceFileRefs: WorkspaceFileReference[],
    inputRuntimeConfig?: SessionRuntimeConfigInput,
    providerConfig?: Extract<StoredProviderConfig, { type: "claude-code" }>,
  ): Promise<RemoteSession | undefined> {
    if (!this.claudeCodeClient) {
      throw new Error("Claude Code provider 未启用");
    }
    if (inputRuntimeConfig?.permissionMode) {
      throw new Error("Claude Code 会话不支持 Codex 权限模式");
    }

    const runtimeConfig = mergeRuntimeConfig(session, inputRuntimeConfig);
    runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
      this.runtimeModelCapabilities, "claude-code",
      runtimeConfig.model ?? session.modelLabel, runtimeConfig.reasoningEffort,
      true, session.providerConfigId,
    );
    await assertServiceTierSupported(
      this.runtimeModelCapabilities,
      "claude-code",
      runtimeConfig.model ?? session.modelLabel,
      runtimeConfig.serviceTier,
    );
    const workspacePath = await prepareWorkspaceDirectory(
      session.workspacePath,
      this.config.allowedFilesystemRoots,
    );
    const memoryContext = memoryTurnContext(session, prompt, "claude-code");
    const preparedMemory = await prepareGatewayMemory(this.gatewayMemory, memoryContext);
    const generatedImageSnapshot = this.generatedImageCollector.snapshot();
    const turn = await this.claudeCodeClient.startTurn({
      sessionId: session.id,
      providerSessionId: session.providerSessionId,
      workspacePath,
      prompt: appendGatewayMemory(await appendWorkspaceFileReferencePrompt(
        await this.handoffs.firstPrompt(session, appendAttachmentPrompt(prompt, attachments)),
        workspacePath,
        workspaceFileRefs,
      ), preparedMemory),
      model: runtimeConfig.model,
      reasoningEffort: runtimeConfig.reasoningEffort,
      providerConfig,
    });
    if (session.handoffPending) this.sessionStore.updateSession(session.id, current => ({ ...current, handoffPending: false }));
    this.rememberGeneratedImageSnapshot(
      session.id,
      turn.activeTurnId,
      generatedImageSnapshot,
    );

    this.emitSessionUserInput(
      session.id,
      prompt,
      attachments,
      workspaceFileRefs,
    );

    const latestPrompt = normalizeLatestPrompt(prompt);
    const runningSession = this.sessionStore.updateSession(
      session.id,
      (existingSession) => ({
        ...existingSession,
        title: latestPrompt ?? existingSession.title,
        pastProviderSessionIds: mergePastProviderSessionIds(
          existingSession.pastProviderSessionIds,
          existingSession.providerSessionId,
          turn.providerSessionId,
        ),
        providerSessionId: turn.providerSessionId,
        status: "running",
        activeTurnId: turn.activeTurnId,
        latestPrompt: latestPrompt ?? existingSession.latestPrompt,
        workspacePath,
        canResume: true,
        resumeStatus: "resumable",
        modelOverride: runtimeConfig.model,
        modelLabel: runtimeConfig.model ?? existingSession.modelLabel,
        reasoningEffort: runtimeConfig.reasoningEffort,
        finishedAt: undefined,
        lastTurnStartedAt: nowIso(),
        lastUpdatedAt: nowIso(),
      }),
    );

    if (runningSession) {
      this.emitSessionStatus(runningSession);
    }

    // 记忆持久化期间可能收到终态，返回存储中的最新状态，避免复活会话。
    await this.recordMemoryDelivery(memoryContext, preparedMemory, turn.activeTurnId);
    return this.getSessionById(session.id);
  }

  private async continueDeepSeekHarnessSession(
    session: RemoteSession,
    input: ContinueSessionRequest,
    providerConfig?: Extract<StoredProviderConfig, { type: "deepseek-harness" }>,
  ): Promise<RemoteSession | undefined> {
    if (!this.deepseekHarnessClient) {
      throw new Error("DeepSeek Harness provider 未配置");
    }

    const runtimeConfig = mergeRuntimeConfig(session, input.runtimeConfig);
    runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
      this.runtimeModelCapabilities, "deepseek-harness",
      runtimeConfig.model ?? session.modelLabel, runtimeConfig.reasoningEffort,
      true, session.providerConfigId,
    );
    const attachments = input.attachments ?? [];
    const workspaceFileRefs = input.workspaceFileRefs ?? [];
    let providerPrompt = appendAttachmentPrompt(input.prompt, attachments);
    if (sessionTypeOf(session) === "development") {
      providerPrompt = await appendWorkspaceFileReferencePrompt(
        providerPrompt,
        session.workspacePath,
        workspaceFileRefs,
      );
    }

    const memoryContext = memoryTurnContext(session, input.prompt, "deepseek-harness", input.clientUserMessageId);
    const preparedMemory = await prepareGatewayMemory(this.gatewayMemory, memoryContext);
    providerPrompt = appendGatewayMemory(providerPrompt, preparedMemory);
    const previousProviderSessionId = getProviderSessionId(session);
    const content = await buildDeepSeekHarnessPromptContent(
      providerPrompt,
      attachments,
    );
    const turn = await this.deepseekHarnessClient.startTurn({
      sessionId: session.id,
      workspacePath: session.workspacePath,
      prompt: providerPrompt,
      model: runtimeConfig.model,
      reasoningEffort: runtimeConfig.reasoningEffort,
      providerSessionId: previousProviderSessionId,
      permissionMode: runtimeConfig.permissionMode ?? "ask",
      skillName: input.skillName,
      content,
      providerConfig,
    });

    const latestPrompt = normalizeLatestPrompt(input.prompt);
    this.emitSessionUserInput(
      session.id,
      input.prompt,
      attachments,
      workspaceFileRefs,
    );

    const runningSession = this.sessionStore.updateSession(
      session.id,
      (existingSession) => ({
        ...existingSession,
        title: latestPrompt ?? existingSession.title,
        pastProviderSessionIds: mergePastProviderSessionIds(
          existingSession.pastProviderSessionIds,
          previousProviderSessionId,
          turn.providerSessionId,
        ),
        providerSessionId: turn.providerSessionId,
        status: "running",
        activeTurnId: turn.activeTurnId,
        latestPrompt: latestPrompt ?? existingSession.latestPrompt,
        canResume: true,
        resumeStatus: "resumable",
        resumeFailureReason: undefined,
        modelOverride: runtimeConfig.model,
        modelLabel: runtimeConfig.model ?? existingSession.modelLabel,
        reasoningEffort: runtimeConfig.reasoningEffort,
        serviceTier: runtimeConfig.serviceTier ?? undefined,
        permissionMode: runtimeConfig.permissionMode,
        finishedAt: undefined,
        lastTurnStartedAt: nowIso(),
        lastUpdatedAt: nowIso(),
      }),
    );

    if (runningSession) {
      this.emitSessionStatus(runningSession);
    }

    // 记忆持久化期间可能收到终态，返回存储中的最新状态，避免复活会话。
    await this.recordMemoryDelivery(memoryContext, preparedMemory, turn.activeTurnId);
    return this.getSessionById(session.id);
  }

  private handleClaudeRuntimeEvent(event: ClaudeRuntimeEvent): void {
    const session = this.getSessionById(event.sessionId);
    if (!session || session.provider !== "claude-code") {
      return;
    }

    if (event.type === "agent-runtime") {
      if (this.agentTimelinePersistenceWarningSessionIds.has(session.id)) return;
      try {
        this.hydrateAgentTimeline(session.id);
        const result = this.agentTimelineService.accept(event.event);
        if (result.accepted && result.item) {
          this.agentTimelineStore?.append(
            { sessionId: session.id, sequence: result.sequence, item: result.item },
            { terminal: isTerminalTimelineItem(result.item) },
          );
        }
      } catch (error) {
        this.reportAgentTimelinePersistenceError(session.id, error instanceof Error ? error : new Error(String(error)));
      }
      return;
    }

    if (event.type === "started") {
      this.sessionInputs.bindClaudeThread(session.id, event.providerSessionId);
      this.agentTimelinePersistenceWarningSessionIds.delete(session.id);
      this.agentContentStore?.retrySession(session.id);
      this.agentTimelineStore?.retrySession(session.id);
      const updatedSession = this.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          pastProviderSessionIds: mergePastProviderSessionIds(
            existingSession.pastProviderSessionIds,
            existingSession.providerSessionId,
            event.providerSessionId,
          ),
          providerSessionId: event.providerSessionId,
          modelLabel: event.modelLabel ?? existingSession.modelLabel,
          lastUpdatedAt: nowIso(),
        }),
      );

      if (updatedSession) {
        this.emitSessionStatus(updatedSession);
      }
      return;
    }

    if (event.type === "status") {
      const waitingForInput = this.inputRequestStore.listBySession(session.id).some((request) =>
        request.transport === "claude-tool" && request.isBlocking !== false
        && ["pending", "sending", "uncertain"].includes(request.status)
        && (request.ownerTurnId ?? request.turnId) === (event.activeTurnId ?? session.activeTurnId));
      const updatedSession = this.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          pastProviderSessionIds: mergePastProviderSessionIds(
            existingSession.pastProviderSessionIds,
            existingSession.providerSessionId,
            event.providerSessionId,
          ),
          providerSessionId: event.providerSessionId,
          status: event.status === "running" && waitingForInput ? "waiting-approval" : event.status,
          activeTurnId: event.activeTurnId ?? existingSession.activeTurnId,
          modelLabel: event.modelLabel ?? existingSession.modelLabel,
          lastUpdatedAt: nowIso(),
        }),
      );

      if (updatedSession) {
        this.emitSessionStatus(updatedSession);
      }
      return;
    }

    if (event.type === "output") {
      // 旧 session-output 管道继续保留：App 和不支持 timeline 的客户端仍依赖它。
      // Console 前端在 timeline 数据存在时会自动优先使用 timeline 渲染。
      // 子任务统计可能迟于下一轮到达，只更新统计，不能回拨父会话的活动轮次。
      if (event.eventType !== "claude-code/toolSnapshot") {
        this.touchActiveTurn(session.id, String(event.jsonPayload.turnId ?? ""));
      }
      const jsonPayload = this.appendGeneratedImagesToAgentMessage(
        session,
        event.eventType,
        event.jsonPayload,
      );
      this.emitSessionOutput({
        sessionId: session.id,
        stream: "event",
        chunk: event.chunk,
        format: "jsonl",
        eventType: event.eventType,
        jsonPayload,
      });
      return;
    }

    if (event.type === "subagent-output") {
      this.emitSessionSubagentOutput({
        sessionId: session.id,
        threadId: event.threadId,
        agentId: event.agentId,
        stream: "event",
        format: "jsonl",
        eventType: event.eventType,
        chunk: stringifyPayload(event.jsonPayload),
        jsonPayload: event.jsonPayload,
      });
      return;
    }

    if (event.type === "subagent") {
      // 复用 Codex 的子 Agent 快照管道：合并、去重、持久化和 WS 下发保持一致，
      // App 与 Console 的子 Agent 列表因此对两种 Provider 走同一套数据。
      const { update } = event;
      const existing = this.getSessionSubagentSnapshot(session.id)
        ?.agents.find((agent) => agent.id === update.agentId);
      const updatedAt = nowIso();
      this.emitSessionSubagentsUpdated({
        sessionId: session.id,
        threadId: event.providerSessionId,
        turnId: event.turnId,
        parentWaiting: false,
        agents: [{
          id: update.agentId,
          ...(update.threadId ? { threadId: update.threadId } : {}),
          parentTurnId: update.parentTurnId,
          originToolCallId: update.originToolCallId,
          name: update.name ?? existing?.name ?? `Agent ${update.agentId.slice(0, 6)}`,
          status: update.status,
          ...(update.role ? { role: update.role } : {}),
          ...(update.task ? { task: update.task } : {}),
          ...(update.summary ? { summary: update.summary } : {}),
          ...(update.result ? { result: update.result } : {}),
          ...(update.error ? { error: update.error } : {}),
          toolCallCount: update.toolCallCount,
          turnId: event.turnId,
          activityType: update.activityType,
          activitySummary: update.activitySummary,
          lastActivityAt: updatedAt,
          updatedAt,
        }],
      });
      return;
    }

    if (event.type === "input-requested") {
      // 旧轮次或终态的迟到问题不能回拨活动轮次；启动中的首个问题允许绑定轮次。
      if (!["starting", "running", "waiting-approval"].includes(session.status)
        || session.activeTurnId && session.activeTurnId !== event.turnId) {
        this.claudeCodeClient?.resolveInput(session.id, event.turnId, event.backendRequestId, {}, [], true);
        return;
      }
      const request = this.sessionInputs.receiveRpc(session.id, event.backendRequestId, {
        threadId: getProviderSessionId(session), turnId: event.turnId, itemId: event.toolUseId, questions: event.questions,
      }, "claude-tool");
      if (request?.status === "pending") {
        const waiting = this.sessionStore.updateSession(session.id, (current) => ({ ...current,
          status: "waiting-approval", activeTurnId: event.turnId, lastUpdatedAt: nowIso() }));
        if (waiting) this.emitSessionStatus(waiting);
      }
      return;
    }
    if (event.type === "input-closed") {
      this.sessionInputs.resolveNative(session.id, event.backendRequestId);
      return;
    }
    if (event.type === "approval-closed") {
      for (const approval of this.approvalStore.listApprovalsBySession(session.id)) {
        if (approval.status !== "pending" || approval.backendRequestId !== event.backendRequestId) continue;
        const resolved = this.approvalStore.resolveApproval(approval.id, "rejected", "授权请求已过期或取消");
        if (resolved) this.emitApprovalResolved(session.id, resolved, "rejected");
      }
      this.resumeClaudeAfterApproval(session.id);
      return;
    }
    if (event.type === "approval-requested") {
      // 到达 canUseTool 的动作必须呈现人工授权卡；策略复用完全由 Claude SDK 负责。
      const requestMethod = `claude/tool/${event.toolName}`;
      const approval = this.approvalStore.createApproval({
        sessionId: session.id,
        threadId: event.providerSessionId,
        turnId: event.turnId,
        itemId: typeof event.rawEvent.toolUseId === "string"
          ? event.rawEvent.toolUseId : event.backendRequestId,
        backendRequestId: event.backendRequestId,
        summary: event.summary,
        reason: event.reason,
        source: "event",
        requestMethod,
        command: event.command,
        cwd: event.cwd,
        permissionMetadata: approvalPermissionMetadataFromRawEvent(event.rawEvent),
        rawEvent: stringifyPayload(event.rawEvent),
      });

      const waitingSession = this.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          status: "waiting-approval",
          lastUpdatedAt: nowIso(),
        }),
      );

      if (waitingSession) {
        this.emitSessionStatus(waitingSession);
      }

      this.emitApprovalRequested(session.id, approval);
      return;
    }

    if (event.type === "finished") {
      this.agentTimelineService.delete(session.id);
      this.hydratedAgentTimelineSessionIds.delete(session.id);
      const finishedSession = this.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          providerSessionId: event.providerSessionId,
          status: event.status,
          lastCompletedTurnId: event.status === "completed" ? event.turnId ?? existingSession.activeTurnId : existingSession.lastCompletedTurnId,
          activeTurnId: undefined,
          finishedAt: nowIso(),
          lastTurnFinishedAt: nowIso(),
          lastUpdatedAt: nowIso(),
          exitCode: event.exitCode,
        }),
      );

      if (finishedSession) {
        this.emitSessionStatus(finishedSession);
        this.emitSessionFinished(finishedSession, event.exitCode);
      }
    }
  }

  // -----------------------------------------------------------------------
  // Antigravity CLI / PI Agent session lifecycle
  // -----------------------------------------------------------------------

  private checkAntigravityBinding(providerId: string): void {
    if (this.sessionProviderResolver && this.sessionProviderResolver.resolveBound(providerId).config.type !== "antigravity") {
      throw new Error("session_provider_type_mismatch");
    }
  }

  private checkDevecoCodeBinding(providerId: string): void {
    if (this.sessionProviderResolver && this.sessionProviderResolver.resolveBound(providerId).config.type !== "deveco-code") {
      throw new Error("session_provider_type_mismatch");
    }
  }

  private async startAntigravitySession(input: StartSessionRequest): Promise<RemoteSession> {
    const provider = input.providerConfig;
    if (!this.antigravitySessions || provider?.type !== "antigravity" || !provider.enabled) {
      throw new Error("Antigravity CLI 会话配置不可用");
    }
    assertAntigravityTurnConfig(input);
    const runtimeConfig = normalizeRuntimeConfig(input.runtimeConfig);
    const permissionMode = runtimeConfig.permissionMode ?? "ask";
    const workspacePath = await prepareWorkspaceDirectory(
      normalizeWorkspacePath(input.workspacePath ?? ""), this.config.allowedFilesystemRoots,
    );
    const at = nowIso();
    return this.antigravitySessions.start({
      id: randomUUID(), provider: "antigravity", providerConfigId: provider.id,
      providerDisplayName: provider.displayName, sessionType: "development", workspacePath,
      title: createSessionTitle(input), prompt: input.prompt, status: "starting",
      command: "agy", args: ["acp"], createdAt: at, lastUpdatedAt: at,
      modelProvider: "Antigravity",
      modelOverride: runtimeConfig.model,
      modelLabel: this.antigravitySessions.resolveModelLabel(runtimeConfig.model),
      reasoningEffort: runtimeConfig.reasoningEffort,
      permissionMode,
      scheduleId: input.scheduleId, scheduleRunId: input.scheduleRunId, hiddenAt: input.hiddenAt,
    }, () => this.checkAntigravityBinding(provider.id));
  }

  private async startDevecoCodeSession(input: StartSessionRequest): Promise<RemoteSession> {
    const provider = input.providerConfig;
    if (!this.devecoCodeSessions || provider?.type !== "deveco-code" || !provider.enabled) {
      throw new Error("DevEco Code 会话配置不可用");
    }
    assertDevecoCodeTurnConfig(input);
    const runtimeConfig = normalizeRuntimeConfig(input.runtimeConfig);
    const permissionMode = runtimeConfig.permissionMode ?? "ask";
    const workspacePath = await prepareWorkspaceDirectory(
      normalizeWorkspacePath(input.workspacePath ?? ""), this.config.allowedFilesystemRoots,
    );
    const at = nowIso();
    return this.devecoCodeSessions.start({
      id: randomUUID(), provider: "deveco-code", providerConfigId: provider.id,
      providerDisplayName: provider.displayName, sessionType: "development", workspacePath,
      title: createSessionTitle(input), prompt: input.prompt, status: "starting",
      command: "deveco", args: ["acp"], createdAt: at, lastUpdatedAt: at,
      modelProvider: "DevEco Code",
      modelOverride: runtimeConfig.model,
      modelLabel: this.devecoCodeSessions.resolveModelLabel(runtimeConfig.model),
      reasoningEffort: runtimeConfig.reasoningEffort,
      permissionMode,
      scheduleId: input.scheduleId, scheduleRunId: input.scheduleRunId, hiddenAt: input.hiddenAt,
    }, () => this.checkDevecoCodeBinding(provider.id));
  }

  private async startPiAgentSession(
    input: StartSessionRequest,
  ): Promise<RemoteSession> {
    if (!this.piAgentClient) {
      throw new Error("PI Agent provider 未配置");
    }
    if (input.skillName || input.runtimeConfig?.permissionMode) {
      throw new Error("PI Agent 暂不支持 Skill 或单轮权限覆盖");
    }

    const sessionId = randomUUID();
    const workspacePath = input.workspacePath ?? process.cwd();
    const runtimeConfig = normalizeRuntimeConfig(input.runtimeConfig);
    runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
      this.runtimeModelCapabilities, "pi-agent", runtimeConfig.model,
      runtimeConfig.reasoningEffort, true, input.providerConfigId,
    );
    const createdAt = nowIso();

    const session: RemoteSession = {
      id: sessionId,
      provider: "pi-agent",
      providerConfigId: input.providerConfigId,
      providerDisplayName: input.providerDisplayName,
      title: createSessionTitle(input),
      latestPrompt: normalizeLatestPrompt(input.prompt),
      workspacePath,
      status: "starting",
      canResume: false,
      resumeStatus: undefined,
      command: "pi",
      args: ["agent-sdk"],
      prompt: input.prompt,
      scheduleId: input.scheduleId,
      scheduleRunId: input.scheduleRunId,
      hiddenAt: input.hiddenAt,
      forkedFromSessionId: input.forkedFromSessionId,
      modelProvider: "PI Agent",
      modelOverride: runtimeConfig.model,
      modelLabel: runtimeConfig.model,
      reasoningEffort: runtimeConfig.reasoningEffort,
      createdAt,
      lastUpdatedAt: createdAt,
    };

    this.sessionStore.saveSession(session);
    this.emitSessionStarted(session);
    this.emitSessionUserInput(sessionId, input.prompt);

    return (await this.executePiTurn({
      sessionId, workspacePath, prompt: input.prompt ?? '',
      model: runtimeConfig.model, reasoningEffort: runtimeConfig.reasoningEffort,
      providerConfig: input.providerConfig?.type === 'pi-agent' ? input.providerConfig : undefined,
    })) ?? session;
  }

  private async executePiTurn(input: Parameters<PiAgentRuntimeClient['startTurn']>[0]): Promise<RemoteSession | undefined> {
    const session = this.getSessionById(input.sessionId);
    const memoryContext = session ? memoryTurnContext(session, input.prompt, "pi-agent") : undefined;
    if (memoryContext) memoryContext.learningDisabled ||= !input.providerSessionId && Boolean(session?.forkedFromSessionId);
    const preparedMemory = memoryContext ? await prepareGatewayMemory(this.gatewayMemory, memoryContext) : undefined;
    const previous = this.piTurnStates.get(input.sessionId);
    this.piTurnStartPending.add(input.sessionId);
    try {
      const turn = await this.piAgentClient!.startTurn({ ...input, prompt: appendGatewayMemory(input.prompt, preparedMemory) });
      if (memoryContext) await this.recordMemoryDelivery(memoryContext, preparedMemory, turn.activeTurnId);
      const observed = this.piTurnStates.get(input.sessionId);
      // SDK 回调可能早于 startTurn 的 Promise 返回；终态不能被元数据改回 running。
      if (observed !== previous && observed?.id === turn.activeTurnId && observed.completed) {
        return this.sessionStore.getSessionById(input.sessionId);
      }
      return this.beginPiTurn(input.sessionId, turn, true);
    } catch (error) {
      const current = this.sessionStore.getSessionById(input.sessionId);
      const observed = this.piTurnStates.get(input.sessionId);
      if (current && !(observed !== previous && observed?.completed)) {
        const turn = { providerSessionId: current.providerSessionId ?? '',
          activeTurnId: current.activeTurnId ?? randomUUID() };
        this.beginPiTurn(input.sessionId, turn, true);
        this.handlePiAgentRuntimeEvent({ type: 'finished', sessionId: input.sessionId, ...turn,
          exitStatus: 'error', canResume: current.canResume });
      }
      throw error;
    } finally { this.piTurnStartPending.delete(input.sessionId); }
  }

  private beginPiTurn(sessionId: string, turn: { activeTurnId: string; providerSessionId: string }, explicit = false): RemoteSession | undefined {
    const session = this.sessionStore.getSessionById(sessionId);
    if (!session) return undefined;
    const known = this.piTurnStates.get(sessionId);
    if (session.activeTurnId === turn.activeTurnId && known?.id === turn.activeTurnId && !known.completed) return session;
    if (!explicit && ((session.activeTurnId && session.activeTurnId !== turn.activeTurnId)
      || (known?.id === turn.activeTurnId && known.completed)
      || (!isActiveSessionStatus(session.status) && !this.piTurnStartPending.has(sessionId)))) return session;
    this.piTurnStates.set(sessionId, { id: turn.activeTurnId, completed: false });
    const started = this.sessionStore.updateSession(sessionId, s => ({ ...s,
      status: 'running', activeTurnId: turn.activeTurnId,
      ...(turn.providerSessionId ? { providerSessionId: turn.providerSessionId } : {}),
      finishedAt: undefined, lastTurnStartedAt: s.lastTurnStartedAt ?? nowIso(),
      lastTurnFinishedAt: undefined, lastUpdatedAt: nowIso(),
    }));
    this.emitSessionOutput({ sessionId, stream: 'event', eventType: 'turn/started', chunk: '',
      jsonPayload: { sourceProvider: 'pi-agent', turnId: turn.activeTurnId,
        turn: { id: turn.activeTurnId, status: 'inProgress' } } });
    if (started) this.emitSessionStatus(started);
    return started;
  }

  private completePiTurn(session: RemoteSession, turnId: string, status: 'completed' | 'failed' | 'cancelled'): void {
    this.piTurnStates.set(session.id, { id: turnId, completed: true });
    const startedMs = Date.parse(session.lastTurnStartedAt ?? '');
    this.emitSessionOutput({ sessionId: session.id, stream: 'event', eventType: 'turn/completed', chunk: '',
      jsonPayload: { sourceProvider: 'pi-agent', turnId, turn: { id: turnId, status,
        ...(Number.isFinite(startedMs) ? { durationMs: Math.max(0, Date.now() - startedMs) } : {}) } } });
  }

  private handlePiAgentRuntimeEvent(event: PiAgentRuntimeEvent): void {
    const session = this.sessionStore.getSessionById(event.sessionId);
    if (!session) return;

    switch (event.type) {
      case "started":
        this.beginPiTurn(event.sessionId, event);
        break;
      case "status": {
        if (!session.activeTurnId || !isActiveSessionStatus(session.status)) break;
        const status = event.status === "running" ? "running" : "idle";
        const updated = this.sessionStore.updateSession(
          event.sessionId,
          (s) => ({
            ...s,
            status: status as RemoteSession["status"],
            lastUpdatedAt: nowIso(),
          }),
        );
        if (updated) this.emitSessionStatus(updated);
        break;
      }
      case "approval-requested": {
        const scope = event.approvalScope && /^[a-f0-9]{64}$/.test(event.approvalScope) ? event.approvalScope : undefined;
        const legacyRequestMethod = `pi-agent/${event.toolName}/${scope ?? event.backendRequestId}`;
        // Provider 绑定缺失或运行快照不匹配时保持旧精确范围，不能退化成跨Provider工具授权。
        const method = (!event.providerConfigId || event.providerConfigId === session.providerConfigId)
          ? piApprovalMethod(session.providerConfigId, event.toolName) : undefined;
        const requestMethod = method ?? legacyRequestMethod;
        const matchedRule = this.approvalStore.findMatchingRule({ workspacePath: session.workspacePath, requestMethod })
          ?? (scope ? this.approvalStore.findMatchingRule({ workspacePath: session.workspacePath, requestMethod: legacyRequestMethod }) : undefined);
        // 运行时确认接收后才记为自动批准，超时/取消不能伪装成策略放行成功。
        const autoApproved = Boolean(matchedRule && this.piAgentClient?.resolvePermission(event.backendRequestId, "approved"));
        const approval = this.approvalStore.createApproval({ sessionId: session.id,
          threadId: event.providerSessionId, turnId: session.activeTurnId,
          itemId: event.backendRequestId, backendRequestId: event.backendRequestId,
          summary: `PI Agent ${event.toolName} 请求授权`, reason: event.reason ?? "请确认工具执行",
          source: "event", requestMethod, command: event.command, rawEvent: stringifyPayload(event), autoApproved,
        });
        if (matchedRule) {
          const decision = autoApproved ? "approved" : "rejected";
          const resolved = this.approvalStore.resolveApproval(approval.id, decision,
            autoApproved ? "auto-approved-for-workspace" : "授权请求已过期或取消");
          if (resolved) this.emitApprovalResolved(session.id, resolved, decision);
          break;
        }
        const waiting = this.sessionStore.updateSession(session.id, current => ({ ...current,
          status: "waiting-approval", lastUpdatedAt: nowIso(),
        }));
        if (waiting) this.emitSessionStatus(waiting);
        this.emitApprovalRequested(session.id, approval);
        break;
      }
      case "approval-expired": {
        for (const approval of this.approvalStore.listApprovalsBySession(session.id)) {
          if (approval.status !== "pending" || approval.backendRequestId !== event.backendRequestId) continue;
          const resolved = this.approvalStore.resolveApproval(approval.id, "rejected", "授权请求已过期或取消");
          if (resolved) this.emitApprovalResolved(session.id, resolved, "rejected");
        }
        const updated = this.sessionStore.updateSession(session.id, current => ({ ...current,
          status: current.status === "waiting-approval"
            && !this.approvalStore.listApprovalsBySession(session.id).some(a => a.status === "pending")
            ? "running" : current.status,
        }));
        if (updated) this.emitSessionStatus(updated);
        break;
      }
      case "output": {
        const data = event.jsonPayload as Record<string, unknown> | undefined;
        if (typeof data?.turnId === 'string' && session.activeTurnId && data.turnId !== session.activeTurnId) break;
        if (!session.activeTurnId && !isActiveSessionStatus(session.status)) break;
        this.touchActiveTurn(event.sessionId, session.activeTurnId);
        this.emitSessionOutput({
          sessionId: event.sessionId,
          stream: event.eventType.includes("command") ? "stdout" : "event",
          chunk: event.chunk,
          eventType: event.eventType,
          jsonPayload: event.jsonPayload as Record<string, unknown> | undefined,
        });
        break;
      }
      case "finished": {
        const known = this.piTurnStates.get(session.id);
        if ((session.activeTurnId && session.activeTurnId !== event.activeTurnId)
          || (known?.id === event.activeTurnId && known.completed)
          || (!session.activeTurnId && !isActiveSessionStatus(session.status) && !this.piTurnStartPending.has(session.id))) break;
        const started = this.beginPiTurn(session.id, event) ?? session;
        const finalStatus =
          event.exitStatus === "completed" ? "completed"
            : event.exitStatus === "cancelled" ? "cancelled"
              : "failed";
        if (event.exitStatus === "error" && event.errorMessage) {
          this.emitSessionOutput({
            sessionId: event.sessionId,
            stream: "stderr",
            chunk: event.errorMessage,
            eventType: "error/pi-agent",
          });
        }
        const finished = this.sessionStore.updateSession(
          event.sessionId,
          (s) => ({
            ...s,
            status: finalStatus as RemoteSession["status"],
            activeTurnId: undefined,
            lastCompletedTurnId: event.activeTurnId,
            canResume: event.canResume === true,
            resumeStatus: event.canResume === true ? "resumable" : "history-only",
            finishedAt: nowIso(),
            lastTurnFinishedAt: nowIso(),
            lastUpdatedAt: nowIso(),
          }),
        );
        for (const approval of this.approvalStore.listApprovalsBySession(session.id)) {
          if (approval.status !== "pending") continue;
          const resolved = this.approvalStore.resolveApproval(approval.id, "rejected", "任务已结束");
          if (resolved) this.emitApprovalResolved(session.id, resolved, "rejected");
        }
        if (finished) {
          this.completePiTurn(started, event.activeTurnId, finalStatus);
          this.emitSessionStatus(finished);
          this.emitSessionFinished(finished, null);
        }
        break;
      }
    }
  }

  // -----------------------------------------------------------------------
  // DeepSeek Harness session lifecycle
  // -----------------------------------------------------------------------

  private async startDeepSeekHarnessSession(
    input: StartSessionRequest,
  ): Promise<RemoteSession> {
    if (!this.deepseekHarnessClient) {
      throw new Error("DeepSeek Harness provider 未配置");
    }

    const sessionId = randomUUID();
    const workspacePath = input.workspacePath ?? process.cwd();
    const runtimeConfig = normalizeRuntimeConfig(input.runtimeConfig);
    runtimeConfig.reasoningEffort = await resolveSupportedReasoningEffort(
      this.runtimeModelCapabilities, "deepseek-harness", runtimeConfig.model,
      runtimeConfig.reasoningEffort, true, input.providerConfigId,
    );
    const permissionMode = runtimeConfig.permissionMode ?? "ask";
    const remoteProvider = isRemoteDeepSeekProviderConfig(input.providerConfig);
    const createdAt = nowIso();

    const session: RemoteSession = {
      id: sessionId,
      provider: "deepseek-harness",
      providerConfigId: input.providerConfigId,
      providerDisplayName: input.providerDisplayName,
      agentPreset: input.agentPreset,
      title: createSessionTitle(input),
      latestPrompt: normalizeLatestPrompt(input.prompt),
      workspacePath,
      status: "starting",
      canResume: remoteProvider,
      resumeStatus: remoteProvider ? "resumable" : undefined,
      command: "dsh",
      args: [],
      prompt: input.prompt,
      scheduleId: input.scheduleId,
      scheduleRunId: input.scheduleRunId,
      hiddenAt: input.hiddenAt,
      forkedFromSessionId: input.forkedFromSessionId,
      modelProvider: "DeepSeek",
      modelOverride: runtimeConfig.model,
      modelLabel: runtimeConfig.model,
      reasoningEffort: runtimeConfig.reasoningEffort,
      permissionMode,
      createdAt,
      lastUpdatedAt: createdAt,
    };

    this.sessionStore.saveSession(session);
    this.emitSessionStarted(session);
    this.emitSessionUserInput(sessionId, input.prompt);

    const memoryContext = memoryTurnContext(session, input.prompt, "deepseek-harness");
    memoryContext.learningDisabled ||= Boolean(input.forkedFromSessionId);
    const preparedMemory = await prepareGatewayMemory(this.gatewayMemory, memoryContext);
    const providerPrompt = appendGatewayMemory(input.prompt, preparedMemory);
    const content = await buildDeepSeekHarnessPromptContent(providerPrompt, []);
    const turn = await this.deepseekHarnessClient
      .startTurn({
        sessionId,
        workspacePath,
        prompt: providerPrompt,
        model: runtimeConfig.model,
        reasoningEffort: runtimeConfig.reasoningEffort,
        agentPreset: input.agentPreset,
        permissionMode,
        skillName: input.skillName,
        content,
        providerConfig:
          input.providerConfig?.type === "deepseek-harness"
            ? input.providerConfig
            : undefined,
      })
      .catch((error: unknown) => {
        const failedSession = this.sessionStore.updateSession(
          sessionId,
          (s) => ({
            ...s,
            status: "failed" as const,
            finishedAt: nowIso(),
            lastUpdatedAt: nowIso(),
          }),
        );
        if (failedSession) {
          this.emitSessionStatus(failedSession);
          this.emitSessionFinished(failedSession, null);
        }
        throw error;
      });

    const resolvedAgentPreset = turn.agentPreset ?? input.agentPreset;
    const agentPresetName = await this.resolveDeepSeekHarnessAgentPresetName(
      input.providerConfig?.type === "deepseek-harness"
        ? input.providerConfig
        : undefined,
      resolvedAgentPreset,
    );

    const runningSession = this.sessionStore.updateSession(
      sessionId,
      (s) => ({
        ...s,
        status: "running" as const,
        providerSessionId: turn.providerSessionId,
        activeTurnId: turn.activeTurnId,
        agentPreset: resolvedAgentPreset,
        agentPresetName,
        lastUpdatedAt: nowIso(),
      }),
    );
    if (runningSession) {
      this.emitSessionStatus(runningSession);
    }
    // 记忆持久化期间可能收到终态，返回存储中的最新状态，避免复活会话。
    await this.recordMemoryDelivery(memoryContext, preparedMemory, turn.activeTurnId);
    return this.getSessionById(sessionId) ?? session;
  }

  private async resolveDeepSeekHarnessAgentPresetName(
    providerConfig: Extract<StoredProviderConfig, { type: "deepseek-harness" }> | undefined,
    agentPreset: string | undefined,
  ): Promise<string | undefined> {
    if (!providerConfig || !agentPreset || !this.deepseekHarnessClient) {
      return undefined;
    }
    try {
      const catalog = await this.deepseekHarnessClient.listAgentPresets(providerConfig);
      return catalog.presets.find((preset) => preset.id === agentPreset)?.name;
    } catch {
      // Preset 名称仅用于展示；会话已经由 Harness 创建成功时不能因目录刷新失败而回滚。
      return undefined;
    }
  }

  private handleDeepSeekHarnessRuntimeEvent(
    event: DeepSeekHarnessRuntimeEvent,
  ): void {
    const session = this.sessionStore.getSessionById(event.sessionId);
    if (!session) return;

    switch (event.type) {
      case "started":
      case "status": {
        const status = event.type === "started" ? "running" : event.status === "running" ? "running" : "idle";
        const updated = this.sessionStore.updateSession(
          event.sessionId,
          (s) => ({
            ...s,
            status: status as RemoteSession["status"],
            ...(event.type === "started"
              ? {
                  providerSessionId: event.providerSessionId,
                  activeTurnId: event.activeTurnId,
                }
              : {}),
            lastUpdatedAt: nowIso(),
          }),
        );
        if (updated) this.emitSessionStatus(updated);
        break;
      }
      case "output":
        this.touchActiveTurn(
          event.sessionId,
          isRecord(event.jsonPayload)
            && typeof event.jsonPayload.turnId === "string"
            ? event.jsonPayload.turnId
            : undefined,
        );
        this.emitSessionOutput({
          sessionId: event.sessionId,
          stream: event.eventType.includes("command") ? "stdout" : "event",
          chunk: event.chunk,
          eventType: event.eventType,
          jsonPayload: event.jsonPayload as Record<string, unknown> | undefined,
        });
        break;
      case "approval-requested": {
        const requestMethod = `deepseek-harness/${event.toolName}`;
        const priorApproved = this.approvalStore
          .listApprovalsBySession(session.id)
          .find(
            (approval) =>
              approval.status === "approved" &&
              approval.requestMethod === requestMethod,
          );
        const matchedRule = this.approvalStore.findMatchingRule({
          workspacePath: session.workspacePath,
          requestMethod,
          command: event.command,
        });
        const approval = this.approvalStore.createApproval({
          sessionId: session.id,
          threadId: event.providerSessionId,
          turnId: session.activeTurnId,
          itemId: event.backendRequestId,
          backendRequestId: event.backendRequestId,
          summary: `DeepSeek Harness ${event.toolName} 请求授权`,
          reason: event.reason ?? "DeepSeek Harness 请求人工授权",
          source: "event",
          requestMethod,
          command: event.command,
          rawEvent: stringifyPayload(event),
          autoApproved: matchedRule != null || priorApproved != null,
        });

        if (matchedRule || priorApproved) {
          void Promise.resolve(
            this.deepseekHarnessClient?.resolvePermission(
              event.backendRequestId,
              "approved",
            ),
          ).then((resolved) => {
            if (resolved !== true) {
              console.warn(
                `[gateway] DeepSeek Harness 自动授权请求已失效: sessionId=${session.id}`,
              );
            }
          }).catch((error: unknown) => {
            console.warn(
              `[gateway] DeepSeek Harness 自动授权响应失败: sessionId=${session.id} error=${compactErrorMessage(error)}`,
            );
          });

          const resolvedApproval =
            this.approvalStore.resolveApproval(
              approval.id,
              "approved",
              matchedRule
                ? "auto-approved-for-workspace"
                : "auto-approved-by-current-session",
            ) ?? approval;
          const resumedSession = this.sessionStore.updateSession(
            session.id,
            (existingSession) => ({
              ...existingSession,
              status: "running",
              lastUpdatedAt: nowIso(),
            }),
          );
          if (resumedSession) {
            this.emitSessionStatus(resumedSession);
          }
          this.emitApprovalResolved(session.id, resolvedApproval, "approved");
          break;
        }

        const waitingSession = this.sessionStore.updateSession(
          session.id,
          (existingSession) => ({
            ...existingSession,
            status: "waiting-approval",
            lastUpdatedAt: nowIso(),
          }),
        );
        if (waitingSession) {
          this.emitSessionStatus(waitingSession);
        }
        this.emitApprovalRequested(session.id, approval);
        break;
      }
      case "finished": {
        const finalStatus =
          event.exitStatus === "completed" ? "completed"
            : event.exitStatus === "cancelled" ? "cancelled"
              : "failed";
        if (event.exitStatus === "error" && event.errorMessage) {
          this.emitSessionOutput({
            sessionId: event.sessionId,
            stream: "stderr",
            chunk: event.errorMessage,
            eventType: "error/deepseek-harness",
          });
        }
        const finished = this.sessionStore.updateSession(
          event.sessionId,
          (s) => ({
            ...s,
            providerSessionId: event.providerSessionId,
            status: finalStatus as RemoteSession["status"],
            activeTurnId: undefined,
            finishedAt: nowIso(),
            lastTurnFinishedAt: nowIso(),
            lastUpdatedAt: nowIso(),
          }),
        );
        if (finished) {
          this.emitSessionStatus(finished);
          this.emitSessionFinished(finished, null);
        }
        break;
      }
    }
  }

  private async handleServerRequest(
    message: JsonRpcServerRequest,
  ): Promise<void> {
    const params = message.params ?? {};
    const threadId =
      typeof params.threadId === "string" ? params.threadId : undefined;
    const session = this.findSessionByThreadId(threadId);

    if (!session) {
      if (isApprovalRequestMethod(message.method)) {
        await this.respondToUnknownThreadRequest(
          message,
          threadId,
          { decision: "decline" },
        );
      } else if (message.method === "item/tool/requestUserInput") {
        await this.respondToUnknownThreadRequest(
          message,
          threadId,
          { answers: {} },
        );
      }
      return;
    }

    if (isApprovalRequestMethod(message.method)) {
      if (sessionTypeOf(session) === "assistant") {
        await this.appServerClient.respond(message.id, { decision: "decline" });
        console.warn(
          `[gateway] 日常助手越权请求已拒绝: sessionId=${session.id} turnId=${String(params.turnId ?? "unknown")} family=${codexApprovalRequestFamily(message.method)}`,
        );
        return;
      }
      const requestMethod = message.method;
      const command =
        typeof params.command === "string" ? params.command : undefined;
      const priorApproved = this.approvalStore
        .listApprovalsBySession(session.id)
        .find(
          (approval) =>
            approval.status === "approved" &&
            canReuseCodexApproval({
              priorRequestMethod: approval.requestMethod,
              nextRequestMethod: requestMethod,
            }),
        );
      const matchedRule = this.approvalStore.findMatchingRule({
        workspacePath: session.workspacePath,
        requestMethod,
        command,
      });
      const approval = this.approvalStore.createApproval({
        sessionId: session.id,
        threadId: String(params.threadId ?? ""),
        turnId: String(params.turnId ?? ""),
        itemId: String(params.itemId ?? ""),
        backendRequestId: message.id,
        summary: message.method,
        reason: String(params.reason ?? params.message ?? "Codex 请求人工授权"),
        source: "event",
        requestMethod,
        command,
        cwd: typeof params.cwd === "string" ? params.cwd : undefined,
        rawEvent: stringifyPayload(params),
        autoApproved: matchedRule != null || priorApproved != null,
      });

      if (matchedRule || priorApproved) {
        await this.appServerClient.respond(message.id, {
          decision: "accept",
        });

        const resolvedApproval =
          this.approvalStore.resolveApproval(
            approval.id,
            "approved",
            matchedRule
              ? "auto-approved-for-workspace"
              : "auto-approved-by-current-session",
          ) ?? approval;

        const resumedSession = this.sessionStore.updateSession(
          session.id,
          (existingSession) => ({
            ...existingSession,
            status: "running",
            lastUpdatedAt: nowIso(),
          }),
        );

        if (resumedSession) {
          this.emitSessionStatus(resumedSession);
        }

        this.emitApprovalResolved(session.id, resolvedApproval, "approved");
        return;
      }

      const waitingSession = this.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          status: "waiting-approval",
          lastUpdatedAt: nowIso(),
        }),
      );

      if (waitingSession) {
        this.emitSessionStatus(waitingSession);
      }

      this.emitApprovalRequested(session.id, approval);
      return;
    }

    if (message.method === "item/tool/requestUserInput") {
      const request = this.sessionInputs.receiveRpc(session.id, message.id, params);
      if (!request) {
        // 畸形题目不能伪造选项；空响应明确不提供答案，避免挂死原生工具。
        await this.appServerClient.respond(message.id, { answers: {} });
        return;
      }
      if (request.isBlocking && request.status === "pending") {
        const waiting = this.sessionStore.updateSession(session.id, (current) => ({
          ...current, activeTurnId: current.activeTurnId || request.turnId,
          status: "waiting-approval", lastUpdatedAt: nowIso(),
        }));
        if (waiting) this.emitSessionStatus(waiting);
      }
    }
  }

  private async respondToUnknownThreadRequest(
    message: JsonRpcServerRequest,
    threadId: string | undefined,
    result: Record<string, unknown>,
  ): Promise<void> {
    // 未知线程通常来自父子线程注册竞态或已删除会话。不能静默丢弃，
    // 否则 app-server 会一直等待；日志只保留路由字段，不记录命令和输入正文。
    console.warn(
      `[gateway] 拒绝无法归属会话的 Codex 请求: method=${message.method} threadId=${threadId ?? "unknown"}`,
    );
    try {
      await this.appServerClient.respond(message.id, result);
    } catch (error) {
      console.warn(
        `[gateway] 回应未知 Codex 请求失败: method=${message.method} threadId=${threadId ?? "unknown"} error=${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private handleNotification(message: JsonRpcNotification, recovery?: { timestamp: string; skipOutput: boolean }): void {
    const params = message.params ?? {};
    const threadId =
      typeof params.threadId === "string" ? params.threadId : undefined;
    const session = this.findSessionByThreadId(threadId);

    if (!session) {
      return;
    }

    // 子 Agent 的 RPC 完成通知同样需要结算主会话问答，再转入子线程流水。
    if (message.method === "serverRequest/resolved") {
      this.sessionInputs.resolveNative(session.id, params.requestId);
      return;
    }
    if (threadId && threadId !== getProviderSessionId(session)) {
      this.handleSubagentNotification(session.id, threadId, message);
      return;
    }

    if (!recovery && this.sessionReconciliation.ignoreLateNotification(session.id, message)) return;

    if (!recovery && (message.method === "thread/compacted"
      || (message.method === "item/completed" && isRecord(params.item)
        && params.item.type === "contextCompaction" && params.item.status !== "failed"
        && params.item.status !== "cancelled"))) {
      // 压缩摘要可能保留旧记忆，保留版本记录才能在后续纠正或遗忘时通知失效。
      void this.resetMemoryContext(session, true);
    }

    if (["item/started", "item/completed"].includes(message.method)) this.sessionInputs.observeUserMessage(session.id, params);
    const questionRequest = ["item/started", "item/completed"].includes(message.method)
      ? this.sessionInputs.receiveAsync(session.id, params, recovery?.timestamp) : undefined;

    const turnId = extractTurnId(params);
    const startedAt = message.method === "turn/started"
      ? normalizeCodexTurnTimestamp(isRecord(params.turn) ? params.turn.startedAt : undefined)
      : undefined;
    const obsoleteStart = message.method === "turn/started"
      && (!turnId || isObsoleteCodexTurnStart(session, turnId, startedAt));
    const staleTerminalEvent = Boolean(
      turnId && session.activeTurnId && turnId !== session.activeTurnId
      && (message.method === "turn/completed"
        || message.method === "thread/status/changed"),
    );
    if (!recovery && !obsoleteStart && !staleTerminalEvent) {
      this.sessionReconciliation.observe(session, message);
      // 在展示裁剪之前保存原生累积差异；回放与子线程不能重新拍摄主轮次文件。
      this.turnFileUndo?.observe(session, message.method, params);
    }
    if (message.method === "turn/started" && turnId && !obsoleteStart) {
      // 自动目标续跑不会经过 Gateway 的 turn/start 请求，必须从通知建立新轮次。
      const nextSession = markCodexTurnStarted(session, turnId, startedAt, nowIso());
      if (nextSession !== session) {
        this.sessionStore.saveSession(nextSession);
        this.emitSessionStatus(nextSession);
      }
    }

    // 网关统一把底层结构化事件原样透传，App 只需要按 eventType 和 chunk 做显示。
    if (message.method === "item/agentMessage/delta") {
      this.touchActiveTurn(session.id, turnId);
      this.emitSessionOutput({
        sessionId: session.id,
        stream: "event",
        chunk: String(params.delta ?? ""),
        format: "jsonl",
        eventType: message.method,
        jsonPayload: params,
      });
      return;
    }

    if (message.method === "item/commandExecution/outputDelta") {
      this.touchActiveTurn(session.id, turnId);
      this.emitSessionOutput({
        sessionId: session.id,
        stream: "stdout",
        chunk: String(params.delta ?? ""),
        format: "jsonl",
        eventType: message.method,
        jsonPayload: params,
      });
      return;
    }

    if (message.method === "thread/status/changed" && !staleTerminalEvent) {
      const status = (params.status as { type?: string } | undefined)?.type;
      if (status === "active" && isTerminalSessionStatus(session.status)) {
        // Codex 可能在轮次结束后因残留命令再次上报线程 active。
        // 没有新 turn/start 时不能跨越终态边界，否则 App 会长期显示“同步中”。
        return;
      }
      // resume 的 idle 描述旧线程，不代表尚未发送的新任务已经完成。
      const preparingIdle = status === "idle"
        && session.status === "starting"
        && !session.activeTurnId
        && this.turnLock.isLocked(session.id);
      const preparingActive = status === "active"
        && session.status === "starting"
        && !session.activeTurnId
        && this.startupOperations.get(session.id)?.stage === "preparing";
      const isTerminalStatusEvent = !preparingIdle
        && (status === "idle" || status === "systemError");
      const nextStatus =
        status === "systemError"
          ? "failed"
          : status === "idle" && !preparingIdle && isActiveSessionStatus(session.status)
            ? "completed"
            : status === "active" && !preparingActive
              ? "running"
              : session.status;
      const finishedAt =
        isTerminalStatusEvent && isActiveSessionStatus(session.status)
          ? nowIso()
          : undefined;

      const updatedSession = this.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          status: nextStatus,
          activeTurnId: isTerminalStatusEvent
            ? undefined
            : existingSession.activeTurnId,
          pendingReconciliationTurnId: isTerminalStatusEvent && isActiveSessionStatus(session.status)
            ? existingSession.activeTurnId ?? existingSession.pendingReconciliationTurnId
            : existingSession.pendingReconciliationTurnId,
          lastCompletedTurnId: isTerminalStatusEvent
            ? isActiveSessionStatus(session.status)
              ? turnId ?? existingSession.activeTurnId ?? existingSession.lastCompletedTurnId
              : existingSession.lastCompletedTurnId ?? turnId
            : existingSession.lastCompletedTurnId,
          finishedAt: finishedAt ?? existingSession.finishedAt,
          lastTurnFinishedAt: finishedAt ?? existingSession.lastTurnFinishedAt,
          lastUpdatedAt: finishedAt ?? nowIso(),
          exitCode:
            status === "systemError" ? 1 : (existingSession.exitCode ?? undefined),
        }),
      );

      if (updatedSession) {
        this.emitSessionStatus(updatedSession);
        if (isTerminalStatusEvent && isActiveSessionStatus(session.status)) {
          if (status === "idle") {
            this.emitCompletedSessionPlanIfNeeded(
              session.id,
              extractTurnId(params) ?? session.activeTurnId,
            );
          }
          this.emitSessionFinished(
            updatedSession,
            status === "systemError" ? 1 : 0,
          );
        }
      }
    }

    if (message.method === "model/rerouted") {
      const toModel =
        typeof params.toModel === "string" ? params.toModel.trim() : "";
      if (toModel.length > 0) {
        const updatedSession = this.sessionStore.updateSession(
          session.id,
          (existingSession) => ({
            ...existingSession,
            modelLabel: toModel,
            lastUpdatedAt: nowIso(),
          }),
        );

        if (updatedSession) {
          this.emitSessionStatus(updatedSession);
        }
      }
    }

    // 底层大多数运行态事件都会带 turnId。
    // 这里统一做一次活动轮刷新，避免只依赖 turn/start 返回值，
    // 也兼容网关运行中途接回老会话时由实时事件把 activeTurnId 重新补齐。
    if (!obsoleteStart && !staleTerminalEvent) {
      this.touchActiveTurn(session.id, turnId);
    }
    this.captureGeneratedImageEvent(session, message.method, params);

    if (message.method === "turn/plan/updated") {
      const planPayload = normalizeSessionPlanUpdatedPayload(session.id, params);
      if (planPayload) {
        this.emitSessionPlanUpdated(planPayload);
      }
    }

    const subagentPayload = normalizeSessionSubagentsUpdatedPayload(
      session.id,
      message.method,
      params,
      threadId ?? getProviderSessionId(session),
      this.latestSubagentsBySessionId.get(session.id),
    );
    const subagentItem = isRecord(params.item) ? params.item : undefined;
    if (subagentPayload) {
      this.emitSessionSubagentsUpdated(subagentPayload);
      if (
        subagentItem?.type === "subAgentActivity" ||
        subagentItem?.type === "collabAgentToolCall"
      ) {
        this.requestSessionSubagentRefresh(
          subagentPayload.sessionId,
          subagentPayload.agents.map((agent) => agent.id),
        );
      }
    } else if (
      subagentItem?.type === "collabAgentToolCall" &&
      firstText(subagentItem, ["tool"], 80)?.toLowerCase() === "wait"
    ) {
      // Codex 的无目标 wait 不带 receiverThreadIds，需要主动刷新现有活动 Agent。
      const latest = this.latestSubagentsBySessionId.get(session.id);
      const targetIds = collabAgentIds(subagentItem);
      this.requestSessionSubagentRefresh(
        session.id,
        targetIds.length > 0
          ? targetIds
          : (latest?.agents ?? [])
              .filter((agent) => !isTerminalSubagentStatus(agent.status))
              .map((agent) => agent.id),
      );
    }

    if (message.method === "turn/completed" && !staleTerminalEvent) {
      const turn = params.turn as { status?: string } | undefined;
      const wasActive = isActiveSessionStatus(session.status);
      const reconcileTerminal = wasActive || recovery !== undefined;
      const finishedAt = reconcileTerminal ? recovery?.timestamp ?? nowIso() : undefined;
      const completedTurnId = extractTurnId(params);
      if (completedTurnId) {
        // 当前 Codex 版本可能不通过 app-server 上报图片项，轮次完成后从本轮新增归档回退提取。
        void this.captureGeneratedImagesFromArchive(
          session,
          completedTurnId,
        );
      } else {
        this.forgetGeneratedImageSnapshot(session.id, undefined);
      }
      const finishedSession = this.sessionStore.updateSession(
        session.id,
        (existingSession) => ({
          ...existingSession,
          status: reconcileTerminal
            ? mapTurnStatusToSessionStatus(turn?.status)
            : existingSession.status,
          activeTurnId: undefined,
          pendingReconciliationTurnId: undefined,
          lastCompletedTurnId: reconcileTerminal
            ? completedTurnId ?? existingSession.activeTurnId ?? existingSession.lastCompletedTurnId
            : existingSession.lastCompletedTurnId ?? completedTurnId,
          finishedAt: finishedAt ?? existingSession.finishedAt,
          lastTurnFinishedAt: finishedAt ?? existingSession.lastTurnFinishedAt,
          // 完成时间属于原生轮次，快照版本时间属于本次修复，避免客户端丢弃较旧快照。
          lastUpdatedAt: recovery ? nowIso() : finishedAt ?? existingSession.lastUpdatedAt,
          ...(recovery ? { exitCode: turn?.status === "failed" ? 1 : 0 } : {}),
        }),
      );

      if (finishedSession && reconcileTerminal) {
        this.emitSessionStatus(finishedSession);
        if (finishedSession.status === "completed") {
          this.emitCompletedSessionPlanIfNeeded(
            session.id,
            extractTurnId(params),
          );
        }
        // idle 已发过相同终态时只修正元数据与输出，避免重复触发完成通知。
        if (wasActive || finishedSession.status !== session.status) {
          this.emitSessionFinished(finishedSession, turn?.status === "failed" ? 1 : 0);
        }
      }
    }

    const memoryCitation = message.method === "item/completed"
      ? normalizeSessionMemoryCitation(session.id, params)
      : undefined;
    let compactPayload = compactSessionOutput(message.method, params);
    if (compactPayload) {
      compactPayload = this.appendGeneratedImagesToAgentMessage(
        session,
        message.method,
        compactPayload,
      );
    }
    if (
      compactPayload &&
      message.method === "item/completed" &&
      isRecord(compactPayload.item)
    ) {
      compactPayload = {
        ...compactPayload,
        item: attachInlineVisualizationBlocks(compactPayload.item),
      };
    }
    if (questionRequest && compactPayload && isRecord(compactPayload.item)) {
      compactPayload = { ...compactPayload, item: { ...compactPayload.item,
        inputRequest: this.inputRequestStore.getById(questionRequest.id) ?? questionRequest } };
    }
    if (compactPayload && !recovery?.skipOutput) {
      this.emitSessionOutput({
        sessionId: session.id,
        stream: "event",
        chunk: stringifyPayload(compactPayload),
        format: "jsonl",
        eventType: message.method,
        jsonPayload: compactPayload,
      });
    }
    if (memoryCitation) {
      this.emitSessionMemoryCitation(memoryCitation);
    }
  }

  private handleSubagentNotification(
    sessionId: string,
    threadId: string,
    message: JsonRpcNotification,
  ): void {
    const latest = this.latestSubagentsBySessionId.get(sessionId);
    const agent = latest?.agents.find((item) => item.threadId === threadId);
    if (!latest || !agent) {
      // 已能通过父子线程索引定位会话，但快照可能仍处于启动竞态。
      // 此时宁可暂缓展示，也不能让子线程终态覆盖父会话状态。
      return;
    }

    const params = message.params ?? {};
    const turnId = extractTurnId(params) ?? agent.turnId;
    const updatedAt = nowIso();
    let status = agent.status;
    let activityType = agent.activityType;
    let activitySummary = agent.activitySummary;

    if (message.method === "item/agentMessage/delta") {
      const delta = String(params.delta ?? "");
      this.emitSessionSubagentOutput({
        sessionId,
        threadId,
        agentId: agent.id,
        stream: "event",
        chunk: delta,
        format: "jsonl",
        eventType: message.method,
        jsonPayload: params,
      });
      activityType = "message";
      activitySummary = normalizeOptionalText(delta, 160) ?? activitySummary;
    } else if (message.method === "item/commandExecution/outputDelta") {
      const delta = String(params.delta ?? "");
      this.emitSessionSubagentOutput({
        sessionId,
        threadId,
        agentId: agent.id,
        stream: "stdout",
        chunk: delta,
        format: "jsonl",
        eventType: message.method,
        jsonPayload: params,
      });
      activityType = "command";
    } else {
      let compactPayload = compactSessionOutput(message.method, params);
      if (
        compactPayload &&
        message.method === "item/completed" &&
        isRecord(compactPayload.item)
      ) {
        compactPayload = {
          ...compactPayload,
          item: attachInlineVisualizationBlocks(compactPayload.item),
        };
      }
      if (compactPayload) {
        this.emitSessionSubagentOutput({
          sessionId,
          threadId,
          agentId: agent.id,
          stream: "event",
          chunk: stringifyPayload(compactPayload),
          format: "jsonl",
          eventType: message.method,
          jsonPayload: compactPayload,
        });
      }
      const activity = extractSubagentActivity([params], updatedAt);
      if (activity) {
        activityType = activity.activityType;
        activitySummary = activity.activitySummary;
      }
    }

    // 历史输出仍保留在子线程详情，但旧轮次不能改写当前状态或活动摘要。
    const incomingTurnId = extractTurnId(params);
    const turn = isRecord(params.turn) ? params.turn : undefined;
    const startedAt = normalizeTimestamp(turn?.startedAt);
    if (message.method === "turn/started") {
      if (!incomingTurnId
        || (agent.turnStartedAt && startedAt && startedAt < agent.turnStartedAt)
        || (incomingTurnId === agent.turnId
          && (agent.turnStartedAt || agent.awaitingTurnStart
            || isTerminalSubagentStatus(agent.status) || agent.status === "interrupted"))) return;
      status = "running";
      activityType = "starting";
      activitySummary = "子 Agent 正在处理任务";
    } else if (agent.awaitingTurnStart
      || (incomingTurnId && agent.turnId && incomingTurnId !== agent.turnId)) {
      return;
    } else if (message.method === "thread/status/changed") {
      status = subagentThreadStatus(params.status, agent.status);
      // 线程 active 也可能来自上一轮残留命令；只有新 turn/started 或再次派活可跨终态。
      if (status === "running" && isTerminalSubagentStatus(agent.status)) return;
      // 无轮次 idle 无法区分上一轮与当前轮，已知轮次由 turn/completed 确认结束。
      if (status === "completed" && !incomingTurnId
        && (agent.turnId || agent.activityType === "starting")) return;
      if (status === "completed") {
        activityType = "completed";
        activitySummary = "子 Agent 已完成";
      } else if (status === "failed") {
        activityType = "failed";
        activitySummary = "子 Agent 执行失败";
      } else if (status === "running") {
        activityType = agent.activityType ?? "starting";
      }
    } else if (message.method === "turn/completed") {
      status = normalizeSubagentStatus(turn?.status ?? "completed");
      activityType = status === "interrupted" ? "interrupted" : status === "failed" ? "failed" : "completed";
      activitySummary = status === "failed"
        ? "子 Agent 执行失败"
        : status === "interrupted" ? "子 Agent 已中断"
        : "子 Agent 已完成";
    }

    if (
      status === agent.status &&
      activityType === agent.activityType &&
      activitySummary === agent.activitySummary &&
      turnId === agent.turnId &&
      !(message.method === "turn/started" && agent.awaitingTurnStart)
    ) {
      return;
    }

    this.emitSessionSubagentsUpdated({
      ...latest,
      agents: [{
        ...agent,
        status,
        ...(turnId ? { turnId } : {}),
        ...(message.method === "turn/started" ? {
          awaitingTurnStart: false,
          toolCallCount: undefined,
          lastToolActivityAt: undefined,
          ...(startedAt ? { turnStartedAt: startedAt } : {}),
        } : {}),
        ...(activityType ? { activityType } : {}),
        ...(activitySummary ? { activitySummary } : {}),
        lastActivityAt: updatedAt,
        updatedAt,
      }],
    });
  }

  private generatedImageSnapshotKey(sessionId: string, turnId: string): string {
    return `${sessionId}:${turnId}`;
  }

  private async captureGeneratedImageArchiveCursor(
    providerSessionId: string,
  ): Promise<CodexArchiveCursor> {
    try {
      return (
        (await this.importService.captureArchiveCursorByThreadId(
          providerSessionId,
        )) ?? { offset: 0, partialLine: "" }
      );
    } catch {
      // 新 thread 的归档文件可能尚未创建，轮次结束时会从 offset=0 再尝试定位。
      return { offset: 0, partialLine: "" };
    }
  }

  private rememberGeneratedImageSnapshot(
    sessionId: string,
    turnId: string | undefined,
    snapshot: GeneratedImageSnapshot,
  ): void {
    if (!turnId) {
      return;
    }

    this.generatedImageSnapshots.set(
      this.generatedImageSnapshotKey(sessionId, turnId),
      snapshot,
    );
  }

  private rememberGeneratedImageArchiveCursor(
    sessionId: string,
    turnId: string | undefined,
    cursor: CodexArchiveCursor,
  ): void {
    if (!turnId) {
      return;
    }
    this.generatedImageArchiveCursors.set(
      this.generatedImageSnapshotKey(sessionId, turnId),
      cursor,
    );
  }

  private forgetGeneratedImageSnapshot(
    sessionId: string,
    turnId: string | undefined,
  ): void {
    if (!turnId) {
      return;
    }

    this.generatedImageSnapshots.delete(
      this.generatedImageSnapshotKey(sessionId, turnId),
    );
    this.capturedGeneratedImages.delete(
      this.generatedImageSnapshotKey(sessionId, turnId),
    );
    this.generatedImageArchiveCursors.delete(
      this.generatedImageSnapshotKey(sessionId, turnId),
    );
  }

  private captureGeneratedImageEvent(
    session: RemoteSession,
    eventType: string,
    params: Record<string, unknown>,
  ): void {
    if (eventType !== "item/started" && eventType !== "item/completed") {
      return;
    }

    const item = params.item;
    if (!isRecord(item) || item.type !== "imageGeneration") {
      return;
    }

    const turnId = extractTurnId(params) ?? session.activeTurnId;
    if (!turnId) {
      return;
    }

    const result = parseGeneratedImageBase64(item.result);
    if (!result) {
      return;
    }

    this.captureGeneratedImageResult(session, turnId, {
      imageId:
        typeof item.id === "string" && item.id.trim()
          ? item.id.trim()
          : result.sha256,
      revisedPrompt:
        typeof item.revisedPrompt === "string" && item.revisedPrompt.trim()
          ? item.revisedPrompt.trim()
          : undefined,
      result,
    });
  }

  // 助手会话对外的 workspacePath 为空，实际执行目录在私有运行时目录；
  // 生成图片必须写到与图片代理（session-image.ts）读取一致的目录，否则 Console 显示不出来。
  private generatedImageWorkspacePath(session: RemoteSession): string {
    return sessionTypeOf(session) === "assistant"
      ? this.assistantSessionRuntime.workspacePath(session.id)
      : session.workspacePath;
  }

  private captureGeneratedImageResult(
    session: RemoteSession,
    turnId: string,
    image: {
      imageId: string;
      revisedPrompt?: string;
      timestamp?: string;
      result: GeneratedImageResult;
    },
  ): void {
    const result = image.result;

    const key = this.generatedImageSnapshotKey(session.id, turnId);
    const captured = this.capturedGeneratedImages.get(key) ?? new Map();
    if (captured.has(result.sha256)) {
      return;
    }
    if (captured.size >= MAX_GENERATED_IMAGES_PER_TURN) {
      console.warn(
        `[gateway] 会话 ${session.id} 本轮生成图片超过 ${MAX_GENERATED_IMAGES_PER_TURN} 张，已忽略后续图片。`,
      );
      return;
    }

    let relativePath = "";
    let historyAvailable = false;
    try {
      const persisted = persistGeneratedImageResult({
        workspacePath: this.generatedImageWorkspacePath(session),
        sessionId: session.id,
        result,
      });
      relativePath = persisted.relativePath;
      historyAvailable = true;
      captured.set(result.sha256, {
        sha256: result.sha256,
        relativePath,
      });
    } catch (error) {
      console.warn(
        `[gateway] 生成图片落盘失败 session=${session.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    captured.set(result.sha256, {
      sha256: result.sha256,
      relativePath,
    });
    this.capturedGeneratedImages.set(key, captured);

    const payload: SessionGeneratedImagePayload = {
      sessionId: session.id,
      turnId,
      imageId: image.imageId,
      sha256: result.sha256,
      mimeType: result.mimeType,
      byteSize: result.byteSize,
      relativePath,
      ...(image.revisedPrompt
        ? { revisedPrompt: image.revisedPrompt }
        : {}),
      ...(result.byteSize <= MAX_DIRECT_GENERATED_IMAGE_BYTES
        ? { base64: result.bytes.toString("base64") }
        : {}),
      historyAvailable,
    };
    this.emitSessionGeneratedImage(payload, image.timestamp);
  }

  private async captureGeneratedImagesFromArchive(
    session: RemoteSession,
    turnId: string,
  ): Promise<void> {
    const key = this.generatedImageSnapshotKey(session.id, turnId);
    let cursor = this.generatedImageArchiveCursors.get(key);
    if (!cursor) {
      this.forgetGeneratedImageSnapshot(session.id, turnId);
      return;
    }

    try {
      for (
        let readCount = 0;
        readCount < GENERATED_IMAGE_ARCHIVE_MAX_READS;
        readCount += 1
      ) {
        const increment =
          await this.importService.loadGeneratedImageIncrementByThreadId(
            getProviderSessionId(session),
            {
              ...cursor,
              maxBytes: GENERATED_IMAGE_ARCHIVE_BYTES_PER_READ,
            },
          );
        if (!increment) {
          break;
        }
        cursor = {
          archivePath: increment.archivePath,
          offset: increment.nextOffset,
          partialLine: increment.partialLine,
          discardingOversizedLine: increment.discardingOversizedLine,
        };
        this.generatedImageArchiveCursors.set(key, cursor);

        for (const image of increment.images) {
          if (image.turnId !== turnId) {
            continue;
          }
          this.captureGeneratedImageResult(session, turnId, image);
          if (
            (this.capturedGeneratedImages.get(key)?.size ?? 0) >=
            MAX_GENERATED_IMAGES_PER_TURN
          ) {
            break;
          }
        }

        if (
          !increment.hasMore ||
          (this.capturedGeneratedImages.get(key)?.size ?? 0) >=
            MAX_GENERATED_IMAGES_PER_TURN
        ) {
          break;
        }
      }
    } catch (error) {
      console.warn(
        `[gateway] 生成图片归档回退读取失败 session=${session.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.forgetGeneratedImageSnapshot(session.id, turnId);
    }
  }

  private appendGeneratedImagesToAgentMessage(
    session: RemoteSession,
    eventType: string | undefined,
    jsonPayload: Record<string, unknown>,
  ): Record<string, unknown> {
    if (eventType !== "item/completed") {
      return jsonPayload;
    }

    const item = jsonPayload.item;
    if (
      !isRecord(item) ||
      item.type !== "agentMessage" ||
      typeof item.text !== "string"
    ) {
      return jsonPayload;
    }

    const turnId =
      typeof jsonPayload.turnId === "string"
        ? jsonPayload.turnId
        : session.activeTurnId;
    if (!turnId) {
      return jsonPayload;
    }

    const key = this.generatedImageSnapshotKey(session.id, turnId);
    const snapshot = this.generatedImageSnapshots.get(key);
    const capturedPaths = [
      ...(this.capturedGeneratedImages.get(key)?.values() ?? []),
    ]
      .map((image) => image.relativePath)
      .filter((relativePath) => relativePath.length > 0);
    if (!snapshot && capturedPaths.length === 0) {
      return jsonPayload;
    }

    const relativePaths = capturedPaths.length > 0
      ? capturedPaths
      : this.generatedImageCollector.collectNewImages({
          sessionId: session.id,
          workspacePath: this.generatedImageWorkspacePath(session),
          snapshot: snapshot!,
        });
    if (relativePaths.length === 0) {
      return jsonPayload;
    }

    this.generatedImageSnapshots.delete(key);
    this.capturedGeneratedImages.delete(key);
    const markdownImages = relativePaths
      .map((relativePath, index) => `![生成图片 ${index + 1}](${relativePath})`)
      .join("\n\n");

    return {
      ...jsonPayload,
      item: {
        ...item,
        text: `${item.text.trimEnd()}\n\n${markdownImages}`,
      },
    };
  }

  private touchActiveTurn(sessionId: string, turnId: string | undefined): void {
    if (!turnId) {
      return;
    }

    const session = this.sessionStore.getSessionById(sessionId);
    // 有活动 ID 时只允许明确的 started 切轮；相同输出也不能触发快照写放大。
    if (!session || !isActiveSessionStatus(session.status)
      || session.activeTurnId === turnId
      || ((session.provider ?? "codex") === "codex"
        && (session.activeTurnId || session.lastCompletedTurnId === turnId))) {
      return;
    }
    const updatedSession = this.sessionStore.saveSession({
      ...session,
      activeTurnId: turnId,
      lastUpdatedAt: nowIso(),
    });
    this.emitSessionStatus(updatedSession);
  }

  private async refreshSessionModelMetadata(sessionId: string): Promise<void> {
    const session = this.getSessionById(sessionId);
    const metadata = await this.importService.loadMetadataByThreadId(
      session ? getProviderSessionId(session) : sessionId,
    );
    if (!metadata?.modelLabel && !metadata?.modelProvider) {
      return;
    }

    const updatedSession = this.sessionStore.updateSession(
      sessionId,
      (existingSession) => {
        const modelLabel = metadata.modelLabel ?? existingSession.modelLabel;
        const modelProvider =
          metadata.modelProvider ?? existingSession.modelProvider;
        if (
          existingSession.modelLabel === modelLabel &&
          existingSession.modelProvider === modelProvider
        ) {
          return existingSession;
        }

        return {
          ...existingSession,
          modelLabel,
          modelProvider,
          lastUpdatedAt: nowIso(),
        };
      },
    );

    if (updatedSession) {
      this.emitSessionStatus(updatedSession);
    }
  }

  private isExternalCodexImportSession(
    session: RemoteSession | undefined,
  ): session is RemoteSession {
    if (!session || session.provider !== "codex") {
      return false;
    }

    if (!session.providerSessionId?.trim()) {
      return false;
    }

    return session.args.some((arg) =>
      ["history/import", "thread/import", "history/replay"].includes(arg),
    );
  }

  private getOrCreateExternalSessionSyncState(
    sessionId: string,
  ): ExternalSessionSyncState {
    const existingState = this.externalSessionSyncStates.get(sessionId);
    if (existingState) {
      return existingState;
    }

    const session = this.getSessionById(sessionId);
    const providerSessionId = session ? getProviderSessionId(session) : sessionId;
    const persistedCursor =
      this.externalSyncCursorStore?.get(providerSessionId);
    const recentEntries = this.historyStore.listRecentEntries(sessionId, 200);
    const cursorTimestampMs = recentEntries.reduce(
      (latest, entry) => Math.max(latest, messageTimestampMs(entry.message)),
      0,
    );
    const state: ExternalSessionSyncState = {
      subscriptionCount: 0,
      archivePath: persistedCursor?.archivePath,
      offset: persistedCursor?.offset ?? 0,
      partialLine: persistedCursor?.partialLine ?? "",
      cursorTimestampMs,
      cursorBootstrapped: Boolean(persistedCursor),
      seenEventKeys: new Set(
        recentEntries.map((entry) => serverMessageDedupeKey(entry.message)),
      ),
      seenAgentMessageSemanticKeys: this.collectAgentMessageSemanticKeys(
        recentEntries,
      ),
      syncing: false,
      idlePolls: 0,
    };
    this.externalSessionSyncStates.set(sessionId, state);
    return state;
  }

  private scheduleExternalSessionSync(sessionId: string, delayMs: number): void {
    const state = this.externalSessionSyncStates.get(sessionId);
    if (!state || state.subscriptionCount <= 0 || state.timer) {
      return;
    }

    state.timer = setTimeout(() => {
      state.timer = undefined;
      void this.runExternalSessionSync(sessionId);
    }, delayMs);
    (state.timer as { unref?: () => void }).unref?.();
  }

  private async runExternalSessionSync(sessionId: string): Promise<void> {
    const state = this.externalSessionSyncStates.get(sessionId);
    if (!state || state.subscriptionCount <= 0) {
      return;
    }

    const appendedCount = await this.pollExternalSessionArchive(
      sessionId,
      state,
    );
    const currentState = this.externalSessionSyncStates.get(sessionId);
    if (!currentState || currentState.subscriptionCount <= 0) {
      return;
    }

    const delayMs =
      appendedCount > 0 ||
      currentState.idlePolls < EXTERNAL_SYNC_IDLE_BACKOFF_POLLS
        ? EXTERNAL_SYNC_ACTIVE_INTERVAL_MS
        : EXTERNAL_SYNC_IDLE_INTERVAL_MS;
    this.scheduleExternalSessionSync(sessionId, delayMs);
  }

  private async pollExternalSessionArchive(
    sessionId: string,
    state: ExternalSessionSyncState,
  ): Promise<number> {
    if (state.syncing) {
      return 0;
    }

    const session = this.getSessionById(sessionId);
    if (!this.isExternalCodexImportSession(session)) {
      return 0;
    }

    state.syncing = true;
    let appendedCount = 0;
    let hasMore = false;
    try {
      if (
        this.externalSyncCursorStore &&
        !state.cursorBootstrapped &&
        !(await this.bootstrapExternalSessionSyncCursor(session, state))
      ) {
        return 0;
      }

      for (
        let readCount = 0;
        readCount < EXTERNAL_SYNC_MAX_READS_PER_TICK;
        readCount += 1
      ) {
        const increment = await this.importService.loadReplayIncrementByThreadId(
          getProviderSessionId(session),
          {
            archivePath: state.archivePath,
            offset: state.offset,
            partialLine: state.partialLine,
            state: state.parseState,
            maxBytes: EXTERNAL_SYNC_MAX_BYTES_PER_READ,
          },
        );

        if (!increment) {
          break;
        }

        state.archivePath = increment.archivePath;
        state.offset = increment.nextOffset;
        state.partialLine = increment.partialLine;
        state.parseState = increment.state;
        state.cursorBootstrapped = true;
        this.saveExternalSessionSyncCursor(session, state);
        hasMore = increment.hasMore;

        appendedCount += this.appendExternalReplayEvents(
          sessionId,
          state,
          increment.events,
          {
            latestPrompt: increment.latestPrompt,
            modelLabel: increment.metadata?.modelLabel,
            modelProvider: increment.metadata?.modelProvider,
          },
        );

        if (!increment.hasMore) {
          break;
        }
      }
    } catch (error) {
      console.warn(
        "[gateway] Codex external session sync failed:",
        error instanceof Error ? error.message : error,
      );
    } finally {
      state.syncing = false;
      state.idlePolls = appendedCount > 0 || hasMore ? 0 : state.idlePolls + 1;
    }

    return appendedCount;
  }

  private saveImportedReplayCursor(
    providerSessionId: string,
    replay: ImportedSessionReplay,
  ): void {
    if (
      !this.externalSyncCursorStore ||
      typeof replay.archiveOffset !== "number" ||
      !Number.isFinite(replay.archiveOffset)
    ) {
      return;
    }

    this.externalSyncCursorStore.upsert(providerSessionId, {
      archivePath: replay.archivePath,
      offset: replay.archiveOffset,
      partialLine: replay.archivePartialLine ?? "",
    });
  }

  private async bootstrapExternalSessionSyncCursor(
    session: RemoteSession,
    state: ExternalSessionSyncState,
  ): Promise<boolean> {
    const increment = await this.importService.loadReplayIncrementByThreadId(
      getProviderSessionId(session),
      {
        archivePath: state.archivePath,
        offset: Number.MAX_SAFE_INTEGER,
        partialLine: "",
        maxBytes: 1,
      },
    );
    if (!increment) {
      return false;
    }

    state.archivePath = increment.archivePath;
    state.offset = increment.nextOffset;
    state.partialLine = "";
    state.parseState = increment.state;
    state.cursorBootstrapped = true;
    this.saveExternalSessionSyncCursor(session, state);
    return true;
  }

  private saveExternalSessionSyncCursor(
    session: RemoteSession,
    state: ExternalSessionSyncState,
  ): void {
    this.externalSyncCursorStore?.upsert(getProviderSessionId(session), {
      archivePath: state.archivePath,
      offset: state.offset,
      partialLine: state.partialLine,
    });
  }

  private collectAgentMessageSemanticKeys(
    entries: { message: ServerMessage }[],
  ): Map<string, number> {
    const semanticKeys = new Map<string, number>();
    for (const entry of entries) {
      const key = agentMessageSemanticDedupeKey(entry.message);
      if (!key) {
        continue;
      }

      const timestampMs = messageTimestampMs(entry.message);
      semanticKeys.set(
        key,
        Math.max(semanticKeys.get(key) ?? 0, timestampMs),
      );
    }
    return semanticKeys;
  }

  private refreshExternalAgentMessageSemanticKeys(
    sessionId: string,
    state: ExternalSessionSyncState,
  ): void {
    const recentEntries = this.historyStore.listRecentEntries(
      sessionId,
      EXTERNAL_SYNC_SEMANTIC_DEDUPE_HISTORY_LIMIT,
    );
    for (const [key, timestampMs] of this.collectAgentMessageSemanticKeys(
      recentEntries,
    )) {
      state.seenAgentMessageSemanticKeys.set(
        key,
        Math.max(state.seenAgentMessageSemanticKeys.get(key) ?? 0, timestampMs),
      );
    }
    this.pruneExternalAgentMessageSemanticKeys(state);
  }

  private rememberExternalAgentMessageSemanticKey(
    state: ExternalSessionSyncState,
    key: string,
    timestampMs: number,
  ): void {
    state.seenAgentMessageSemanticKeys.set(
      key,
      Math.max(state.seenAgentMessageSemanticKeys.get(key) ?? 0, timestampMs),
    );
    this.pruneExternalAgentMessageSemanticKeys(state);
  }

  private pruneExternalAgentMessageSemanticKeys(
    state: ExternalSessionSyncState,
  ): void {
    if (
      state.seenAgentMessageSemanticKeys.size <=
      EXTERNAL_SYNC_SEMANTIC_DEDUPE_MAX_KEYS
    ) {
      return;
    }

    const sortedEntries = [...state.seenAgentMessageSemanticKeys.entries()].sort(
      (first, second) => second[1] - first[1],
    );
    state.seenAgentMessageSemanticKeys = new Map(
      sortedEntries.slice(0, EXTERNAL_SYNC_SEMANTIC_DEDUPE_MAX_KEYS),
    );
  }

  private isDuplicateExternalAgentMessage(
    state: ExternalSessionSyncState,
    event: ServerMessage,
    timestampMs: number,
  ): boolean {
    const key = agentMessageSemanticDedupeKey(event);
    if (!key) {
      return false;
    }

    const seenTimestampMs = state.seenAgentMessageSemanticKeys.get(key);
    if (typeof seenTimestampMs !== "number") {
      return false;
    }

    if (timestampMs <= 0 || seenTimestampMs <= 0) {
      return true;
    }

    return (
      Math.abs(timestampMs - seenTimestampMs) <=
      EXTERNAL_SYNC_AGENT_MESSAGE_DEDUPE_WINDOW_MS
    );
  }

  private appendExternalReplayEvents(
    sessionId: string,
    state: ExternalSessionSyncState,
    events: ServerMessage[],
    metadata: {
      latestPrompt?: string;
      modelLabel?: string;
      modelProvider?: string;
    },
  ): number {
    let appendedCount = 0;
    let latestPrompt = normalizeLatestPrompt(metadata.latestPrompt ?? "");
    let newestTimestampMs = state.cursorTimestampMs;
    this.refreshExternalAgentMessageSemanticKeys(sessionId, state);

    for (const event of events) {
      if (event.type === "session-finished") {
        continue;
      }

      const reboundEvent = rebindReplayEvent(event, sessionId);
      const timestampMs = messageTimestampMs(reboundEvent);
      const eventKey = serverMessageDedupeKey(reboundEvent);
      if (timestampMs < state.cursorTimestampMs) {
        continue;
      }
      if (state.seenEventKeys.has(eventKey)) {
        continue;
      }
      if (this.isDuplicateExternalAgentMessage(state, reboundEvent, timestampMs)) {
        continue;
      }

      state.seenEventKeys.add(eventKey);
      const semanticKey = agentMessageSemanticDedupeKey(reboundEvent);
      if (semanticKey) {
        this.rememberExternalAgentMessageSemanticKey(
          state,
          semanticKey,
          timestampMs,
        );
      }
      newestTimestampMs = Math.max(newestTimestampMs, timestampMs);
      if (reboundEvent.type === "session-user-input") {
        latestPrompt = normalizeLatestPrompt(
          String(
            (reboundEvent.payload as { prompt?: unknown }).prompt ?? "",
          ),
        );
      }
      this.emit(reboundEvent);
      appendedCount += 1;
    }

    if (
      appendedCount === 0 &&
      !latestPrompt &&
      !metadata.modelLabel &&
      !metadata.modelProvider
    ) {
      return 0;
    }

    state.cursorTimestampMs = Math.max(
      state.cursorTimestampMs,
      newestTimestampMs,
    );
    // 超量时按插入顺序淘汰最旧的一半，而不是整表清空：
    // 清空后紧接着的下一次增量读取若与上次窗口重叠，会把刚处理过的事件重复写入。
    if (state.seenEventKeys.size > 2000) {
      let overflow = state.seenEventKeys.size - 1000;
      for (const key of state.seenEventKeys) {
        if (overflow <= 0) {
          break;
        }
        state.seenEventKeys.delete(key);
        overflow -= 1;
      }
    }

    const currentSession = this.getSessionById(sessionId);
    if (!currentSession) {
      return appendedCount;
    }
    const nextLatestPrompt = latestPrompt ?? currentSession.latestPrompt;
    const nextModelLabel = metadata.modelLabel ?? currentSession.modelLabel;
    const nextModelProvider =
      metadata.modelProvider ?? currentSession.modelProvider;
    const hasSessionChange =
      appendedCount > 0 ||
      currentSession.latestPrompt !== nextLatestPrompt ||
      currentSession.modelLabel !== nextModelLabel ||
      currentSession.modelProvider !== nextModelProvider;
    if (!hasSessionChange) {
      return appendedCount;
    }

    const nextUpdatedAt =
      newestTimestampMs > 0 ? new Date(newestTimestampMs).toISOString() : nowIso();
    const updatedSession = this.sessionStore.updateSession(
      sessionId,
      (existingSession) => ({
        ...existingSession,
        latestPrompt: nextLatestPrompt,
        modelLabel: nextModelLabel,
        modelProvider: nextModelProvider,
        lastUpdatedAt: nextUpdatedAt,
      }),
    );

    if (updatedSession) {
      this.emitSessionStatus(updatedSession);
    }

    return appendedCount;
  }

  private emit(
    message: ServerMessage,
    persistedMessage: ServerMessage = message,
  ): void {
    // 审批与人工输入等待不计入模型生成耗时；与工具区间自动取并集，不重复扣除。
    if (message.sessionId) {
      if (message.type === "approval-requested" && message.payload.approval?.id) {
        this.turnSpeedTracker.observeWaitEvent(message.sessionId, "start", `approval:${message.payload.approval.id}`);
      } else if (message.type === "approval-resolved" && message.payload.approval?.id) {
        this.turnSpeedTracker.observeWaitEvent(message.sessionId, "end", `approval:${message.payload.approval.id}`);
      } else if (message.type === "input-requested" && message.payload.request?.id) {
        this.turnSpeedTracker.observeWaitEvent(message.sessionId, "start", `input:${message.payload.request.id}`);
      } else if (message.type === "input-resolved" && message.payload.request?.id) {
        this.turnSpeedTracker.observeWaitEvent(message.sessionId, "end", `input:${message.payload.request.id}`);
      }
    }
    // 独立时间线已经有分页存储，不能再把每个流式物化快照重复写进旧事件归档。
    if (persistedMessage.sessionId && !(persistedMessage.type === "session-timeline" && this.agentTimelineStore)) {
      this.historyStore.append(persistedMessage.sessionId, persistedMessage);
    }

    this.eventEmitter.emit("session-event", message);
  }

  private emitSessionStarted(session: RemoteSession): void {
    const payload: SessionStartedPayload = { session };
    this.emit({
      type: "session-started",
      sessionId: session.id,
      timestamp: nowIso(),
      payload,
    });
  }

  private emitSessionStatus(session: RemoteSession): void {
    this.sessionInputs.closeInactive(session.id);
    const payload: SessionStatusPayload = {
      sessionId: session.id,
      status: session.status,
      session,
    };

    this.emit({
      type: "session-status",
      sessionId: session.id,
      timestamp: nowIso(),
      payload,
    });
  }

  private emitSessionUserInput(
    sessionId: string,
    prompt: string,
    attachments: SessionAttachment[] = [],
    workspaceFileRefs: WorkspaceFileReference[] = [],
    clientUserMessageId?: string,
  ): void {
    const payload: SessionUserInputPayload = {
      sessionId,
      prompt,
      ...(clientUserMessageId ? { clientUserMessageId } : {}),
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(workspaceFileRefs.length > 0 ? { workspaceFileRefs } : {}),
    };

    this.emit({
      type: "session-user-input",
      sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  private emitSessionOutput(payload: SessionOutputPayload): void {
    const enriched = this.turnSpeedTracker.observe(payload);
    this.emit({
      type: "session-output",
      sessionId: enriched.sessionId,
      timestamp: nowIso(),
      payload: enriched,
    });
  }

  private emitSessionTimeline(updates: AgentTimelineUpdate[]): void {
    const sessionId = updates[0]?.sessionId;
    if (!sessionId || updates.length === 0) {
      return;
    }
    const payload: SessionTimelinePayload = {
      sessionId,
      sequence: Math.max(...updates.map((update) => update.sequence)),
      items: updates.map((update) => update.item),
    };
    this.emit({
      type: "session-timeline",
      sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  private hydrateAgentTimeline(sessionId: string): void {
    if (this.hydratedAgentTimelineSessionIds.has(sessionId)) {
      return;
    }
    const persistedTimeline = this.agentTimelineStore?.load(sessionId);
    if (
      persistedTimeline
      && (persistedTimeline.sequence > 0 || persistedTimeline.items.length > 0)
    ) {
      this.agentTimelineService.hydrate(
        sessionId,
        persistedTimeline.items,
        persistedTimeline.sequence,
      );
      this.hydratedAgentTimelineSessionIds.add(sessionId);
      return;
    }
    const latestByItemId = new Map<string, AgentTimelineUpdate["item"]>();
    let sequence = 0;
    for (const entry of this.historyStore.listRecentEntries(sessionId, 2_000)) {
      if (entry.message.type !== "session-timeline") {
        continue;
      }
      sequence = Math.max(sequence, entry.message.payload.sequence);
      for (const item of entry.message.payload.items) {
        const existing = latestByItemId.get(item.itemId);
        if (!existing || item.lastSequence > existing.lastSequence) {
          latestByItemId.set(item.itemId, item);
        }
      }
    }
    const recoveredItems = [...latestByItemId.values()];
    this.agentTimelineService.hydrate(
      sessionId,
      recoveredItems,
      sequence,
    );
    if (this.agentTimelineStore && (sequence > 0 || recoveredItems.length > 0)) {
      recoveredItems
        .sort((left, right) => left.firstSequence - right.firstSequence)
        .forEach((item, index) => {
          this.agentTimelineStore?.append(
            { sessionId, sequence: item.lastSequence, item },
            { terminal: index === recoveredItems.length - 1 },
          );
        });
    }
    this.hydratedAgentTimelineSessionIds.add(sessionId);
  }

  private reportAgentTimelinePersistenceError(
    sessionId: string,
    error: Error,
  ): void {
    if (this.agentTimelinePersistenceWarningSessionIds.has(sessionId)) {
      return;
    }
    console.error(`[agent-timeline] 会话 ${sessionId} 持久化失败: ${truncateText(error.message, 300)}`);
    const session = this.getSessionById(sessionId);
    if (!session) {
      return;
    }
    this.agentTimelinePersistenceWarningSessionIds.add(sessionId);
    this.agentContentStore?.markFailed(sessionId, error);
    // 报错走原有轻量输出通道，不能再次进入已经超限的时间线/内容存储。
    this.emitSessionOutput({
      sessionId,
      stream: "stderr",
      chunk: "会话记录暂时无法继续保存，已停止本次执行以保护服务。请检查磁盘空间或稍后重试；已保存的历史不受影响。",
    });
    void this.claudeCodeClient?.interruptSession(sessionId).catch(() => undefined);
  }

  private emitSessionSubagentOutput(
    payload: SessionSubagentOutputPayload,
  ): void {
    const params = payload.jsonPayload;
    const item = isRecord(params?.item) ? params.item : undefined;
    const timeline = isRecord(item?.timelineItem) ? item.timelineItem : undefined;
    // 只接受 Claude router 的工具首次观测时间；progress/result 的 updatedAt 和普通活动不计入。
    // 快照最多 20 项，不读工具历史，也不按最近若干条记录推算累计次数。
    if (params?.sourceProvider === "claude-code" && timeline?.kind === "tool-call"
      && typeof timeline.createdAt === "string" && Number.isFinite(Date.parse(timeline.createdAt))) {
      const latest = this.latestSubagentsBySessionId.get(payload.sessionId);
      const agent = latest?.agents.find((entry) => entry.id === payload.agentId && entry.threadId === payload.threadId);
      if (latest && agent && !agent.awaitingTurnStart && agent.turnId === timeline.turnId
        && (!agent.lastToolActivityAt || Date.parse(timeline.createdAt) > Date.parse(agent.lastToolActivityAt))) {
        this.emitSessionSubagentsUpdated({ ...latest, agents: [{
          ...agent, lastToolActivityAt: timeline.createdAt, updatedAt: nowIso(),
        }] });
      }
    }
    const message: ServerMessage = {
      type: "session-subagent-output",
      sessionId: payload.sessionId,
      timestamp: nowIso(),
      payload,
    };
    this.subagentHistoryStore.append(
      payload.sessionId,
      payload.threadId,
      message,
    );
    this.eventEmitter.emit("session-event", message);
  }

  private emitSessionMemoryCitation(
    payload: SessionMemoryCitationPayload,
  ): void {
    this.emit({
      type: "session-memory-citation",
      sessionId: payload.sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  private emitSessionGeneratedImage(
    payload: SessionGeneratedImagePayload,
    sourceTimestamp?: string,
  ): void {
    const parsedSourceTimestamp = sourceTimestamp
      ? Date.parse(sourceTimestamp)
      : Number.NaN;
    // 归档回退可能晚于最终回答到达，保留原始时间避免旧图片伪装成最新输出。
    const timestamp = Number.isFinite(parsedSourceTimestamp)
      ? new Date(parsedSourceTimestamp).toISOString()
      : nowIso();
    const liveMessage: ServerMessage = {
      type: "session-generated-image",
      sessionId: payload.sessionId,
      timestamp,
      payload,
    };
    const { base64: _base64, ...persistedPayload } = payload;
    const persistedMessage: ServerMessage = {
      type: "session-generated-image",
      sessionId: payload.sessionId,
      timestamp,
      payload: persistedPayload,
    };
    this.emit(liveMessage, persistedMessage);
  }

  private emitSessionPlanUpdated(payload: SessionPlanUpdatedPayload): void {
    this.latestPlanBySessionId.set(payload.sessionId, payload);
    this.emit({
      type: "session-plan-updated",
      sessionId: payload.sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  private emitSessionSubagentsUpdated(
    payload: SessionSubagentsUpdatedPayload,
  ): void {
    const previousPayload = this.latestSubagentsBySessionId.get(payload.sessionId);
    const mergedPayload = mergeSessionSubagentPayload(previousPayload, payload, MAX_SESSION_SUBAGENTS);
    for (const agent of mergedPayload.agents) {
      if (agent.threadId) {
        this.registerSessionThread(payload.sessionId, agent.threadId);
      }
    }
    if (previousPayload && JSON.stringify(previousPayload) === JSON.stringify(mergedPayload)) {
      return;
    }
    this.latestSubagentsBySessionId.set(payload.sessionId, mergedPayload);
    this.emit({
      type: "session-subagents-updated",
      sessionId: payload.sessionId,
      timestamp: nowIso(),
      payload: mergedPayload,
    });
  }

  private requestSessionSubagentRefresh(sessionId: string, agentIds: string[]): void {
    // Claude 详情来自 SDK 实时转发与本地历史，合成详情 ID 不能交给 Codex RPC。
    if (this.getSessionById(sessionId)?.provider === "claude-code") return;
    const latest = this.latestSubagentsBySessionId.get(sessionId);
    if (!latest) {
      return;
    }
    const existingIds = new Set(latest.agents.map((agent) => agent.id));
    const boundedIds = [...new Set(agentIds)]
      .filter((agentId) => existingIds.has(agentId))
      .slice(0, MAX_SESSION_SUBAGENTS);
    const prefix = `${sessionId}\u0000`;
    let trackedAgentCount = [...this.subagentRefreshStates.keys()]
      .filter((key) => key.startsWith(prefix)).length;
    for (const agentId of boundedIds) {
      const key = `${prefix}${agentId}`;
      if (!this.subagentRefreshStates.has(key)) {
        if (trackedAgentCount >= MAX_SESSION_SUBAGENTS) {
          continue;
        }
        trackedAgentCount += 1;
      }
      this.scheduleSessionSubagentRefresh(sessionId, agentId);
    }
  }

  private scheduleSessionSubagentRefresh(sessionId: string, agentId: string): void {
    const key = `${sessionId}\u0000${agentId}`;
    let state = this.subagentRefreshStates.get(key);
    if (!state) {
      state = { lastStartedAt: 0, pending: false };
      this.subagentRefreshStates.set(key, state);
    }

    if (state.inFlight || state.timer) {
      state.pending = true;
      return;
    }

    const remaining = SUBAGENT_REFRESH_INTERVAL_MS - (Date.now() - state.lastStartedAt);
    if (remaining > 0) {
      state.pending = true;
      state.timer = setTimeout(() => {
        state!.timer = undefined;
        if (state!.pending) {
          state!.pending = false;
          this.scheduleSessionSubagentRefresh(sessionId, agentId);
        }
      }, remaining);
      state.timer.unref();
      return;
    }

    state.lastStartedAt = Date.now();
    state.pending = false;
    const refresh = this.refreshSessionSubagent(sessionId, agentId)
      .catch(() => {
        // 子线程可能尚未加载或随 app-server 重连消失，生命周期快照仍可正常展示。
      })
      .finally(() => {
        state!.inFlight = undefined;
        if (
          this.subagentRefreshStates.get(key) === state &&
          state!.pending
        ) {
          this.scheduleSessionSubagentRefresh(sessionId, agentId);
        }
      });
    state.inFlight = refresh;
  }

  private async refreshSessionSubagent(sessionId: string, agentId: string): Promise<void> {
    if (this.getSessionById(sessionId)?.provider === "claude-code") return;
    const latest = this.latestSubagentsBySessionId.get(sessionId);
    const existing = latest?.agents.find((agent) => agent.id === agentId);
    const threadId = existing?.threadId?.trim();
    if (!latest || !existing || !threadId) {
      return;
    }

    const [threadResponse, itemsResponse] = await Promise.all([
      this.appServerClient.request<{ thread?: Record<string, unknown> }>("thread/read", {
        threadId,
        includeTurns: false,
      }),
      this.appServerClient.request<{ data?: unknown[] }>("thread/items/list", {
        threadId,
        limit: SUBAGENT_ACTIVITY_PAGE_LIMIT,
        sortDirection: "desc",
      }),
    ]);
    const thread = threadResponse.thread;
    if (!isRecord(thread)) {
      return;
    }

    const current = this.latestSubagentsBySessionId.get(sessionId);
    const currentAgent = current?.agents.find((agent) => agent.id === agentId);
    const refreshKey = `${sessionId}\u0000${agentId}`;
    if (!current || !currentAgent || !this.subagentRefreshStates.has(refreshKey)
      // 请求发出后收到新事件，整份旧响应作废，避免旧 idle/活动覆盖新轮次。
      || currentAgent !== existing) {
      return;
    }

    const threadActivityAt = normalizeTimestamp(thread.updatedAt);
    const extractedActivity = extractSubagentActivity(itemsResponse.data, threadActivityAt);
    if (currentAgent.turnId && extractedActivity?.turnId
      && currentAgent.turnId !== extractedActivity.turnId) return;
    let status = subagentThreadStatus(thread.status, currentAgent.status);
    // 旧版快照没有 revision，可能已把活跃子线程锁成终态，允许首次权威查询纠正。
    if (currentAgent.revision && isTerminalSubagentStatus(currentAgent.status) && status === "running") return;
    if (
      extractedActivity?.activityType === "approval" &&
      !isTerminalSubagentStatus(status) &&
      status !== "interrupted"
    ) {
      status = "waitingApproval";
    }

    let lifecycleActivity: SubagentActivitySnapshot | undefined;
    if (!extractedActivity && status === "completed") {
      lifecycleActivity = {
        activityType: "completed",
        activitySummary: "子 Agent 已完成",
        ...(threadActivityAt ? { lastActivityAt: threadActivityAt } : {}),
      };
    } else if (!extractedActivity && status === "failed") {
      lifecycleActivity = {
        activityType: "failed",
        activitySummary: "子 Agent 执行失败",
        ...(threadActivityAt ? { lastActivityAt: threadActivityAt } : {}),
      };
    }

    const activity = extractedActivity ?? lifecycleActivity;
    const name = firstText(thread, ["agentNickname", "name"], MAX_SUBAGENT_NAME_LENGTH);
    const role = firstText(thread, ["agentRole"], MAX_SUBAGENT_NAME_LENGTH);
    const error = status === "failed"
      ? firstText(thread, ["error", "lastError", "statusMessage"], MAX_SUBAGENT_DETAIL_LENGTH)
      : undefined;
    const lastActivityAt = activity?.lastActivityAt ?? threadActivityAt;
    this.emitSessionSubagentsUpdated({
      ...current,
      agents: [{
        ...currentAgent,
        ...(name ? { name } : {}),
        ...(role ? { role } : {}),
        status,
        ...(error ? { error } : {}),
        ...(activity ?? {}),
        ...(lastActivityAt ? { lastActivityAt } : {}),
        updatedAt: nowIso(),
      }],
    });
  }

  private clearSessionSubagentRefreshStates(sessionId: string): void {
    const prefix = `${sessionId}\u0000`;
    for (const [key, state] of this.subagentRefreshStates) {
      if (!key.startsWith(prefix)) {
        continue;
      }
      if (state.timer) {
        clearTimeout(state.timer);
      }
      state.pending = false;
      this.subagentRefreshStates.delete(key);
    }
  }

  private emitCompletedSessionPlanIfNeeded(
    sessionId: string,
    turnId: string | undefined,
  ): void {
    if (!turnId) {
      return;
    }

    const latestPlan = this.latestPlanBySessionId.get(sessionId);
    if (latestPlan?.turnId !== turnId) {
      return;
    }

    const completedPayload = buildCompletedSessionPlanPayload(latestPlan);
    if (completedPayload) {
      this.emitSessionPlanUpdated(completedPayload);
    }
  }

  private emitSessionFinished(
    session: RemoteSession,
    exitCode: number | null,
  ): void {
    this.emitTerminalSessionSubagents(session);
    const payload: SessionFinishedPayload = {
      sessionId: session.id,
      status: session.status,
      exitCode,
      session,
    };

    this.emit({
      type: "session-finished",
      sessionId: session.id,
      timestamp: nowIso(),
      payload,
    });
    this.clearSessionSubagentRefreshStates(session.id);
  }

  private emitTerminalSessionSubagents(session: RemoteSession): void {
    // Claude 父会话结束不代表后台子任务成功或失败；缺少真实终态时只能标记中断。
    const terminalStatus: SessionSubagentStatus | undefined = session.status === "completed"
      ? session.provider === "claude-code" ? "interrupted" : "completed"
      : session.status === "failed" || session.status === "cancelled"
        ? session.provider === "claude-code" ? "interrupted" : "failed"
        : undefined;
    const latest = this.latestSubagentsBySessionId.get(session.id);
    if (!terminalStatus || !latest) {
      return;
    }

    let changed = false;
    const agents = latest.agents.map((agent) => {
      if (isTerminalSubagentStatus(agent.status) || agent.status === "interrupted") {
        return agent;
      }
      changed = true;
      const updatedAt = nowIso();
      return {
        ...agent,
        status: terminalStatus,
        activityType: terminalStatus,
        activitySummary: terminalStatus === "interrupted"
          ? "父会话已结束，未收到子 Agent 终态"
          : terminalStatus === "completed" ? "子 Agent 已完成" : "子 Agent 执行失败",
        lastActivityAt: updatedAt,
        updatedAt,
      };
    });
    if (!changed) {
      return;
    }

    this.emitSessionSubagentsUpdated({
      ...latest,
      parentWaiting: false,
      agents,
    });
  }

  private emitApprovalRequested(
    sessionId: string,
    approval: ApprovalRequest,
  ): void {
    const payload: ApprovalRequestedPayload = {
      sessionId,
      approval,
    };

    this.emit({
      type: "approval-requested",
      sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  private emitApprovalResolved(
    sessionId: string,
    approval: ApprovalRequest,
    decision: ApprovalDecision,
  ): void {
    const payload: ApprovalResolvedPayload = {
      sessionId,
      approval,
      decision,
    };

    this.emit({
      type: "approval-resolved",
      sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  private emitInputRequested(sessionId: string, request: InputRequest): void {
    const payload: InputRequestedPayload = {
      sessionId,
      request,
    };

    this.emit({
      type: "input-requested",
      sessionId,
      timestamp: nowIso(),
      payload,
    });
  }

  private emitInputResolved(sessionId: string, request: InputRequest): void {
    const payload: InputResolvedPayload = {
      sessionId,
      request,
    };

    this.emit({
      type: "input-resolved",
      sessionId,
      timestamp: nowIso(),
      payload,
    });
  }
}

export function createCodexSessionManager(
  config: GatewayConfig = loadGatewayConfig(),
  sessionStore = new SessionStore([]),
  approvalStore = new ApprovalStore(),
  inputRequestStore = new InputRequestStore(),
  historyStore = new SessionHistoryStore(),
  appServerClient = new CodexAppServerClient(config),
): CodexSessionManager {
  return new CodexSessionManager(
    config,
    sessionStore,
    approvalStore,
    inputRequestStore,
    historyStore,
    appServerClient,
  );
}
