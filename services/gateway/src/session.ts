import { isNativeReasoningEffort } from "./model-reasoning-capabilities.js";

export type SessionStatus =
  | "starting"
  | "running"
  | "waiting-approval"
  | "completed"
  | "failed"
  | "cancelled";

export type SessionProvider = "codex" | "claude-code" | "pi-agent" | "deepseek-harness" | "antigravity" | "deveco-code";

export const SESSION_TYPES = ["development", "assistant"] as const;

export type SessionType = (typeof SESSION_TYPES)[number];

export function parseSessionType(value: unknown): SessionType {
  if (value === undefined || value === null || value === "") {
    return "development";
  }
  if (value === "development" || value === "assistant") {
    return value;
  }
  throw new Error("unsupported_session_type");
}

export function sessionTypeOf(
  session: Pick<RemoteSession, "sessionType">,
): SessionType {
  return parseSessionType(session.sessionType);
}

export const SESSION_PERMISSION_MODES = ["ask", "auto", "full"] as const;

export type SessionPermissionMode =
  (typeof SESSION_PERMISSION_MODES)[number];

const SESSION_PERMISSION_MODE_SET = new Set<string>(SESSION_PERMISSION_MODES);

export const SESSION_PERMISSION_MODE_MESSAGE =
  "permissionMode 仅支持 ask、auto、full";

export function isSessionPermissionMode(
  value: unknown,
): value is SessionPermissionMode {
  return typeof value === "string" && SESSION_PERMISSION_MODE_SET.has(value);
}

export function parseSessionPermissionMode(
  value: unknown,
): SessionPermissionMode | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (isSessionPermissionMode(value)) {
    return value;
  }
  throw new Error("unsupported_permission_mode");
}

export const SESSION_SERVICE_TIERS = ["fast"] as const;

export type SessionServiceTier = (typeof SESSION_SERVICE_TIERS)[number];

export const SESSION_SERVICE_TIER_MESSAGE = "速度仅支持标准或快速";

const SESSION_SERVICE_TIER_SET = new Set<string>(SESSION_SERVICE_TIERS);

export function isSessionServiceTier(
  value: unknown,
): value is SessionServiceTier {
  return typeof value === "string" && SESSION_SERVICE_TIER_SET.has(value);
}

export function parseSessionServiceTier(
  value: unknown,
): SessionServiceTier | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  if (isSessionServiceTier(value)) {
    return value;
  }

  throw new Error("unsupported_service_tier");
}

export const SESSION_MEMORY_MODES = ["enabled", "disabled"] as const;

export type SessionMemoryMode = (typeof SESSION_MEMORY_MODES)[number];

const SESSION_MEMORY_MODE_SET = new Set<string>(SESSION_MEMORY_MODES);

export function isSessionMemoryMode(value: unknown): value is SessionMemoryMode {
  return typeof value === "string" && SESSION_MEMORY_MODE_SET.has(value);
}

export function parseSessionMemoryMode(value: unknown): SessionMemoryMode {
  if (isSessionMemoryMode(value)) {
    return value;
  }

  throw new Error("memoryMode 仅支持 enabled、disabled");
}

export const SESSION_REASONING_EFFORTS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "ultra",
  "max",
] as const;

// 原生档位是协议数据；支持性由具体 Provider 能力目录验证，而不是全局型号表。
export type SessionReasoningEffort = string;

export const SESSION_REASONING_EFFORT_MESSAGE =
  "reasoningEffort 必须是模型声明的推理档位";

export function isSessionReasoningEffort(
  value: unknown,
): value is SessionReasoningEffort {
  return isNativeReasoningEffort(value);
}

export function parseSessionReasoningEffort(
  value: unknown,
): SessionReasoningEffort | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  if (isSessionReasoningEffort(value)) {
    return value;
  }

  throw new Error("unsupported_reasoning_effort");
}

export interface SessionAttachment {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  kind: "image" | "file";
  relativePath: string;
  absolutePath: string;
  extractedTextRelativePath?: string;
  extractedTextAbsolutePath?: string;
}

