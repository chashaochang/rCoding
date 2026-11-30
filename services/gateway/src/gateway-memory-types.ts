/** Gateway 统一记忆是单所有者数据；所有者身份由认证边界决定，不接受模型声明。 */
export type MemoryMode = "off" | "manual" | "automatic";
export type MemoryKind = "preference" | "resource" | "decision" | "experience" | "temporary";
export type MemoryScope = "personal" | "project";
export interface MemorySettings {
  revision: number;
  mode: MemoryMode;
  providerId: string | null;
  model: string | null;
  maxContextTokens: number;
  maxSessionTokens: number;
  /** 0表示不限月额度；不会关闭单次输入、输出或召回容量保护。 */
  monthlyTokenBudget: number;
  maxInputTokens: number;
  maxOutputTokens: number;
}
export const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
  revision: 1, mode: "off", providerId: null, model: null,
  maxContextTokens: 1200, maxSessionTokens: 4000, monthlyTokenBudget: 300000,
  maxInputTokens: 6000, maxOutputTokens: 1200,
};
export interface MemorySource {
  eventId: string;
  sessionId?: string;
  turnId?: string;
  role: "user" | "manual" | "document" | "tool";
  excerpt: string;
  observedAt: string;
  /** Gateway 绑定的补充依据。选择由用户作出；方案原文、提交和文件不能冒充用户原话。 */
  projectEvidence?: { kind: "choice" | "check" | "git" | "file"; ref: string; digest?: string };
}
export interface MemoryResource {
  type: "server" | "service";
  name: string;
  address?: string;
  username?: string;
  directory?: string;
  credentialRef?: string;
  environment?: string;
  relatedResourceId?: string;
}
export interface MemoryEntryInput {
  kind: MemoryKind;
  scope: MemoryScope;
  projectId: string | null;
  subject: string;
  text: string;
  aliases: string[];
  source: MemorySource;
  resource?: MemoryResource;
  expiresAt?: string | null;
  verifiedAt?: string | null;
}
export interface MemoryEntry extends MemoryEntryInput {
  id: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  useCount: number;
  lastUsedAt: string | null;
}
export interface MemoryPage<T> { items: T[]; total: number; offset: number; limit: number }
export interface MemoryGraphNode {
  id: string; subject: string; kind: MemoryKind; scope: MemoryScope; projectId: string | null;
  importance: "core" | "important" | "normal"; useCount: number; updatedAt: string;
}
export interface MemoryGraphPage extends MemoryPage<MemoryGraphNode> {
  counts: Record<MemoryKind, number>;
  activeTotal: number;
}
export interface MemoryListQuery {
  query?: string; kind?: MemoryKind; scope?: MemoryScope; projectId?: string;
  limit?: number; offset?: number;
}
export interface MemoryProject {
  id: string; name: string; workspacePaths: string[]; createdAt: string; updatedAt: string;
}
export interface MemoryUsage {
  /** null 表示 Provider 未返回计量，不能显示为零消耗。 */
  inputTokens: number | null; outputTokens: number | null; cachedInputTokens: number | null;
}
export interface MemoryCandidate { entry: MemoryEntryInput; targetId?: string; expectedVersion?: number }
export type MemoryJobState = "pending" | "running" | "completed" | "failed" | "discarded" | "paused";
/** 只包含已送达的新用户原文；历史引用和助手输出不进入自动捕获窗口。 */
export interface MemoryCaptureTurn { text: string; source: MemorySource }
export interface MemoryJobInput {
  /** 仅运行时建立；拒绝记忆可按同一会话窗口取消，重启后仍可核对归属。 */
  evidenceWindow?: { workspacePath: string; providerId: string; key: string };
  dedupeKey: string; text: string; source: MemorySource; projectId: string | null;
  reason: "automatic" | "import"; policyRevision: number; providerId: string; model: string;
  reservedTokens: number;
  /** 缺省字段兼容已有单条任务；新自动任务按会话、来源 Provider、项目及策略隔离。 */
  captureKey?: string;
  captureTurns?: MemoryCaptureTurn[];
  readyAt?: string;
}
export interface MemoryJob extends MemoryJobInput {
  id: string; state: MemoryJobState; createdAt: string; startedAt: string | null;
  finishedAt: string | null; usage: MemoryUsage; savedCount: number; errorCode: string | null;
}
export interface MemoryUseInput {
  sessionId: string; turnId: string; providerId: string;
  entries: Array<{ id: string; version: number }>; estimatedTokens: number;
}
export interface MemoryContextState {
  entries: Array<{ id: string; version: number }>;
  estimatedTokens: number;
}
export interface MemoryStats {
  activeEntries: number; totalUses: number; usedEntries: number;
  jobs: Record<MemoryJobState, number>;
  usage: MemoryUsage & { unknownJobs: number; measuredJobs: number; budgetUsedTokens: number };
  month: string;
  monthlyTokenBudget: number;
  lastUsedAt: string | null;
}
export interface MemoryJobFinish {
  id: string; state: "completed" | "failed" | "discarded" | "paused";
  candidates?: MemoryCandidate[]; usage: MemoryUsage; errorCode?: string;
}
export interface MemoryStoreApi {
  ready(): Promise<void>;
  close(): Promise<void>;
  getSettings(): Promise<MemorySettings>;
  updateSettings(patch: Partial<Omit<MemorySettings, "revision">>, expectedRevision: number): Promise<MemorySettings>;
  listEntries(query?: MemoryListQuery): Promise<MemoryPage<MemoryEntry>>;
  graph(query?: MemoryListQuery): Promise<MemoryGraphPage>;
  getEntry(id: string): Promise<MemoryEntry | null>;
  saveEntry(input: MemoryEntryInput, id?: string, expectedVersion?: number, policyRevision?: number): Promise<MemoryEntry>;
  forgetEntry(id: string, expectedVersion: number, policyRevision?: number): Promise<void>;
  searchEntries(input: { query: string; projectId: string | null; limit?: number }): Promise<MemoryEntry[]>;
  recordUse(input: MemoryUseInput): Promise<void>;
  getContextState(sessionId: string): Promise<MemoryContextState | null>;
  setContextState(sessionId: string, state: MemoryContextState | null): Promise<void>;
  getStats(): Promise<MemoryStats>;
  listProjects(): Promise<MemoryProject[]>;
  saveProject(input: { id?: string; name: string; workspacePaths: string[] }): Promise<MemoryProject>;
  bindSession(sessionId: string, projectId: string | null): Promise<void>;
  resolveProject(sessionId: string, workspacePath?: string): Promise<MemoryProject | null>;
  ensureWorkspaceProject(sessionId: string, workspacePath: string): Promise<MemoryProject | null>;
  enqueueJob(input: MemoryJobInput): Promise<MemoryJob | null>;
  discardCaptureJobs(captureKey: string): Promise<void>;
  cancelProjectEvidence(key: string, latest: boolean): Promise<void>;
  claimJob(): Promise<MemoryJob | null>;
  finishJob(input: MemoryJobFinish): Promise<MemoryJob>;
  listJobs(query?: { limit?: number; offset?: number; state?: MemoryJobState }): Promise<MemoryPage<MemoryJob>>;
  recoverJobs(): Promise<void>;
}
/** 只接收运行时传来的可信原始输入，不从已拼接的参考上下文再学习。 */
export interface MemoryTurnContext {
  sessionId: string; providerId: string; turnId?: string; sourceId: string;
  prompt: string; workspacePath?: string; memoryDisabled?: boolean;
  learningDisabled?: boolean;
  /** 异步问答的交付文本由 Gateway 拼接；只从确认后的结构化选项采集。 */
  structuredAnswer?: boolean;
  runtime: "assistant-api" | "codex" | "claude-code" | "pi-agent" | "deepseek-harness";
  contextWindow?: number;
}
export interface PreparedMemory {
  available: boolean;
  referenceText: string;
  entries: Array<{ id: string; version: number }>;
  estimatedTokens: number;
  projectId: string | null;
  policyRevision: number;
  needsNewSession?: boolean;
  invalidatedIds?: string[];
  deliveryId?: string;
}
export interface GatewayMemoryRuntime {
  disableProjectCapture?(sessionId: string, providerId: string, workspacePath: string): Promise<void>;
  isEnabled?(): Promise<boolean>;
  validatePrepared?(context: MemoryTurnContext, prepared: PreparedMemory): Promise<boolean>;
  resetContext?(sessionId: string, preserveReferences?: boolean): Promise<void>;
  prepare(context: MemoryTurnContext): Promise<PreparedMemory>;
  delivered(context: MemoryTurnContext, prepared: PreparedMemory): Promise<void>;
  search(context: MemoryTurnContext, query: string): Promise<PreparedMemory>;
  remember(context: MemoryTurnContext, text: string): Promise<MemoryEntry>;
  forget(context: MemoryTurnContext, id: string, expectedVersion: number): Promise<void>;
}