export interface RemoteSession {
  id: string;
  // 直连对话没有 Codex 线程，恢复与后台对账需显式区分。
  runtime?: "assistant-api";
  /** 只保留最近一轮的小型诊断；检索正文存放在私有会话目录。 */
  assistantTurnResult?: AssistantTurnResult;
  /** 仅系统恢复写入；用户主动停止不能据此自动重放任务。 */
  interruptionReason?: "gateway_restart";
  // 旧会话未持久化该字段时按研发会话处理，不能依据 workspacePath 是否为空推断。
  sessionType?: SessionType;
  provider?: SessionProvider;
  // 新会话绑定具体 Provider 配置；旧会话缺失时在下一次执行前懒绑定。
  providerConfigId?: string;
  // 保留创建时名称快照，配置改名后历史会话仍可识别原运行来源。
  providerDisplayName?: string;
  providerSessionId?: string;
  // DeepSeek Harness 原生 Agent Preset，仅在创建远端会话时应用。
  agentPreset?: string;
  agentPresetName?: string;
  pastProviderSessionIds?: string[];
  title: string;
  // 用户自定义显示名，只影响列表和标题展示，不覆盖原始 title/latestPrompt。
  displayName?: string;
  // 最近一轮用户需求，用于首页、通知和小组件展示当前正在处理的上下文。
  // prompt 保留首次创建会话时的任务描述，避免历史任务入口丢失原始背景。
  latestPrompt?: string;
  workspacePath: string;
  status: SessionStatus;
  // 当前正在执行的 turn。
  // 中断与运行中插话都依赖它，若为空则说明当前没有活动轮次，
  // 或者网关重启后尚未重新从实时事件里补齐。
  activeTurnId?: string;
  // 终态清除活动 ID 后仍保留最近完成轮次，防止迟到事件重新激活旧任务。
  lastCompletedTurnId?: string;
  // 只收到线程 idle 时保留待核对轮次，跨重启继续补齐漏收的输出和终态。
  pendingReconciliationTurnId?: string;
  canResume?: boolean;
  resumeStatus?: "resumable" | "history-only" | "missing-thread" | "resume-failed";
  resumeFailureReason?: string;
  command: string;
  args: string[];
  prompt: string;
  modelLabel?: string;
  modelProvider?: string;
  // 用户在 App 中选择的后续运行配置。modelLabel/modelProvider 记录实际观测到的 provider 元数据，
  // modelOverride/reasoningEffort/serviceTier 则记录下一次新建、继续或重建时希望传给 provider 的配置。
  modelOverride?: string;
  reasoningEffort?: SessionReasoningEffort;
  serviceTier?: SessionServiceTier;
  // 会话权限由 Gateway 持久化并在下一次 Codex turn/start 时覆盖全局默认值。
  permissionMode?: SessionPermissionMode;
  // 无人值守调度会话禁用定时任务管理工具，避免任务执行内容递归创建新任务。
  scheduleToolsEnabled?: boolean;
  // 仅内部调度隔离执行会话写入，用于结果追踪和有界清理。
  scheduleId?: string;
  scheduleRunId?: string;
  // 会话级记忆模式由 Codex 原生 thread 控制，缺省值仅用于兼容旧版本会话数据。
  memoryMode?: SessionMemoryMode;
  forkedFromSessionId?: string;
  forkedFromTurnId?: string;
  forkedFromTitle?: string;
  branchCutoffAt?: string;
  // 仅用于请求重试对账；undefined 表示从当时最新已结束轮次创建。
  branchRequestedTurnId?: string;
  branchTargetKey?: string;
  /** 正文在分支私有文件中，不随会话列表、状态事件或记忆采集分发。 */
  handoffKind?: "model" | "excerpt";
  handoffPending?: boolean;
  createdAt: string;
  lastUpdatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  lastTurnStartedAt?: string;
  lastTurnFinishedAt?: string;
  hiddenAt?: string;
  pinnedAt?: string;
  pid?: number;
  exitCode?: number | null;
}

export interface AssistantTurnResult {
  turnId: string;
  error?: { code: string; message: string };
  searchRequired: boolean;
  webAllowed: boolean;
  searchCount: number;
  searchSuccessCount: number;
  reusedSearchCount: number;
  modelRequests: number;
  emptyRetries: number;
  searchCorrections: number;
  evidenceSaveFailed?: boolean;
  response?: { deltaEvents: number; textChars: number; outputTypes: string[] };
}

export interface StartSessionInput {
  workspacePath: string;
  prompt: string;
  title?: string;
  args?: string[];
}

export function createInitialSessions(): RemoteSession[] {
  // 新方向下，MVP 会话以真实运行态为主，不再保留硬编码演示会话。
  return [];
}
