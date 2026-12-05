import { UndoWorkspaceAccess } from "./turn-file-undo-files.js";
import { TurnFileUndoStore } from "./turn-file-undo-store.js";
import { TurnFileUndoService } from "./turn-file-undo-service.js";
import { TurnFileUndoError } from "./turn-file-undo-types.js";
import { handleTurnFileUndoRoute } from "./turn-file-undo-route.js";
import { InputRequestError } from "./structured-input.js";
import http from "node:http";
import { writeCompressedHistoryJson } from "./history-json-response.js";
import { SessionTokenUsageRecovery, SessionTokenUsageRecoveryBusyError } from "./session-token-usage-recovery.js";
import { handleSessionBranchRoute } from "./session-branch-route.js";
import { CodexProviderServices } from "./codex-provider-services.js";
import { handleCodexMemoryRead } from "./codex-memory-read-route.js";
import { AssistantApiTools } from "./assistant-api-tools.js";
import { GatewayMemoryStore } from "./gateway-memory-store.js";
import { GatewayMemoryService } from "./gateway-memory-service.js";
import { handleGatewayMemoryRoute } from "./gateway-memory-route.js";
import { ScheduleInternalClient } from "./schedule-mcp-server.js";
import { isolateHttpRequest } from "./http-request-isolation.js";
import { observeSessionSteerResponse } from "./session-steer-observer.js";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { existsSync, mkdirSync } from "node:fs";
import { streamSessionFileDownload } from "./session-file-download.js";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readAttachmentMultipart } from "./attachment-upload.js";
import { ApprovalStore } from "./approval-store.js";
import { migratePiApprovalRules } from "./pi-agent-approval-policy.js";
import { AgentContentStore } from "./agent-content-store.js";
import { AgentTimelineStore } from "./agent-timeline-store.js";
import { AssistantSessionRuntime } from "./assistant-session-runtime.js";
import { AssistantSessionPolicyService } from "./assistant-session-policy.js";
import { applySavedProviderRuntimeConfig, providerRuntimeStateFailure } from "./provider-runtime-apply.js";
import { HttpReadBudget } from "./http-read-budget.js";
import { resolveGatewayStartupEnvPath } from "./gateway-startup-context.js";
import {
  buildAppUsageSummary,
  parseAppUsagePeriod,
  type AppUsagePeriod,
  type AppUsageSummary,
} from "./app-usage-summary.js";
import {
  assertSessionAttachmentKindAllowed,
  attachmentPathsEqual,
  ensurePathInside,
  parseAttachmentMetadataList,
} from "./attachment.js";
import {
  createCaptchaChallenge,
  extractTokenFromRequest,
  isAuthorizedRequest,
  validateCaptchaAnswer,
  validateLoginCredentials,
} from "./auth.js";
import { BoardDeviceStore, normalizeBoardId } from "./board-device.js";
import {
  BoardPreferencesStore,
  normalizeWeatherCity,
} from "./board-preferences.js";
import {
  ClaudeCodeConfigService,
  testClaudeCodeConfig,
} from "./claude-code-config-service.js";
import { ClaudeCodeUnifiedConfig } from "./claude-code-unified-config.js";
import {
  CodexAppServerRequestError,
  type CodexConfigReadResponse,
  type CodexSkillsListResponse,
} from "./codex-app-server-client.js";
import { CodexProviderRuntimeClient } from "./codex-provider-runtime-client.js";
import { CodexProviderRuntimeConfig } from "./codex-provider-runtime-config.js";
import { CodexProviderArchiveTransfer } from "./codex-provider-archive-transfer.js";
import { CodexSessionImportService } from "./codex-session-import.js";
import { buildCodexProviderConfigSummary } from "./codex-provider-config.js";
import { CodexAccountService } from "./codex-account-service.js";
import {
  CodexExtensionBusyError,
  CodexExtensionService,
  CodexExtensionValidationError,
} from "./codex-extension-service.js";
import {
  matchCodexExtensionRoute,
  parseCodexSkillSelection,
} from "./codex-extension-route.js";
import { DeepSeekHarnessExtensionCatalog } from "./deepseek-harness-extension-catalog.js";
import { handleExtensionCenterRoute } from "./extension-center-route.js";
import { ExtensionCenterService } from "./extension-center-service.js";
import { clearCodexMcpOauthCallbackOverrides } from "./codex-mcp-oauth-migration.js";
import {
  CodexMemoryService,
  CodexMemoryUnsupportedError,
} from "./codex-memory-service.js";
import { testCodexProviderConfig } from "./codex-provider-config-service.js";
import { handleOfficialCodexAccountRoute } from "./codex-official-account-route.js";
import { AntigravityAccountService } from "./antigravity-account-service.js";
import { handleAntigravityAccountRoute } from "./antigravity-account-route.js";
import { IMPORT_BYTES, inheritInitialCodexProvider, readCodexImport } from "./codex-provider-import.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";
import { resolveCodexArchiveProviderId, type StoredProviderConfig } from "./provider-config.js";
import { buildProviderRuntimeDiagnostics } from "./provider-runtime-diagnostics.js";
import { buildDiagnosticsInsights } from "./diagnostics-insights.js";
import { FilesystemRootsStore, FILESYSTEM_ROOT_LIMITS } from "./filesystem-roots-store.js";
import { handleFilesystemRootsRoute } from "./filesystem-roots-route.js";
import { WorkspaceGitBrowserService } from "./workspace-git-browser.js";
import { handleWorkspaceGitBrowserRoute } from "./workspace-git-browser-route.js";
import { WorkspaceGitStatusService } from "./workspace-git-status.js";
import { WorkspaceGitHistoryService } from "./workspace-git-history.js";
import { handleWorkspaceGitRoute, handleWorkspaceGitHistoryRoute } from "./workspace-git-route.js";
import { enabledAgentProviders } from "./provider-protocol.js";
import {
  CodexRuntimeCapabilityService,
  createGatewayProtocolCapabilities,
} from "./codex-runtime-capabilities.js";
import { ClaudeCodeRuntimeClient } from "./claude-code-runtime-client.js";
import { AntigravityRuntimeClient } from "./antigravity-runtime-client.js";
import { DevecoCodeRuntimeClient } from "./deveco-code-runtime-client.js";
import { PiAgentExtensionCatalog } from "./pi-agent-extension-catalog.js";
import { ClaudeCodeExtensionCatalog } from "./claude-code-extension-catalog.js";
import { PiAgentRuntimeClient } from "./pi-agent-runtime-client.js";
import { PiAgentSdkInstaller } from "./pi-agent-sdk-installer.js";
import { CodexRuntimeInstaller } from "./codex-runtime-installer.js";
import { resolveCurrentCodexRuntime } from "./codex-runtime-route.js";
import { ClaudeRuntimeInstaller, setDefaultClaudeRuntimeInstaller } from "./claude-runtime-installer.js";
import { AntigravityRuntimeInstaller } from "./antigravity-runtime-installer.js";
import { DevecoCodeRuntimeInstaller } from "./deveco-code-runtime-installer.js";
import { handleRuntimeManagerRoute } from "./runtime-manager-route.js";
import { DeepSeekHarnessRuntimeClient } from "./deepseek-harness-runtime-client.js";
import {
  ChannelPluginInstaller,
  inspectInstalledChannelPlugin,
} from "./channel-plugin-installer.js";
import { ChannelPluginManager } from "./channel-plugin-manager.js";
import {
  ChannelPluginRouteService,
  isAuthenticatedChannelPluginRoute,
} from "./channel-plugin-route.js";
import { ChannelPluginWorker } from "./channel-plugin-worker.js";
import { normalizeClientBaseUrl } from "./client-base-url.js";
import { ConsoleTtlCache } from "./console-cache.js";
import { CodexImportSyncCursorStore } from "./codex-import-sync-cursor.js";
import { buildConsoleActivityFeed } from "./console-activity-feed.js";
import { buildConsoleConnectionSnapshot } from "./console-connection.js";
import { attachConsoleWebSocketServer } from "./console-websocket-server.js";
import {
  buildConsoleOverview,
  type ConsoleOverview,
} from "./console-overview.js";
import {
  buildConsoleQualityAnalytics,
  type ConsoleQualityAnalytics,
} from "./console-quality-analytics.js";
import { buildConsoleApprovalDetails, buildConsoleSummary } from "./console-summary.js";
import { deduplicatePendingApprovalRequests } from "./approval-dedupe.js";
import { handleConsoleGatewayUpdateRoute } from "./console-gateway-update-route.js";
import {
  buildConsoleUsageAnalytics,
  type ConsoleUsageView,
  type ConsoleUsagePeriod,
} from "./console-usage-analytics.js";
import { serveConsoleAsset } from "./console-static.js";
import {
  CONSOLE_WORKBENCH_CHANGED_FILE_LIMIT,
  selectPendingSessionActions,
} from "./console-workbench.js";
import { loadGatewayConfig } from "./config.js";
import { buildGatewayHealthResponse } from "./gateway-health.js";
import { JsonBodyReadError, readJsonBody } from "./http-json-body.js";
import { handleSessionSubagentStopRoute } from "./session-subagent-stop-route.js";
import { activateModelReasoningPolicy, getBuiltinModelReasoningPolicy } from "./model-reasoning-policy.js";
import { ModelReasoningPolicyStore } from "./model-reasoning-policy-store.js";
import { handleModelReasoningPolicyRoute } from "./model-reasoning-policy-route.js";
import { handleModelCapabilitiesModelsDevRoute } from "./model-capabilities-models-dev-route.js";
import { GatewayRelayClient } from "./relay-client.js";
import { GatewayRelayController } from "./relay-controller.js";
import { handleGatewayRelayConsoleRoute } from "./relay-console-route.js";
import { GatewayRelayEnrollmentClient } from "./relay-enrollment-client.js";
import {
  GatewayRelayIdentityStore,
  getRelayIdentityE2eeKeyPair,
} from "./relay-identity-store.js";
import { GatewayRelayPreferenceStore } from "./relay-preference-store.js";
import { AppUsageRegistry } from "./app-usage-registry.js";
import { describeGatewayDevice } from "./gateway-device-info.js";
import { deriveUsageReportUrl, postUsageReport } from "./usage-report-client.js";
import { handleUsageReportRoute } from "./usage-report-route.js";
import { UsageReportScheduler } from "./usage-report-scheduler.js";
import { InputRequestStore } from "./input-request-store.js";
import { IlinkClient } from "./ilink-client.js";
import {
  IlinkManagedWorker,
  IlinkNotificationChannelAdapter,
} from "./ilink-notification-channel.js";
import { FeishuNotificationChannelAdapter } from "./feishu-notification-channel.js";
import { readInlineVisualizationFile } from "./inline-visualization-file.js";
import { McpOauthCallbackProxy } from "./mcp-oauth-callback-proxy.js";
import { NewApiProviderUsageService } from "./newapi-provider-usage.js";
import { ProviderUsageService } from "./provider-usage.js";
import { resolveProviderUsageRequest } from "./provider-usage-route.js";
import { handleProviderQuotaSummaryRoute } from "./provider-quota-summary-route.js";
import { PiModelCatalogService } from "./pi-agent-model-catalog.js";
import { handlePiModelCatalogRoute } from "./pi-agent-model-catalog-route.js";
import { NotificationChannelRegistry } from "./notification-channel.js";
import { NotificationOutboxWorker } from "./notification-outbox.js";
import { GatewayPersistence } from "./persistence.js";
import { EXTENSION_CENTER_HTTP_ROUTES } from "./protocol.js";
import {
  createGatewayShutdownTask,
  createGracefulSignalForwarder,
} from "./gateway-shutdown.js";
import { FeishuBindingStore } from "./feishu-binding-store.js";
import { FeishuConversationStore } from "./feishu-conversation-store.js";
import { FeishuConversationService } from "./feishu-conversation-service.js";
import { FeishuInbox } from "./feishu-inbox.js";
import { FeishuApprovalService } from "./feishu-approval-service.js";
import {
  FeishuApprovalShortCodeStore,
  LazyFeishuApprovalTokenService,
} from "./feishu-approval-token.js";
import { handleSessionListRoute } from "./session-list-route.js";
import { SessionStore } from "./session-store.js";
import { ScheduleDraftService } from "./schedule-draft-service.js";
import { ScheduleEngine } from "./schedule-engine.js";
import { ScheduleExecutor } from "./schedule-executor.js";
import { ScheduleRunOutputStore } from "./schedule-run-output-store.js";
import { ScheduleConfigurationService } from "./schedule-configuration.js";
import {
  isAuthenticatedScheduleRoute,
  isInternalScheduleRoute,
  ScheduleRouteService,
} from "./schedule-route.js";
import { ScheduleStore, MAX_RUN_ENTRIES } from "./schedule-store.js";
import {
  ScheduleToolPolicy,
  ScheduleToolTokenRegistry,
} from "./schedule-tool-policy.js";
import { parseStartSessionBody } from "./session-create-request.js";
import { SESSION_MODEL_REQUIRED_ERROR } from "./provider-model-resolution.js";
import {
  collectProviderSessionReferences,
  SessionProviderResolver,
} from "./session-provider-resolver.js";
import {
  SessionHistoryStore,
  trimSessionTimelineEntriesToRecentTimestampBoundary,
  type SessionTimelineEntry,
} from "./session-history.js";
import { pipeFileToResponse } from "./http-file-stream.js";
import {
  SessionImportJobCapacityError,
  SessionImportJobService,
} from "./session-import-job.js";
import { SessionSubagentHistoryStore } from "./session-subagent-history.js";
import { buildClientSessionEventPage, buildClientSessionEventPageAsync } from "./session-event-page.js";
import { enrichSessionEventPageWithTurnFiles } from "./session-event-turn-file-metadata.js";
import { SessionInsightService } from "./session-insight-service.js";
import { buildSessionSummary } from "./session-summary.js";
import {
  buildSessionTimelinePage,
  SessionTimelineCursorError,
} from "./session-timeline-page.js";
import {
  buildSessionTokenUsageSnapshot,
  SessionTokenUsageStore,
} from "./session-token-usage.js";
import { matchSessionChildRoute } from "./session-child-route.js";
import {
  filterSessionActionList,
  parseSessionActionListLimit,
} from "./session-action-list.js";
import { attachGatewayWebSocketServer } from "./websocket-server.js";
import { getWebSocketClientSnapshot } from "./websocket-client-registry.js";
import {
  CodexSessionManager,
  SessionActionUnavailableError,
} from "./codex-session-manager.js";
import {
  listFilesystemDirectory,
  MAX_DIRECTORY_PICKER_ENTRIES,
} from "./directory-listing.js";
import { fetchRenderedDocument } from "./document-content.js";
import {
  filterApprovalForClient,
  parseIncludeRaw,
} from "./event-payload-filter.js";
import {
  buildRuntimeModelCatalogFromProviders,
} from "./runtime-models.js";
import { ProviderModelDiscoveryService } from "./provider-model-discovery-service.js";
import {
  discoverCodexModelOptions,
  discoverHttpModelOptions,
} from "./provider-model-discovery-adapters.js";
import { UpdateManifestService } from "./update-manifest.js";
import { GatewayUpdateCoordinator } from "./gateway-update-coordinator.js";
import { installGatewayVersion, assertExactGatewayVersion, resolveGatewayNpmPrefix } from "./gateway-self-update.js";
import { scheduleGatewayRestartHandoff } from "./gateway-update-handoff.js";
import {
  getPublishedAppFileCacheControl,
  getPublishedAppFileContentType,
  getPublishedAppFileNotFoundMessage,
  matchPublishedAppFileRoute,
  type PublishedAppFileRoute,
} from "./published-app-file.js";
import { consumeQrLoginTicket } from "./qr-login-ticket.js";
import { buildWidgetSummary } from "./widget-summary.js";
import {
  buildServerHealthSnapshot,
  buildServerSlowHealthSnapshot,
  SystemCpuUsageSampler,
  type ServerHealthSnapshot,
  type ServerSlowHealthSnapshot,
} from "./server-health.js";
import { UsageLedgerStore } from "./usage-ledger.js";
import { WeatherCityNotFoundError, WeatherService } from "./weather-service.js";
import {
  SESSION_PERMISSION_MODE_MESSAGE,
  SESSION_REASONING_EFFORT_MESSAGE,
  parseSessionMemoryMode,
  parseSessionPermissionMode,
  parseSessionReasoningEffort,
  parseSessionServiceTier,
  sessionTypeOf,
  type RemoteSession,
  type SessionAttachment,
  type SessionReasoningEffort,
} from "./session.js";
import { SessionBusyError } from "./session-turn-lock.js";
import { buildSessionBusyPayload } from "./session-busy-response.js";
import { resolveSessionImageFile } from "./session-image.js";
import {
  listSessionWorkspaceDirectory,
  readSessionTextFile,
  resolveSessionDownloadFile,
  resolveSessionFileLink,
} from "./session-file-access.js";
import {
  isPathWithinAllowedRoots,
  normalizeAllowedFilesystemRoots,
  normalizeWorkspacePath,
} from "./workspace-path.js";
import {
  listWorkspaceDirectory,
  readWorkspaceFile,
  searchWorkspaceFiles,
  validateWorkspaceFileReferences,
} from "./workspace-file.js";

function resolveConfiguredPath(configuredPath: string): string {
  return path.isAbsolute(configuredPath)
    ? configuredPath
    : path.resolve(process.cwd(), configuredPath);
}

function networkBaseUrls(host: string, port: number): string[] {
  const urls = new Set<string>();
  const listensOnAllInterfaces = host === "0.0.0.0" || host === "::";
  urls.add(`http://${listensOnAllInterfaces ? "127.0.0.1" : host}:${port}`);

  if (listensOnAllInterfaces) {
    for (const entries of Object.values(os.networkInterfaces())) {
      for (const entry of entries ?? []) {
        if (entry.family === "IPv4" && !entry.internal) {
          urls.add(`http://${entry.address}:${port}`);
        }
      }
    }
  }

  return [...urls];
}

function printStartupBanner(input: {
  envPath: string;
  dataDirectoryPath: string;
  appReleaseDirectoryPath: string;
  updateManifestFilePath: string;
}): void {
  const urls = networkBaseUrls(config.host, config.port);
  const localUrl = urls[0] ?? `http://127.0.0.1:${config.port}`;
  const lanUrls = urls.slice(1);
  const lines = [
    "========================================",
    " rCoding Gateway",
    "========================================",
    ` Version : ${config.gatewayVersion}`,
    " Status  : running",
    ` Listen  : http://${config.host}:${config.port}`,
    ` Console : ${localUrl}/console`,
    ` App URL : ${lanUrls[0] ?? localUrl}`,
    ` Config  : ${input.envPath}`,
    ` Data    : ${input.dataDirectoryPath}`,
    ` Releases: ${input.appReleaseDirectoryPath}`,
    ` Manifest: ${input.updateManifestFilePath}`,
    "----------------------------------------",
    " App connection:",
    "  1. Open the rCoding app.",
    "  2. Use the App URL above as the Gateway address.",
    "  3. Find the username, password, and token in the config file.",
    "----------------------------------------",
    " Service commands:",
    "  rcoding-gateway service status",
    "  rcoding-gateway service restart",
    "  rcoding-gateway service stop",
    "========================================",
  ];
  console.log(lines.join("\n"));
}

const { migrateGatewayUserDirectories } = await import("./gateway-directory-migration.js");
const { loadGatewayEnvFile } = await import("./gateway-env.js");
const { resolveGatewayUserDirectories } = await import("./user-paths.js");
migrateGatewayUserDirectories();
await loadGatewayEnvFile(resolveGatewayUserDirectories(process.env).envPath);
const config = loadGatewayConfig();
const codexRuntimeCapabilityService = new CodexRuntimeCapabilityService(config);
const assistantSessionCapability =
  await codexRuntimeCapabilityService.getAssistantSessionCapability();
const gatewayProtocolCapabilities = createGatewayProtocolCapabilities(
  assistantSessionCapability,
);
const gatewayPackageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const dataDirectoryPath = resolveConfiguredPath(config.dataDir);
const modelReasoningPolicyStore = await ModelReasoningPolicyStore.open({
  filePath: path.join(dataDirectoryPath, "model-reasoning-policy.json"), builtin: getBuiltinModelReasoningPolicy(),
});
activateModelReasoningPolicy(modelReasoningPolicyStore);
const relayIdentityStore = new GatewayRelayIdentityStore(
  path.join(dataDirectoryPath, "relay-identity.json"),
);
const relayController = new GatewayRelayController({
  relayServiceUrl: config.relayServiceUrl,
  legacyConfig: config.relay,
  gatewayVersion: config.gatewayVersion,
  preferenceStore: new GatewayRelayPreferenceStore(
    path.join(dataDirectoryPath, "relay-preference.json"),
  ),
  identityStore: relayIdentityStore,
  enrollmentClient: new GatewayRelayEnrollmentClient(),
  clientFactory: (identity) => new GatewayRelayClient({
    relayUrl: identity.gatewayUrl,
    gatewayId: identity.gatewayId,
    gatewayToken: identity.gatewayToken,
    gatewayVersion: config.gatewayVersion,
    gatewayPort: config.port,
    e2eeIdentity: getRelayIdentityE2eeKeyPair(identity),
    requireE2ee: true,
  }),
});
try {
  await relayController.loadPreference();
} catch (error) {
  // 偏好损坏时必须安全回退为关闭，且不能阻止 Gateway 局域网功能启动。
  console.warn(
    "[gateway-relay] 远程访问偏好读取失败，已保持关闭:",
    error instanceof Error ? error.message : String(error),
  );
}
const assistantSessionRuntime = new AssistantSessionRuntime(
  config.assistantSessionDataDir,
);
const appReleaseDirectoryPath = resolveConfiguredPath(
  config.appReleaseDirectory,
);
const updateManifestFilePath = config.updateManifestFilePath
  ? resolveConfiguredPath(config.updateManifestFilePath)
  : "";
const versionDirectoryPath = updateManifestFilePath
  ? path.dirname(updateManifestFilePath)
  : path.join(dataDirectoryPath, "version");
const allowedFilesystemRoots = normalizeAllowedFilesystemRoots(
  config.allowedFilesystemRoots,
);
const filesystemRootsStore = new FilesystemRootsStore(
  path.join(dataDirectoryPath, "filesystem-roots.json"), allowedFilesystemRoots,
);
await filesystemRootsStore.load();
// config、SessionManager 的浅拷贝、目录浏览和 Undo 共用此引用；添加时仅原地追加。
config.allowedFilesystemRoots = allowedFilesystemRoots;
const workspaceGitStatusService = new WorkspaceGitStatusService(allowedFilesystemRoots);
const workspaceGitHistoryService = new WorkspaceGitHistoryService(allowedFilesystemRoots);
const workspaceGitBrowserService = new WorkspaceGitBrowserService(allowedFilesystemRoots, () => workspaceGitStatusService.invalidate());
const persistence = new GatewayPersistence(dataDirectoryPath, {
  eventHistoryRetention: config.eventHistoryRetention,
});
let invalidateConsoleDerivedCaches = (): void => undefined;
const usageHistorySupplement = persistence.loadUsageHistorySupplement();
if (usageHistorySupplement) {
  console.info(
    "[gateway] 已加载历史用量补充快照:",
    `${Object.keys(usageHistorySupplement.sessions).length} 个会话，`
      + `${Object.keys(usageHistorySupplement.daily).length} 个活跃日`,
  );
}
const sessionTokenUsageSnapshot = persistence.loadSessionTokenUsage();
const usageLedgerStore = new UsageLedgerStore(persistence.loadUsageLedger());
const recoveredUsageSessionCount =
  usageLedgerStore.recoverFromSessionTokenUsage(sessionTokenUsageSnapshot);
if (recoveredUsageSessionCount > 0) {
  console.warn(
    `[gateway] 已从会话 Token 快照恢复 ${recoveredUsageSessionCount} 个全局账本会话`,
  );
}
persistence.saveUsageLedger(usageLedgerStore.toSnapshot());
const sessionTokenUsageStore = new SessionTokenUsageStore(
  sessionTokenUsageSnapshot,
);
const codexImportSyncCursorStore = new CodexImportSyncCursorStore(
  persistence.loadCodexImportSyncCursors(),
  (snapshot) => {
    persistence.saveCodexImportSyncCursors(snapshot);
  },
);
const sessionStore = new SessionStore(
  persistence.loadSessions(),
  (sessions) => {
    persistence.saveSessions(sessions);
  },
);
const clearedClaudeContextCount = sessionTokenUsageStore.clearLegacyClaudeContext(sessionStore.listSessions());
if (clearedClaudeContextCount > 0) {
  console.info(`[gateway] 已清除 ${clearedClaudeContextCount} 个 Claude 会话的旧上下文估值，累计消耗保留`);
}
const clearedAcpContextCount = sessionTokenUsageStore.clearLegacyAcpContext(sessionStore.listSessions());
if (clearedAcpContextCount > 0) {
  console.info(`[gateway] 已清除 ${clearedAcpContextCount} 个 ACP 会话的旧上下文估值，累计消耗保留`);
}
persistence.saveSessionTokenUsage(sessionTokenUsageStore.toSnapshot());
const turnFileUndoRoot = path.join(dataDirectoryPath, "turn-file-undo");
const turnFileUndo = new TurnFileUndoService({
  store: new TurnFileUndoStore(turnFileUndoRoot),
  access: new UndoWorkspaceAccess(allowedFilesystemRoots, turnFileUndoRoot),
  getSession: (id) => sessionStore.getSessionById(id),
  listSessions: () => sessionStore.listSessions(),
  onError: (code) => console.warn("[turn-file-undo]", code),
});
const sessionInsightService = new SessionInsightService({
  persistence,
  readDiffContent: (sessionId, ref) => agentContentStore.readAllRetained(sessionId, ref),
  getSession: (sessionId) => sessionStore.getSessionById(sessionId),
  loadRecentEntries: (sessionId, maxEntries) =>
    persistence.loadRecentSessionHistoryEntries(sessionId, maxEntries),
  hasEarlierHistory: (sessionId) =>
    persistence.hasArchivedSessionHistory(sessionId),
});
const scheduleRunOutputStore = new ScheduleRunOutputStore(path.join(dataDirectoryPath, "schedule-run-results"));
const restoredScheduleRuns = persistence.loadScheduleRuns().slice(-MAX_RUN_ENTRIES);
const retainScheduleRunOutputs = (ids: string[]) => {
  try { scheduleRunOutputStore.retain(ids); }
  catch { console.warn("[schedule-result] 清理过期结果失败，将在后续运行状态更新时重试"); }
};
retainScheduleRunOutputs(restoredScheduleRuns.map((run) => run.id));
const scheduleStore = new ScheduleStore(
  {
    schedules: persistence.loadSchedules(),
    drafts: persistence.loadScheduleDrafts(),
    runs: restoredScheduleRuns,
    outbox: persistence.loadNotificationOutbox(),
    channels: persistence.loadNotificationChannels(),
  },
  {
    onSchedulesChange: (schedules) => persistence.saveSchedules(schedules),
    onDraftsChange: (drafts) => persistence.saveScheduleDrafts(drafts),
    onRunsChange: (runs) => {
      persistence.saveScheduleRuns(runs);
      retainScheduleRunOutputs(runs.map((run) => run.id));
    },
    onOutboxChange: (entries) => persistence.saveNotificationOutbox(entries),
    onChannelsChange: (channels) =>
      persistence.saveNotificationChannels(channels),
  },
);
const scheduleToolTokenRegistry = new ScheduleToolTokenRegistry();
const scheduleToolPolicy = new ScheduleToolPolicy({
  internalUrl: config.scheduleInternalUrl,
  tokenIssuer: scheduleToolTokenRegistry,
});
const restoredApprovals = persistence.loadApprovals();
const migratedPiRules = migratePiApprovalRules(persistence.loadApprovalRules(), restoredApprovals, sessionStore.listSessions());
if (migratedPiRules.changed) {
  persistence.saveApprovalRules(migratedPiRules.rules);
  console.info(`[gateway] 已迁移 ${migratedPiRules.migrated} 条 Pi 长期授权规则`);
}
const approvalStore = new ApprovalStore(
  restoredApprovals,
  migratedPiRules.rules,
  (sessionId, approvals) => {
    persistence.saveApprovalsBySession(sessionId, approvals);
    invalidateConsoleDerivedCaches();
  },
  (rules) => {
    persistence.saveApprovalRules(rules);
    invalidateConsoleDerivedCaches();
  },
);
const inputRequestStore = new InputRequestStore(
  persistence.loadInputRequests(),
  (sessionId, requests) => {
    persistence.saveInputRequestsBySession(sessionId, requests);
    invalidateConsoleDerivedCaches();
  },
);
const boardDeviceStore = new BoardDeviceStore(
  persistence.loadBoardDevices(),
  (devices) => {
    persistence.saveBoardDevices(devices);
  },
);
const boardPreferencesStore = new BoardPreferencesStore(
  persistence.loadBoardPreferences(),
  (snapshot) => {
    persistence.saveBoardPreferences(snapshot);
  },
);
const firstProviderInstall = !persistence.hasProviderConfigs() && !persistence.loadCodexProviderConfig()
  && !persistence.loadClaudeCodeConfig();
const claudeCodeConfigService = new ClaudeCodeConfigService(
  config,
  persistence,
);
const unifiedProviderService = new UnifiedProviderConfigService(persistence);
const inheritedCodex = await inheritInitialCodexProvider(firstProviderInstall, config.codexConfigPath, unifiedProviderService)
  .catch(() => console.warn("[codex-import] 未能继承本机配置；可在 Provider 管理中手动导入。"));
const officialCodexProvider = unifiedProviderService.ensureOfficialCodexProvider(firstProviderInstall && !inheritedCodex);
const codexRuntimeConfig = new CodexProviderRuntimeConfig(config);
const legacyCodexSessionsRoot = path.join(path.dirname(config.codexConfigPath), "sessions");
const codexImportService = new CodexSessionImportService(() => [
  ...unifiedProviderService.getAllProviders()
    .filter((provider) => provider.type === "codex" || provider.type === "openai-compatible")
    .map((provider) => path.join(codexRuntimeConfig.homePath(provider.id), "sessions")),
  legacyCodexSessionsRoot,
]);
const codexArchiveTransfer = new CodexProviderArchiveTransfer(legacyCodexSessionsRoot,
  (threadId) => codexImportService.findArchivePathByThreadId(threadId));
const mcpOauthCallbackProxy = new McpOauthCallbackProxy();
const claudeCodeUnifiedConfig = new ClaudeCodeUnifiedConfig(
  unifiedProviderService,
  claudeCodeConfigService,
);
const weatherService = new WeatherService();
const historyStore = new SessionHistoryStore(
  {
    loadSessionHistorySnapshot: (sessionId, limit, cursor) => persistence.loadSessionHistorySnapshot(sessionId, limit, cursor),
    loadRecentSessionHistoryAsync: (sessionId, rounds) => persistence.loadRecentSessionHistoryAsync(sessionId, rounds),
    streamSessionHistory: (sessionId) => persistence.streamSessionHistory(sessionId),
    loadRecentSessionHistory: (sessionId, maxRounds) =>
      persistence.loadRecentSessionHistory(sessionId, maxRounds),
    loadRecentSessionHistoryEntries: (sessionId, maxEntries) =>
      persistence.loadRecentSessionHistoryEntries(sessionId, maxEntries),
    loadRecentSessionHistoryEntriesBefore: (
      sessionId,
      maxEntries,
      beforeTimestamp,
    ) =>
      persistence.loadRecentSessionHistoryEntriesBefore(
        sessionId,
        maxEntries,
        beforeTimestamp,
      ),
    loadRecentSessionHistoryEntriesAfter: (
      sessionId,
      maxEntries,
      afterTimestamp,
    ) =>
      persistence.loadRecentSessionHistoryEntriesAfter(
        sessionId,
        maxEntries,
        afterTimestamp,
      ),
    flushSessionHistory: (sessionId) =>
      persistence.flushSessionHistory(sessionId),
    deleteSessionHistory: (sessionId) =>
      persistence.deleteSessionHistory(sessionId),
  },
  (sessionId, entry) => {
    persistence.appendSessionHistory(sessionId, entry);
    sessionInsightService.record(sessionId, entry);
    if (usageLedgerStore.recordTimelineEntry(entry)) {
      persistence.scheduleUsageLedgerSave(() => usageLedgerStore.toSnapshot());
    }
    if (sessionTokenUsageStore.recordTimelineEntry(entry)) {
      persistence.scheduleSessionTokenUsageSave(() => sessionTokenUsageStore.toSnapshot());
    }
  },
);
const subagentHistoryStore = new SessionSubagentHistoryStore({
  loadRecentEntries: (storageKey, maxEntries) =>
    persistence.loadRecentSessionHistoryEntries(storageKey, maxEntries),
  loadRecentEntriesBefore: (storageKey, maxEntries, beforeTimestamp) =>
    persistence.loadRecentSessionHistoryEntriesBefore(
      storageKey,
      maxEntries,
      beforeTimestamp,
    ),
  loadRecentEntriesAfter: (storageKey, maxEntries, afterTimestamp) =>
    persistence.loadRecentSessionHistoryEntriesAfter(
      storageKey,
      maxEntries,
      afterTimestamp,
    ),
  onAppend: (storageKey, entry) => {
    persistence.appendSessionHistory(storageKey, entry);
  },
  onDelete: (storageKey) => {
    persistence.deleteSessionHistory(storageKey);
  },
});
const appServerClient = new CodexProviderRuntimeClient(config, {
  getProviders: () => unifiedProviderService.getAllProviders(),
  getProvider: (id) => unifiedProviderService.getStoredSnapshot(id),
  getSessions: () => sessionStore.listSessions(),
  runtimeConfig: codexRuntimeConfig,
  hasArchive: async (threadId) => Boolean(await codexImportService.findArchivePathByThreadId(threadId)),
  recoverArchive: async (threadId, providerId, homePath) => {
    await codexArchiveTransfer.recover(threadId, providerId, homePath);
    codexImportService.invalidateArchiveIndex();
  },
  resolveUnboundThread: async (threadId) => {
    const archive = await codexImportService.findArchivePathByThreadId(threadId);
    if (!archive) return undefined;
    const providers = unifiedProviderService.getAllProviders()
      .filter((p) => p.type === "codex" || p.type === "openai-compatible");
    const owner = providers.find((p) => archive.startsWith(`${codexRuntimeConfig.homePath(p.id)}${path.sep}`));
    if (owner) return owner.id;
    const metadata = await codexImportService.loadMetadataByThreadId(threadId);
    // 未绑定的历史仅能根据明确的归档归属恢复，不能猜测为当前默认服务。
    return resolveCodexArchiveProviderId(providers, metadata?.modelProvider);
  },
});
const codexRuntimeInstaller = new CodexRuntimeInstaller(
  config.codexRuntimeDir ?? path.join(path.dirname(config.piAgentRuntimeDir), "codex"),
);
const claudeRuntimeInstaller = new ClaudeRuntimeInstaller(
  config.claudeRuntimeDir ?? path.join(path.dirname(config.piAgentRuntimeDir), "claude-code"),
);
setDefaultClaudeRuntimeInstaller(claudeRuntimeInstaller);
const antigravityRuntimeInstaller = new AntigravityRuntimeInstaller();
const devecoCodeRuntimeInstaller = new DevecoCodeRuntimeInstaller();
function refreshCodexRuntimeConfig() {
  const resolved = resolveCurrentCodexRuntime(codexRuntimeInstaller.runtimeDir);
  config.codexCommand = resolved.executable;
  config.codexCommandArgs = resolved.argumentPrefix;
  config.codexCommandDisplay = resolved.displayCommand;
  config.codexRuntimeAvailable = resolved.available;
  config.codexRuntimeSource = resolved.source;
  invalidateConsoleDerivedCaches();
  return resolved;
}
// Codex 改为真正按需懒启动：启动期不再强制拉起 app-server，未安装 Codex 时也不影响 Gateway 启动。
const officialCodexConfigPath = path.join(codexRuntimeConfig.homePath(officialCodexProvider.id), "config.toml");
await clearCodexMcpOauthCallbackOverrides(officialCodexConfigPath);
const codexProviderServices = new CodexProviderServices(config, appServerClient, () => unifiedProviderService.getAllProviders());
const codexMemoryService = new CodexMemoryService(appServerClient);
const legacyCodexExtensionService = new CodexExtensionService(appServerClient);
const codexExtensionService = legacyCodexExtensionService;
const codexAccountService = new CodexAccountService(appServerClient);
const legacyProviderUsageService = new NewApiProviderUsageService(() =>
  unifiedProviderService.findFirstByType("openai-compatible"),
);
const providerUsageService = new ProviderUsageService(
  unifiedProviderService,
  codexAccountService,
);
const claudeCodeClient = new ClaudeCodeRuntimeClient(config, undefined, () =>
  claudeCodeUnifiedConfig.getRuntimeConfig(),
);
const agentContentStore = new AgentContentStore(
  path.join(dataDirectoryPath, "agent-content"),
);
const piAgentSdkInstaller = new PiAgentSdkInstaller(config.piAgentRuntimeDir);
const piModelCatalogService = new PiModelCatalogService();
const piAgentClient = new PiAgentRuntimeClient(config, () =>
  unifiedProviderService.findFirstByType("pi-agent"),
  { sdkInstaller: piAgentSdkInstaller, contentStore: agentContentStore },
);
const deepseekHarnessClient = new DeepSeekHarnessRuntimeClient(config, () =>
  unifiedProviderService.findFirstByType("deepseek-harness"),
);
const antigravityClient = new AntigravityRuntimeClient({ autoReplenishWarmStandby: true });
const antigravityAccountService = new AntigravityAccountService({
  installer: antigravityRuntimeInstaller,
  runtimeClient: antigravityClient,
  metadataFilePath: path.join(dataDirectoryPath, "antigravity-account-meta.json"),
  onAuthChanged: (event) => {
    invalidateConsoleDerivedCaches();
    if (event === "login") {
      for (const provider of unifiedProviderService.getAllProviders()) {
        if (provider.type === "antigravity" && provider.enabled) {
          void modelDiscovery.getModels(provider, true).catch(() => undefined);
        }
      }
    }
  },
});

// deveco CLI 在 HOME 目录下只返回降级模型目录（deveco/glm-5），探测必须使用非 HOME 的独立空目录。
const devecoCodeProbeCwd = path.join(dataDirectoryPath, "deveco-code-probe");
mkdirSync(devecoCodeProbeCwd, { recursive: true });
const devecoCodeClient = new DevecoCodeRuntimeClient({ autoReplenishWarmStandby: true, cwd: devecoCodeProbeCwd });
function modelDiscoveryProviders(): StoredProviderConfig[] {
  return unifiedProviderService.getAllProviders();
}
const modelDiscovery: ProviderModelDiscoveryService = new ProviderModelDiscoveryService({
  getProviders: modelDiscoveryProviders,
  runtimeVersion: `${config.gatewayVersion}/codex-0.169.0/pi-0.85.1`,
  onRefresh: (providerId, models) => {
    console.info("[model-discovery]", JSON.stringify({
      providerId, modelCount: models.length,
      reasoningModels: models.filter((model) => model.reasoning?.status === "supported").length,
    }));
    const provider = unifiedProviderService.getStoredSnapshot(providerId);
    if (provider?.type === "openai-compatible" || provider?.type === "codex") codexRuntimeConfig.setDiscoveredModels(providerId, models);
  },
});
modelDiscovery.register("codex", (provider, signal) =>
  discoverCodexModelOptions(appServerClient, signal, provider.id),
);
modelDiscovery.register("openai-compatible", discoverHttpModelOptions);
modelDiscovery.register("claude-code", (provider, signal) => {
  if (provider.type !== "claude-code") throw new Error("invalid_provider_type");
  return claudeCodeClient.discoverModels(provider, signal);
});
modelDiscovery.register("pi-agent", (provider, signal) => {
  if (provider.type !== "pi-agent") throw new Error("invalid_provider_type");
  return piAgentClient.discoverModels(provider, signal);
});
modelDiscovery.register("deepseek-harness", (provider, signal) => {
  if (provider.type !== "deepseek-harness") throw new Error("invalid_provider_type");
  return deepseekHarnessClient.discoverModels(provider, signal);
});
// Provider 刷新接口仍走统一发现服务；Runtime 内部会复用 ACP 模型缓存和热待机进程。
modelDiscovery.register("antigravity", (_provider, signal) => antigravityClient.discoverModels(signal));
modelDiscovery.register("deveco-code", (_provider, signal) => devecoCodeClient.discoverModels(signal));
unifiedProviderService.registerRuntimeTester("claude-code", async (provider) => {
  return testClaudeCodeConfig(provider);
});
unifiedProviderService.registerRuntimeTester("pi-agent", async (provider) => {
  return piAgentClient.testConfig(provider);
});
unifiedProviderService.registerRuntimeTester("antigravity", () => antigravityClient.testConfig());
unifiedProviderService.registerRuntimeTester("deveco-code", () => devecoCodeClient.testConfig());
unifiedProviderService.registerRuntimeTester("deepseek-harness", async (provider) => {
  if (!provider.enabled) {
    return { ok: false, message: "deepseek_harness_disabled" };
  }
  return deepseekHarnessClient.testConfig(provider);
});
unifiedProviderService.registerModelRefresher("deepseek-harness", async (provider) => {
  if (!provider.enabled || !provider.baseUrl?.trim()) {
    return [];
  }
  return deepseekHarnessClient.refreshModels(provider);
});
unifiedProviderService.registerRuntimeTester("codex", async (provider) => {
  if (!provider.enabled) return { ok: false, message: "session_provider_config_disabled" };
  const account = await appServerClient.request<{ account?: unknown }>("account/read",
    { providerConfigId: provider.id, refreshToken: false });
  return { ok: Boolean(account.account), message: account.account ? "官方账号已登录" : "请先登录官方 Codex 账号" };
});
unifiedProviderService.registerModelRefresher("codex", async (provider) =>
  (await modelDiscovery.getModels(provider, true)).map((model) => model.id));
const updateManifestService = new UpdateManifestService({
  manifestUrl: config.updateManifestUrl,
  currentGatewayVersion: config.gatewayVersion,
  manifestFilePath: updateManifestFilePath,
});
const gatewayUpdateCoordinator = new GatewayUpdateCoordinator({
  currentVersion: config.gatewayVersion,
  supported: (() => {
    try { resolveGatewayNpmPrefix(gatewayPackageRoot, process.platform); return true; }
    catch { return false; }
  })(),
  getTargetVersion: async () => {
    const snapshot = await updateManifestService.getSnapshot();
    const update = snapshot.gatewayUpdate;
    if (update?.errorMessage) {
      throw new Error("gateway_update_manifest_unavailable");
    }
    if (!update?.hasUpdate || !update.latestVersion) {
      throw new Error("gateway_update_not_available");
    }
    return assertExactGatewayVersion(update.latestVersion);
  },
  installVersion: (targetVersion, onStage) => installGatewayVersion({
    packageRoot: gatewayPackageRoot,
    nodePath: process.execPath,
    platform: process.platform,
    targetVersion,
  }, { onStage }),
  scheduleRestart: async () => {
    await scheduleGatewayRestartHandoff({
      packageRoot: gatewayPackageRoot,
      nodePath: process.execPath,
      platform: process.platform,
      homeDirectory: os.homedir(),
      handoffDirectory: dataDirectoryPath,
    });
  },
});
const agentTimelineStore = new AgentTimelineStore(
  path.join(dataDirectoryPath, "agent-timeline"),
);
// 统一记忆独立于各运行时；数据库不可用时普通会话仍可启动。
const gatewayMemory = new GatewayMemoryService(
  new GatewayMemoryStore(path.join(dataDirectoryPath, "gateway-memory", "memory.sqlite")),
  { list: () => unifiedProviderService.getAllProviders(), get: id => unifiedProviderService.getStoredSnapshot(id) },
  { projectEvidence: { session: id => sessionStore.getSessionById(id), workspaceAllowed: cwd => isPathWithinAllowedRoots(cwd,allowedFilesystemRoots) } },
);
await gatewayMemory.initialize();
const sessionManager = new CodexSessionManager(
  { ...config, codexConfigPath: officialCodexConfigPath },
  sessionStore,
  approvalStore,
  inputRequestStore,
  historyStore,
  appServerClient,
  claudeCodeClient,
  piAgentClient,
  deepseekHarnessClient,
  codexImportService,
  undefined,
  undefined,
  undefined,
  codexImportSyncCursorStore,
  { resolveEnabledSkill: (cwd: string, name: string, id?: string) => (id ? codexProviderServices.get(id).extensions : codexExtensionService).resolveEnabledSkill(cwd, name) },
  { getSettings: (id?: string) => (id ? codexProviderServices.get(id).memory : codexMemoryService).getSettings() },
  subagentHistoryStore,
  {
    getReasoningCapabilities: (provider, model, providerConfigId) =>
      modelDiscovery.getReasoningCapabilities(provider, model, providerConfigId),
    supportsReasoningEffort: (provider, model, reasoningEffort, providerConfigId) =>
      modelDiscovery.supports(provider, model, reasoningEffort, providerConfigId),
    getDefaultReasoningEffort: (provider, model, providerConfigId) =>
      modelDiscovery.getDefaultReasoningEffort(provider, model, providerConfigId),
    supportsServiceTier: (provider, model, serviceTier, providerConfigId) =>
      modelDiscovery.supportsServiceTier(provider, model, serviceTier, providerConfigId),
  },
  {
    capability: assistantSessionCapability,
    gatewayMemory,
    assistantApiTools: new AssistantApiTools({
      memoryRoot: path.join(config.assistantSessionDataDir, "memories"),
      callSchedule: (sessionId, operation, args) => new ScheduleInternalClient({
        internalUrl: config.scheduleInternalUrl,
        token: scheduleToolTokenRegistry.issue(sessionId), sourceSessionId: sessionId,
      }).call(operation, args),
    }),
    turnFileUndo,
    scheduleToolPolicy,
    timelineStore: agentTimelineStore,
    contentStore: agentContentStore,
    providerResolver: new SessionProviderResolver(unifiedProviderService),
    antigravityClient,
    flushAntigravityBinding: () => persistence.flushSessions(),
    devecoCodeClient,
    flushDevecoCodeBinding: () => persistence.flushSessions(),
    providerPolicyService: (providerId) => new AssistantSessionPolicyService({
      readConfig: () => appServerClient.request<CodexConfigReadResponse>("config/read", { includeLayers: false, providerConfigId: providerId }),
      listSkills: (cwd, forceReload) => appServerClient.request<CodexSkillsListResponse>("skills/list", { cwds: [cwd], forceReload, providerConfigId: providerId }),
    }, { memoryRootPath: path.join(codexRuntimeConfig.homePath(providerId), "memories"),
      allowedMcpServerNames: ["rcoding_schedule"] }),
  },
);
await sessionManager.restorePersistedSessions();
piAgentClient.onEvent((event) => {
  if (event.type !== "started") return;
  const session = sessionManager.getSessionById(event.sessionId);
  const provider = session?.providerConfigId
    ? unifiedProviderService.getStoredSnapshot(session.providerConfigId) : undefined;
  if (provider) void modelDiscovery.getModels(provider, true)
    .catch(() => console.warn("[model-discovery] PI 模型能力刷新失败"));
});
const extensionCenterService = new ExtensionCenterService(
  unifiedProviderService,
  sessionManager,
  codexExtensionService,
  {
    codexCatalogForProvider: (id) => codexProviderServices.get(id).extensions,
    claudeCodeCatalog: new ClaudeCodeExtensionCatalog(claudeCodeClient),
    isPiAgentInstalled: () => piAgentSdkInstaller.isInstalled(),
    deepSeekHarnessCatalog: new DeepSeekHarnessExtensionCatalog(
      deepseekHarnessClient,
    ),
    piAgentCatalog: new PiAgentExtensionCatalog(piAgentSdkInstaller),
  },
);
const sessionImportJobService = new SessionImportJobService((input) =>
  sessionManager.importSession({
    threadId: input.threadId,
    title: input.title,
    provider: input.provider,
    onProgress: input.onProgress,
  }),
);
const scheduleDraftService = new ScheduleDraftService(scheduleStore, {
  secret: config.authToken,
  onEvent: (event) => sessionManager.publishSessionEvent(event),
});
const scheduleConfiguration = new ScheduleConfigurationService({
  // 配置选择与启动复验只读已有目录，避免每轮调度探测上游模型。
  catalog: async () => buildRuntimeModelCatalogFromProviders(unifiedProviderService.getAllProviders(), config,
    { providerModelOptions: modelDiscovery.cachedModelOptions() }),
  channels: () => scheduleStore.listChannels(),
  session: (id) => sessionManager.getSessionById(id),
});
const scheduleExecutor = new ScheduleExecutor(scheduleStore, sessionManager, {
  saveRunOutput: (id, content) => { scheduleRunOutputStore.save(id, content); },
  tokenUsage: sessionTokenUsageStore,
  prepareExecution: async (schedule) => ({ ...schedule, ...await scheduleConfiguration.prepare(
    schedule.executionMode === "heartbeat" ? { ...schedule, providerConfigId: undefined, model: undefined } : schedule,
    { strict: true, execution: true },
  ) }),
});
const scheduleEngine = new ScheduleEngine(scheduleStore, scheduleExecutor);
const ilinkClient = new IlinkClient();
const channelPluginsRoot = path.join(
  path.dirname(dataDirectoryPath),
  "plugins",
);
let handleFeishuPluginEvent = (
  _event: import("./channel-plugin-ipc.js").PluginToGatewayEventMessage,
): void => undefined;
const channelPluginInstaller = new ChannelPluginInstaller({
  pluginsRoot: channelPluginsRoot,
  probe: async (installed) => {
    const worker = new ChannelPluginWorker({
      entryPath: installed.manifest.entryPath,
    });
    await worker.start();
    await worker.stop();
  },
});
const channelPluginManager = new ChannelPluginManager({
  installer: channelPluginInstaller,
  initialStates: persistence.loadChannelPluginStates(),
  saveStates: (states) => persistence.saveChannelPluginStates(states),
  inspectInstalled: (pluginId, version) => inspectInstalledChannelPlugin({
    pluginsRoot: channelPluginsRoot,
    pluginId,
    version,
  }),
  createWorker: (entryPath, onEvent) => new ChannelPluginWorker({
    entryPath,
    onEvent,
  }),
  listChannels: () => scheduleStore.listChannels(),
  getChannel: (channelId) => scheduleStore.getChannel(channelId),
  saveChannel: (channel) => scheduleStore.saveChannel(channel),
  onEvent: (event) => handleFeishuPluginEvent(event),
});
const notificationChannelRegistry = new NotificationChannelRegistry([
  new IlinkNotificationChannelAdapter(ilinkClient, scheduleStore),
  new FeishuNotificationChannelAdapter({
    isInstalled: () => channelPluginManager.isInstalled("feishu"),
    sendNotification: async (channelId, chatId, title, summary) => {
      const response = await channelPluginManager.sendNotification(
        channelId,
        chatId,
        title,
        summary,
      );
      return {
        success: response.success,
        messageId: response.messageId,
        errorCode: response.errorCode,
        retryable: response.retryable,
      };
    },
    sendMessage: async (channelId, chatId, text) => {
      const response = await channelPluginManager.sendMessage(
        channelId,
        chatId,
        text,
      );
      return {
        success: response.success,
        messageId: response.messageId,
        errorCode: response.errorCode,
        retryable: response.retryable,
      };
    },
  }),
]);
const notificationOutboxWorker = new NotificationOutboxWorker(
  scheduleStore,
  notificationChannelRegistry,
);
const ilinkManagedWorker = new IlinkManagedWorker(scheduleStore, ilinkClient);
const feishuConversationStore = new FeishuConversationStore(
  persistence.loadFeishuConversationMappings(),
  {
    canEvict: (mapping) => {
      const session = sessionManager.getSessionById(mapping.sessionId);
      return Boolean(
        !session
        || (
          session.status !== "starting"
          && session.status !== "running"
          && session.status !== "waiting-approval"
          && !approvalStore.getPendingApprovalBySession(mapping.sessionId)
        ),
      );
    },
    onChange: (mappings) =>
      persistence.saveFeishuConversationMappings(mappings),
  },
);
const feishuInbox = new FeishuInbox(
  persistence.loadFeishuInbox(),
  { onChange: (snapshot) => persistence.saveFeishuInbox(snapshot) },
);
const feishuConversationService = new FeishuConversationService({
  sessions: sessionManager,
  inbox: feishuInbox,
  conversations: feishuConversationStore,
  getChannel: (channelId) => scheduleStore.getChannel(channelId),
  sender: {
    sendProcessing: async (channelId, chatId) => {
      const response = await channelPluginManager.sendMessage(
        channelId,
        chatId,
        "正在处理…",
      );
      if (!response.success) {
        throw new Error(response.errorCode ?? "feishu_send_failed");
      }
    },
    sendMessage: async (channelId, chatId, text) => {
      const response = await channelPluginManager.sendMessage(
        channelId,
        chatId,
        text,
      );
      if (!response.success) {
        throw new Error(response.errorCode ?? "feishu_send_failed");
      }
    },
  },
});
const feishuApprovalService = new FeishuApprovalService({
  conversations: feishuConversationStore,
  tokenService: new LazyFeishuApprovalTokenService(
    () => persistence.loadOrCreateFeishuApprovalSecret(),
  ),
  shortCodes: new FeishuApprovalShortCodeStore(),
  getChannel: (channelId) => scheduleStore.getChannel(channelId),
  getSession: (sessionId) => sessionManager.getSessionById(sessionId),
  getApproval: (approvalId) => approvalStore.getApprovalById(approvalId),
  resolveApproval: (sessionId, approvalId, decision, note) =>
    sessionManager.resolveApproval(sessionId, approvalId, decision, note),
  sender: {
    sendApprovalCard: (payload) =>
      channelPluginManager.sendApprovalCard(payload),
    updateApprovalCard: (payload) =>
      channelPluginManager.updateApprovalCard(payload),
  },
  sessionUrl: (sessionId) => `/console?session=${encodeURIComponent(sessionId)}`,
});
const feishuBindingStore = new FeishuBindingStore();
const channelPluginRouteService = new ChannelPluginRouteService({
  manager: channelPluginManager,
  store: scheduleStore,
  bindingStore: feishuBindingStore,
});
handleFeishuPluginEvent = (event) => {
  if (event.type === "card-action") {
    void feishuApprovalService.handleCardAction(event);
    return;
  }
  if (event.type !== "inbound-message") {
    return;
  }
  void (async () => {
    if (await channelPluginRouteService.tryBindAdministrator(event)) {
      return;
    }
    if (/^(允许|拒绝)\s+/u.test(event.text.trim())) {
      const result = await feishuApprovalService.handleTextCommand(event);
      if (result.status !== "invalid") {
        const text = result.status === "approved"
          ? "已允许本次操作。"
          : result.status === "rejected"
          ? "已拒绝本次操作。"
          : "该授权请求已处理或已失效。";
        await channelPluginManager.sendMessage(
          event.channelId,
          event.chatId,
          text,
        ).catch(() => undefined);
        return;
      }
    }
    feishuConversationService.accept(event);
  })();
};
sessionManager.onSessionEvent((event) => {
  gatewayMemory.projectCapture?.observe(event);
  if (event.type === "approval-requested") {
    void feishuApprovalService.notifyApproval(event.payload.approval);
  }
});
const scheduleRouteService = new ScheduleRouteService({
  store: scheduleStore,
  drafts: scheduleDraftService,
  tokenRegistry: scheduleToolTokenRegistry,
  engine: scheduleEngine,
  notificationRegistry: notificationChannelRegistry,
  getSession: (sessionId) => sessionManager.getSessionById(sessionId),
  listTimeline: (id, limit, before) => sessionManager.listAgentTimelineItems(id, limit, before),
  readRunOutput: (run) => scheduleRunOutputStore.resolve(run, (id, limit, before) => before
    ? sessionManager.listRecentSessionEventsBefore(id, limit, before)
    : sessionManager.listRecentSessionEvents(id, limit)),
  getScheduleOptions: () => scheduleConfiguration.options(),
  prepareScheduleInput: (input, context) => scheduleConfiguration.prepare(input, context),
  validateScheduleInput: async (input) => {
    await scheduleConfiguration.validate(input);
    if (input.executionMode === "development") {
      const workspacePath = input.workspacePath ?? "";
      const resolvedWorkspacePath = await fs.realpath(workspacePath).catch(
        () => "",
      );
      if (
        !resolvedWorkspacePath
        || !isPathWithinAllowedRoots(
          resolvedWorkspacePath,
          allowedFilesystemRoots,
        )
        || !(await fs.stat(resolvedWorkspacePath)).isDirectory()
      ) {
        throw new Error("schedule_workspace_not_allowed");
      }
      if (input.skillName) {
        await codexExtensionService.resolveEnabledSkill(
          resolvedWorkspacePath,
          input.skillName,
        );
      }
    }
    if (input.executionMode === "heartbeat") {
      const target = input.targetSessionId
        ? sessionManager.getSessionById(input.targetSessionId)
        : undefined;
      if (!target || target.canResume === false) {
        throw new Error("schedule_target_session_not_resumable");
      }
    }
    for (const channelId of input.notificationChannelIds) {
      if (!scheduleStore.getChannel(channelId)) {
        throw new Error("notification_channel_not_found");
      }
    }
  },
  ilinkClient,
  ilinkWorker: ilinkManagedWorker,
  isFeishuPluginInstalled: () =>
    channelPluginManager.isInstalled("feishu"),
  feishuWorker: {
    refresh: (channelId) => {
      void channelPluginManager.refreshChannel(channelId);
    },
    remove: (channelId) => {
      void channelPluginManager.removeChannel(channelId);
    },
  },
});
const consoleServerHealthCache = new ConsoleTtlCache<ServerHealthSnapshot>(
  5_000,
);
const consoleServerSlowHealthCache = new ConsoleTtlCache<ServerSlowHealthSnapshot>(
  30_000,
);
const consoleCpuUsageSampler = new SystemCpuUsageSampler();
const consoleOverviewCache = new ConsoleTtlCache<ConsoleOverview>(5_000);
const consoleUsageCaches = new Map<
  string,
  ConsoleTtlCache<ConsoleUsageView>
>();
const appUsageCaches = new Map<AppUsagePeriod, ConsoleTtlCache<AppUsageSummary>>();
const consoleQualityCache = new ConsoleTtlCache<ConsoleQualityAnalytics>(
  15_000,
);
type ConsoleSessionSummaries = Record<
  string,
  ReturnType<typeof buildSessionSummary>
>;
type ConsoleActivityEvents = Record<
  string,
  SessionTimelineEntry[] | undefined
>;
const consoleSessionSummariesCache =
  new ConsoleTtlCache<ConsoleSessionSummaries>(5_000);
const consoleActivityEventsCache =
  new ConsoleTtlCache<ConsoleActivityEvents>(1_000);
invalidateConsoleDerivedCaches = () => {
  consoleOverviewCache.clear();
  consoleQualityCache.clear();
  consoleSessionSummariesCache.clear();
  consoleActivityEventsCache.clear();
};
const PROTECTED_PREFIXES = [
  "/sessions",
  "/memory",
  "/filesystem",
  "/approval-rules",
  "/claude-code",
  "/codex",
  "/extensions",
  "/provider",
  "/diagnostics",
  "/models",
  "/model-reasoning-policy",
  "/model-capabilities",
  "/widget",
  "/console-api",
  "/boards",
  "/importable-threads",
  "/documents",
  "/api",
  "/schedules",
  // 选项目录包含已配置的 Provider 与通知渠道，必须与任务接口共用用户认证。
  "/schedule-options",
  "/schedule-runs",
  "/schedule-drafts",
  "/notification-channels",
  "/channel-plugins",
];
const DEFAULT_SESSION_EVENT_LIMIT = 1200;
const MAX_SESSION_EVENT_LIMIT = 3000;
const DEFAULT_SUBAGENT_EVENT_LIMIT = 120;
const MAX_SUBAGENT_EVENT_LIMIT = 300;
const CONSOLE_WORKBENCH_RAW_EVENT_LIMIT = 2000;
const MAX_ASSISTANT_CLEANUPS = 2;
const pendingAssistantCleanups: string[] = [];
let activeAssistantCleanups = 0;

function scheduleAssistantWorkspaceCleanup(sessionId: string): void {
  pendingAssistantCleanups.push(sessionId);
  drainAssistantWorkspaceCleanups();
}

function drainAssistantWorkspaceCleanups(): void {
  while (
    activeAssistantCleanups < MAX_ASSISTANT_CLEANUPS
    && pendingAssistantCleanups.length > 0
  ) {
    const sessionId = pendingAssistantCleanups.shift();
    if (!sessionId) {
      return;
    }
    activeAssistantCleanups += 1;
    void assistantSessionRuntime.removeWorkspace(sessionId)
      .catch((error: unknown) => {
        console.warn(
          `[gateway] 日常助手目录清理失败: sessionId=${sessionId} error=${error instanceof Error ? error.message : String(error)}`,
        );
      })
      .finally(() => {
        activeAssistantCleanups -= 1;
        drainAssistantWorkspaceCleanups();
      });
  }
}

function parseSessionEventLimit(value: string | null): number {
  if (!value) {
    return DEFAULT_SESSION_EVENT_LIMIT;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SESSION_EVENT_LIMIT;
  }
  return Math.min(parsed, MAX_SESSION_EVENT_LIMIT);
}

function parseSubagentEventLimit(value: string | null): number {
  if (!value) {
    return DEFAULT_SUBAGENT_EVENT_LIMIT;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SUBAGENT_EVENT_LIMIT;
  }
  return Math.min(parsed, MAX_SUBAGENT_EVENT_LIMIT);
}

function writeCodexExtensionError(
  res: http.ServerResponse,
  error: unknown,
): void {
  if (error instanceof CodexExtensionValidationError) {
    writeJson(res, 400, { error: "invalid_extension_request", message: error.message });
    return;
  }
  if (error instanceof CodexExtensionBusyError) {
    writeJson(res, 409, { error: "extension_operation_busy", message: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : "Codex 扩展请求失败";
  const unsupported =
    (error instanceof CodexAppServerRequestError && error.code === -32601) ||
    /method not found|unknown method|not supported/i.test(message);
  writeJson(res, unsupported ? 501 : 502, {
    error: unsupported ? "codex_extension_unsupported" : "codex_extension_failed",
    message: unsupported ? "当前 Codex 版本不支持这项扩展能力" : message,
  });
}

function parseConsoleUsagePeriod(value: string | null): ConsoleUsagePeriod {
  if (
    value === "today" ||
    value === "7d" ||
    value === "14d" ||
    value === "30d" ||
    value === "all"
  ) {
    return value;
  }
  return "7d";
}

function consoleUsageCacheFor(
  period: ConsoleUsagePeriod,
  compact: boolean,
): ConsoleTtlCache<ConsoleUsageView> {
  const key = `${period}:${compact ? "console" : "full"}`;
  const existing = consoleUsageCaches.get(key);
  if (existing) {
    return existing;
  }
  const cache = new ConsoleTtlCache<ConsoleUsageView>(15_000);
  consoleUsageCaches.set(key, cache);
  return cache;
}

function appUsageCacheFor(period: AppUsagePeriod): ConsoleTtlCache<AppUsageSummary> {
  const existing = appUsageCaches.get(period);
  if (existing) {
    return existing;
  }
  const cache = new ConsoleTtlCache<AppUsageSummary>(15_000);
  appUsageCaches.set(period, cache);
  return cache;
}

function parseConsoleActivityLimit(value: string | null): number {
  if (!value) {
    return 50;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 50;
  }
  return Math.min(parsed, 100);
}

function latestSessionActivityAt(session: RemoteSession): string {
  return (
    session.lastTurnFinishedAt ||
    session.lastTurnStartedAt ||
    session.finishedAt ||
    session.startedAt ||
    session.lastUpdatedAt ||
    session.createdAt
  );
}

function buildConsoleSessionSummaries(sessions: RemoteSession[]) {
  return Object.fromEntries(
    sessions.map((session) => [
      session.id,
      buildSessionSummary({
        session,
        approvals: sessionManager.listApprovals(session.id),
        inputRequests: sessionManager.listInputRequests(session.id),
        events: sessionManager.listRecentSessionEvents(session.id, 80),
      }),
    ]),
  );
}

function getConsoleSessionSummaries(
  sessions: RemoteSession[],
  now: Date,
): Promise<ConsoleSessionSummaries> {
  return consoleSessionSummariesCache.get(now, async () =>
    buildConsoleSessionSummaries(sessions),
  );
}

function getConsoleActivityEvents(
  sessions: RemoteSession[],
  now: Date,
): Promise<ConsoleActivityEvents> {
  return consoleActivityEventsCache.get(now, async () =>
    Object.fromEntries(
      sessions.map((session) => [
        session.id,
        sessionManager.listRecentSessionEvents(session.id, 10),
      ]),
    ),
  );
}

function buildConsoleTokenTotals(
  sessions: RemoteSession[],
): Record<string, number> {
  const snapshot = usageLedgerStore.toSnapshot();
  return Object.fromEntries(
    sessions.map((session) => [
      session.id,
      Math.max(
        0,
        Math.trunc(
          snapshot.sessions?.[session.id]?.rawTotalTokens ||
            snapshot.sessions?.[session.id]?.totalTokens ||
            0,
        ),
      ),
    ]),
  );
}

async function getConsoleServerHealth(
  now: Date,
): Promise<ServerHealthSnapshot> {
  return consoleServerHealthCache.get(now, async () => {
    const healthInput = {
      gateway: {
        host: config.host,
        port: config.port,
        dataDir: dataDirectoryPath,
        appReleaseDirectory: appReleaseDirectoryPath,
        allowedFilesystemRoots,
      },
      diskPaths: [
        dataDirectoryPath,
        appReleaseDirectoryPath,
        ...allowedFilesystemRoots,
      ],
    };
    const slowHealth = await consoleServerSlowHealthCache.get(
      now,
      () => buildServerSlowHealthSnapshot(healthInput),
    );
    return buildServerHealthSnapshot({
      ...healthInput,
      cpuUsageSampler: consoleCpuUsageSampler,
      slowHealth,
    });
  });
}

async function getConsoleSummary(origin: string, sessions: RemoteSession[], compact: boolean) {
  const updateSnapshot = await updateManifestService.getSnapshot();
  const runtimeModelOptions = await loadRuntimeModelOptions();
  const claudeRuntimeConfig = claudeCodeUnifiedConfig.getRuntimeConfig();
  const claudeCode = await claudeCodeClient.checkAvailability();
  const updateSourceUrl =
    updateSnapshot.updateSourceUrl ||
    `${origin}/rcoding/version.json`;
  return buildConsoleSummary({
      config,
      sessions,
      listApprovals: (sessionId) => sessionManager.listApprovals(sessionId),
      listInputRequests: (sessionId) =>
        sessionManager.listInputRequests(sessionId),
      get approvalRules() { return sessionManager.listApprovalRules(); },
      get usageLedgerSummary() { return usageLedgerStore.summarize(); },
      usageLedgerSnapshot: usageLedgerStore.toSnapshot(compact),
      modelCatalog: buildRuntimeModelCatalogFromProviders(
        unifiedProviderService.getAllProviders(),
        config,
        runtimeModelOptions,
      ),
      providerDiagnostics: {
        codex: {
          enabled: true,
          command: config.codexCommandDisplay,
          appServerPort: config.codexAppServerPort,
        },
        claudeCode: {
          enabled: claudeCode.enabled,
          command: claudeCode.command,
          available: claudeCode.available,
          version: claudeCode.version,
          homePath: claudeRuntimeConfig.homePath,
          permissionMode: claudeRuntimeConfig.permissionMode,
          autoApprove: claudeRuntimeConfig.autoApprove,
          error: claudeCode.error,
        },
      },
      updateSourceUrl,
      gatewayUpdate: updateSnapshot.gatewayUpdate,
      appCompatibility: updateSnapshot.appCompatibility,
      includeSessionRows: false,
    }, compact);
}

async function buildConsoleDashboardSnapshot(
  origin: string,
  request: { includeSessions: boolean; compact?: boolean },
) {
  const now = new Date();
  const sessions = sessionManager.listSessions();
  return {
    generatedAt: now.toISOString(),
    summary: await getConsoleSummary(origin, sessions, request.compact === true),
    serverHealth: await getConsoleServerHealth(now),
    clients: getWebSocketClientSnapshot(now),
    ...(request.includeSessions ? { sessions } : {}),
  };
}

// 响应体里带访问令牌时使用，禁止浏览器、代理等任何中间层缓存。
const NO_STORE_HEADERS: http.OutgoingHttpHeaders = { "Cache-Control": "no-store" };

function writeJson(
  res: http.ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders: http.OutgoingHttpHeaders = {},
): void {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function writeSessionActionUnavailable(
  res: http.ServerResponse,
  error: SessionActionUnavailableError,
): void {
  writeJson(res, 409, {
    error: error.code,
    message: error.message,
    sessionId: error.sessionId,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hasString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isApprovalDecision(value: unknown): value is "approved" | "rejected" {
  return value === "approved" || value === "rejected";
}

function isApprovalResolveMode(
  value: unknown,
): value is "approved" | "rejected" | "always" {
  return value === "approved" || value === "rejected" || value === "always";
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function parseRuntimeConfig(body: Record<string, unknown>) {
  return {
    model: hasString(body.model) ? body.model.trim() : undefined,
    reasoningEffort: body.reasoningEffort === null || body.reasoningEffort === ""
      ? null : parseSessionReasoningEffort(body.reasoningEffort),
    serviceTier:
      body.serviceTier === null
        ? null
        : parseSessionServiceTier(body.serviceTier),
    permissionMode: parseSessionPermissionMode(body.permissionMode),
  };
}

async function loadCodexRuntimeModelOptions() {
  const providerModelOptions = await modelDiscovery.modelOptions();
  return {
    providerModelOptions,
    codexConfiguredModelOptions: providerModelOptions.get(officialCodexProvider.id) ?? [],
    codexDiscoveredModels: [],
  };
}

async function loadRuntimeModelOptions() {
  const runtimeOptions = await loadCodexRuntimeModelOptions();
  const providerModelOptions = new Map(runtimeOptions.providerModelOptions);
  const enabledAntigravityProviders = unifiedProviderService.getAllProviders()
    .filter((provider) => provider.type === "antigravity" && provider.enabled);
  if (enabledAntigravityProviders.length > 0) {
    const models = await antigravityClient.modelOptions();
    if (models.length > 0) {
      const options = models.map((model) => ({
        id: model.id,
        label: model.label,
        source: "config" as const,
        supportedReasoningEfforts: model.supportedReasoningEfforts ?? [],
        supportedServiceTiers: [],
        reasoning: model.reasoning,
      }));
      for (const provider of enabledAntigravityProviders) providerModelOptions.set(provider.id, options);
    }
  }
  const enabledDevecoCodeProviders = unifiedProviderService.getAllProviders()
    .filter((provider) => provider.type === "deveco-code" && provider.enabled);
  if (enabledDevecoCodeProviders.length > 0) {
    const models = await devecoCodeClient.modelOptions();
    if (models.length > 0) {
      const options = models.map((model) => ({
        id: model.id,
        label: model.label,
        source: "config" as const,
        supportedReasoningEfforts: model.supportedReasoningEfforts ?? [],
        supportedServiceTiers: [],
        reasoning: model.reasoning,
      }));
      for (const provider of enabledDevecoCodeProviders) providerModelOptions.set(provider.id, options);
    }
  }
  return {
    ...runtimeOptions,
    providerModelOptions,
    claudeConfiguredModels: claudeCodeUnifiedConfig.getConfiguredModels(),
    claudeEnabled: claudeCodeUnifiedConfig.getRuntimeConfig().enabled,
  };
}

function parseSessionProvider(
  value: unknown,
): "codex" | "claude-code" | "pi-agent" | "deepseek-harness" | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  if (
    value === "codex" ||
    value === "claude-code" ||
    value === "pi-agent" ||
    value === "deepseek-harness"
  ) {
    return value;
  }

  throw new Error("unsupported_provider");
}

function matchApprovalResolveRoute(
  url: string,
): { sessionId: string; approvalId: string } | undefined {
  const matched = url.match(
    /^\/sessions\/([^/]+)\/approvals\/([^/]+)\/resolve$/,
  );
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
    approvalId: decodeURIComponent(matched[2]),
  };
}

function matchApprovalListRoute(
  url: string,
): { sessionId: string } | undefined {
  return matchSessionChildRoute(url, "/approvals");
}

function matchSessionEventsRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url.split("?")[0].match(/^\/sessions\/([^/]+)\/events$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionTimelineRoute(
  url: string,
): { sessionId: string } | undefined {
  return matchSessionChildRoute(url, "/timeline");
}

function matchSessionContentRoute(
  url: string,
): { sessionId: string; contentRef: string; download: boolean } | undefined {
  const matched = url
    .split("?")[0]
    .match(/^\/sessions\/([^/]+)\/content\/([^/]+)(\/download)?$/);
  if (!matched) {
    return undefined;
  }
  return {
    sessionId: decodeURIComponent(matched[1]),
    contentRef: decodeURIComponent(matched[2]),
    download: matched[3] === "/download",
  };
}

function legacyCodexSummary() {
  const provider = unifiedProviderService.findFirstByType("openai-compatible");
  return provider ? buildCodexProviderConfigSummary(provider) : null;
}

class ProviderRuntimeConfigApplyError extends Error {
  constructor(readonly savedConfig: unknown) { super("Provider 已保存，但独立运行配置应用失败。"); }
}

function writeProviderRuntimeStateFailure(res: http.ServerResponse, error: unknown): boolean {
  const failure = providerRuntimeStateFailure(error);
  if (!failure) return false;
  writeJson(res, failure.statusCode, failure.body);
  return true;
}

async function saveGatewayProvider(providerId: string, input: Record<string, unknown>) {
  const previous = unifiedProviderService.getStoredSnapshot(providerId);
  if (previous?.type !== "codex" && previous?.type !== "openai-compatible") return unifiedProviderService.save(providerId, input);
  return appServerClient.withProviderMutation(providerId, async () => {
    const summary = unifiedProviderService.save(providerId, input);
    const saved = unifiedProviderService.getStoredSnapshot(providerId);
    if (saved?.type === "codex" || saved?.type === "openai-compatible") {
      const applied = await applySavedProviderRuntimeConfig(() => codexRuntimeConfig.prepare(saved));
      if (!applied.applied) throw new ProviderRuntimeConfigApplyError(summary);
    }
    return summary;
  });
}

function matchSessionSubagentEventsRoute(
  url: string,
): { sessionId: string; threadId: string } | undefined {
  const matched = url
    .split("?")[0]
    .match(/^\/sessions\/([^/]+)\/subagents\/([^/]+)\/events$/);
  if (!matched) {
    return undefined;
  }
  return {
    sessionId: decodeURIComponent(matched[1]),
    threadId: decodeURIComponent(matched[2]),
  };
}

function matchSessionSummaryRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url.split("?")[0].match(/^\/sessions\/([^/]+)\/summary$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionChangesRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url.split("?")[0].match(/^\/sessions\/([^/]+)\/changes$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionFileDiffRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url
    .split("?")[0]
    .match(/^\/sessions\/([^/]+)\/changes\/diff$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchInputRequestListRoute(
  url: string,
): { sessionId: string } | undefined {
  return matchSessionChildRoute(url, "/input-requests");
}

function matchInputRequestResolveRoute(
  url: string,
): { sessionId: string; requestId: string } | undefined {
  const matched = url.match(
    /^\/sessions\/([^/]+)\/input-requests\/([^/]+)\/resolve$/,
  );
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
    requestId: decodeURIComponent(matched[2]),
  };
}

function matchSessionImageRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/images$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionTurnCreateRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/turns$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionAttachmentCreateRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/attachments$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionInterruptRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/interrupt$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionSteerRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/steer$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionForkRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/fork$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionRuntimeConfigRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/runtime-config$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionMemoryModeRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/memory-mode$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionHideRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/hide$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionUnhideRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/unhide$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionPinRoute(url: string): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/pin$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionUnpinRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/unpin$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchSessionDisplayNameRoute(
  url: string,
): { sessionId: string } | undefined {
  const matched = url.match(/^\/sessions\/([^/]+)\/display-name$/);
  if (!matched) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(matched[1]),
  };
}

function matchDocumentRenderRoute(url: string): boolean {
  return url === "/documents/render";
}

function matchDirectoryListRoute(url: string): { path: string } | undefined {
  const matched = url.match(/^\/filesystem\/list$/);
  if (!matched) {
    return undefined;
  }

  return {
    path: "",
  };
}

function matchApprovalRuleDeleteRoute(
  url: string,
): { ruleId: string } | undefined {
  const matched = url.match(/^\/approval-rules\/([^/]+)$/);
  if (!matched) {
    return undefined;
  }

  return {
    ruleId: decodeURIComponent(matched[1]),
  };
}

function matchSessionImportRoute(url: string): boolean {
  return url === "/sessions/import";
}

function matchSessionImportJobRoute(
  url: string,
): { jobId: string } | undefined {
  const matched = /^\/sessions\/import\/jobs\/([^/?]+)$/.exec(url);
  if (!matched) {
    return undefined;
  }
  return { jobId: decodeURIComponent(matched[1]) };
}

function buildRequestOrigin(req: http.IncomingMessage): string {
  const forwardedProto = req.headers["x-forwarded-proto"];
  const forwardedHost = req.headers["x-forwarded-host"];
  const hostHeader =
    forwardedHost ?? req.headers.host ?? `127.0.0.1:${config.port}`;
  const protocol =
    typeof forwardedProto === "string" && forwardedProto.trim().length > 0
      ? forwardedProto.split(",")[0].trim()
      : "http";
  return `${protocol}://${hostHeader}${trustedRelayPrefix(req)}`;
}

/** 经 Relay 转发的请求带 /gw-xxx 前缀；只信任本机回环上由 Relay 客户端转来的请求。 */
function trustedRelayPrefix(req: http.IncomingMessage): string {
  const remote = req.socket.remoteAddress ?? "";
  const fromLoopback = remote === "::1" || remote.startsWith("127.") || remote.startsWith("::ffff:127.");
  const prefix = req.headers["x-forwarded-prefix"];
  if (!fromLoopback || req.headers["x-rcodex-relay"] !== "1" || typeof prefix !== "string") {
    return "";
  }
  return /^\/gw-[a-f0-9]{16}$/.test(prefix) ? prefix : "";
}

function matchReleaseNotesRoute(url: string): { version: string } | undefined {
  const matched = url.match(/^\/(?:rcoding|rcodex)\/releases\/([A-Za-z0-9._-]+)\.html$/);
  if (!matched) {
    return undefined;
  }

  return {
    version: matched[1],
  };
}

function matchGatewayUpgradeDocRoute(url: string): boolean {
  return url === "/rcoding/deploy.html" || url === "/rcodex/deploy.html";
}

function getSessionAttachmentDirectory(session: RemoteSession): string {
  if (sessionTypeOf(session) === "assistant") {
    return assistantSessionRuntime.attachmentDirectory(session.id);
  }
  return path.resolve(
    session.workspacePath,
    ".rcoding",
    "attachments",
    session.id,
  );
}

function getSessionExecutionWorkspace(session: RemoteSession): string {
  return sessionTypeOf(session) === "assistant"
    ? assistantSessionRuntime.workspacePath(session.id)
    : normalizeWorkspacePath(session.workspacePath);
}

function validateAttachmentsForSession(
  session: RemoteSession,
  value: unknown,
): SessionAttachment[] {
  const attachments = parseAttachmentMetadataList(value);
  const executionWorkspace = getSessionExecutionWorkspace(session);

  for (const attachment of attachments) {
    assertSessionAttachmentKindAllowed(
      sessionTypeOf(session),
      attachment.kind,
    );
    const expectedAbsolutePath = path.resolve(
      executionWorkspace,
      attachment.relativePath,
    );
    if (!attachmentPathsEqual(expectedAbsolutePath, attachment.absolutePath)) {
      throw new Error("invalid_attachment_path");
    }

    const attachmentRoot = [".rcoding", ".rcodex"].find((directory) =>
      attachment.relativePath.startsWith(`${directory}/attachments/${session.id}/`));
    if (!attachmentRoot) {
      throw new Error("invalid_attachment_path");
    }
    const attachmentDirectory = path.resolve(executionWorkspace, attachmentRoot, "attachments", session.id);
    ensurePathInside(attachmentDirectory, expectedAbsolutePath);

    if (
      attachment.extractedTextRelativePath ||
      attachment.extractedTextAbsolutePath
    ) {
      if (
        !attachment.extractedTextRelativePath ||
        !attachment.extractedTextAbsolutePath
      ) {
        throw new Error("invalid_attachment_path");
      }

      const expectedExtractedPath = path.resolve(
        executionWorkspace,
        attachment.extractedTextRelativePath,
      );
      if (
        !attachmentPathsEqual(expectedExtractedPath, attachment.extractedTextAbsolutePath)
      ) {
        throw new Error("invalid_attachment_path");
      }
      ensurePathInside(attachmentDirectory, expectedExtractedPath);
    }
  }

  return attachments;
}

async function validateWorkspaceFileReferencesForSession(
  session: RemoteSession,
  references: unknown,
) {
  if (sessionTypeOf(session) === "assistant") {
    if (
      references !== undefined
      && (!Array.isArray(references) || references.length > 0)
    ) {
      throw new Error("assistant_workspace_reference_unsupported");
    }
    return [];
  }
  return await validateWorkspaceFileReferences({
    workspacePath: session.workspacePath,
    references,
    allowedFilesystemRoots,
  });
}

async function readSessionAttachments(
  req: http.IncomingMessage,
  session: RemoteSession,
): Promise<SessionAttachment[]> {
  const attachmentDirectory = getSessionAttachmentDirectory(session);
  if (sessionTypeOf(session) === "assistant") {
    await assistantSessionRuntime.ensureAttachmentDirectory(session.id);
  } else {
    await fs.mkdir(attachmentDirectory, { recursive: true });
  }

  return readAttachmentMultipart(req, session, attachmentDirectory);
}

async function sendMarkdownDocument(
  res: http.ServerResponse,
  filePath: string,
  method: string,
): Promise<void> {
  const stats = await fs.stat(filePath).catch(() => undefined);
  if (!stats?.isFile()) {
    writeJson(res, 404, {
      error: "file_not_found",
      message: "当前找不到对应的版本文档，请先补齐发布说明文件。",
      // 只返回文件名，不暴露服务器绝对路径。
      fileName: path.basename(filePath),
    });
    return;
  }

  const rawContent = await fs.readFile(filePath, "utf-8");
  res.writeHead(200, {
    "Content-Type": "text/markdown; charset=utf-8",
    "Content-Length": Buffer.byteLength(rawContent, "utf-8"),
    "Cache-Control": "public, max-age=300",
  });

  if (method === "HEAD") {
    res.end();
    return;
  }

  res.end(rawContent);
}

async function resolveLatestReleaseNotesPath(): Promise<string | undefined> {
  const manifest = await updateManifestService.readLocalManifest();
  const latestVersion = manifest?.app?.latestVersion;
  if (!latestVersion) {
    return undefined;
  }

  return path.resolve(versionDirectoryPath, "releases", `${latestVersion}.md`);
}

async function sendPublishedAppFile(
  res: http.ServerResponse,
  route: PublishedAppFileRoute,
  method: string,
): Promise<void> {
  const { fileName, extension } = route;
  const appFilePath = path.resolve(appReleaseDirectoryPath, fileName);
  const stats = await fs.stat(appFilePath).catch(() => undefined);
  if (!stats?.isFile()) {
    writeJson(res, 404, {
      error: "file_not_found",
      message: getPublishedAppFileNotFoundMessage(extension),
      fileName,
    });
    return;
  }

  res.writeHead(200, {
    "Content-Type": getPublishedAppFileContentType(extension),
    "Content-Length": stats.size,
    "Content-Disposition": `attachment; filename="${fileName}"`,
    "Cache-Control": getPublishedAppFileCacheControl(fileName),
  });

  if (method === "HEAD") {
    res.end();
    return;
  }

  await pipeFileToResponse(appFilePath, res);
}

const timelineReadBudget = new HttpReadBudget(4);
const eventHistoryReadBudget = new HttpReadBudget(4);
const sessionTokenUsageRecovery = new SessionTokenUsageRecovery({
  store: sessionTokenUsageStore,
  load: (sessionId) => sessionManager.listSessionEventsAsync(sessionId, 2),
  isSessionPresent: (sessionId) => sessionManager.getSessionById(sessionId) !== undefined,
  onRecovered: () => persistence.scheduleSessionTokenUsageSave(() => sessionTokenUsageStore.toSnapshot()),
});
const reasoningPolicyReadBudget = new HttpReadBudget(4);
const appUsageRegistry = new AppUsageRegistry(
  path.join(dataDirectoryPath, "usage-report-apps.json"),
);
const usageReportScheduler = new UsageReportScheduler({
  disabledByEnv: config.usageReportDisabled === true,
  reportUrl: config.relayServiceUrl ? deriveUsageReportUrl(config.relayServiceUrl) : undefined,
  gatewayVersion: config.gatewayVersion,
  preferenceFilePath: path.join(dataDirectoryPath, "usage-report.json"),
  loadIdentity: () => relayIdentityStore.loadOrCreate(config.relay),
  describeDevice: () => describeGatewayDevice(),
  listApps: () => appUsageRegistry.list(),
  isRelayEnabled: () => relayController.getStatus().enabled,
  // 只看会话最近更新时间，会话数量有限，每天一次的 O(n) 扫描可忽略。
  wasUsedRecently: () => {
    const since = Date.now() - 24 * 60 * 60 * 1_000;
    return sessionManager.listSessions().some((session) =>
      Date.parse(session.lastUpdatedAt) >= since);
  },
  send: postUsageReport,
  log: (message) => console.warn(message),
});
await usageReportScheduler.loadPreference();
// 大文件流式上传不按总传输时长截断；请求头仍受独立超时约束。
const server = http.createServer({ requestTimeout: 0, headersTimeout: 60_000 }, isolateHttpRequest(async (req, res) => {
  const url = req.url ?? "/";
  const requestUrl = new URL(
    url,
    `http://${req.headers.host ?? "127.0.0.1"}`,
  );
  const pathname = requestUrl.pathname;
  const method = req.method ?? "GET";
  const isProtectedRequest = PROTECTED_PREFIXES.some((prefix) =>
    pathname.startsWith(prefix),
  );
  const isWidgetRequest = pathname.startsWith("/widget");
  const authorizedAsUser = isAuthorizedRequest(req, config);
  const authorizedAsBoard = isWidgetRequest
    ? boardDeviceStore.validateWidgetToken(extractTokenFromRequest(req))
    : false;

  if (method === "GET" && pathname === "/healthz") {
    writeJson(res, 200, buildGatewayHealthResponse({
      gatewayName: config.gatewayName,
      gatewayVersion: config.gatewayVersion,
      relayE2ee: relayController.getE2eePublicInfo(),
    }));
    return;
  }

  if (method === "GET" || method === "HEAD") {
    if (await serveConsoleAsset(req, res, pathname)) {
      return;
    }
  }

  if (
    method === "GET" &&
    (pathname === "/version-manifest" || pathname === "/rcoding/version.json" || pathname === "/rcodex/version.json")
  ) {
    const localManifest = await updateManifestService.readLocalManifest();
    if (!localManifest) {
      writeJson(res, 404, {
        error: "manifest_not_found",
        message: "当前网关没有可用的本地版本清单。",
      });
      return;
    }

    writeJson(res, 200, localManifest);
    return;
  }

  if (method === "GET" || method === "HEAD") {
    const appFileRoute = matchPublishedAppFileRoute(pathname);
    if (appFileRoute) {
      await sendPublishedAppFile(res, appFileRoute, method);
      return;
    }

    const releaseNotesRoute = matchReleaseNotesRoute(pathname);
    if (releaseNotesRoute) {
      const documentPath =
        releaseNotesRoute.version === "latest"
          ? await resolveLatestReleaseNotesPath()
          : path.resolve(
              versionDirectoryPath,
              "releases",
              `${releaseNotesRoute.version}.md`,
            );
      if (!documentPath) {
        writeJson(res, 404, {
          error: "release_notes_not_found",
          message:
            "当前版本清单没有可用的 App 最新版本。请先补齐 version.json。",
        });
        return;
      }
      await sendMarkdownDocument(res, documentPath, method);
      return;
    }

    if (matchGatewayUpgradeDocRoute(pathname)) {
      const documentPath = path.resolve(
        versionDirectoryPath,
        "gateway-upgrade.md",
      );
      await sendMarkdownDocument(res, documentPath, method);
      return;
    }
  }

  if (method === "POST" && pathname === "/auth/login") {
    try {
      const body = await readJsonBody(req);

      if (
        !isRecord(body) ||
        !hasString(body.username) ||
        !hasString(body.password)
      ) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供 username、password、captchaId 和 captchaAnswer",
        });
        return;
      }

      if (!hasString(body.captchaId) || !hasString(body.captchaAnswer)) {
        writeJson(res, 400, {
          error: "captcha_required",
          message: "请先输入验证码后再登录",
        });
        return;
      }

      // 公网入口先消耗一次性验证码，再校验账号密码，降低自动化撞库请求的命中效率。
      if (!validateCaptchaAnswer(body.captchaId, body.captchaAnswer)) {
        writeJson(res, 401, {
          error: "captcha_invalid",
          message: "验证码错误或已过期，请重新刷新验证码",
        });
        return;
      }

      if (!validateLoginCredentials(config, body.username, body.password)) {
        writeJson(res, 401, {
          error: "unauthorized",
          message: "账号或密码错误",
        });
        return;
      }

      writeJson(res, 200, {
        token: config.authToken,
        username: config.authUsername,
        gatewayName: config.gatewayName,
      }, NO_STORE_HEADERS);
    } catch {
      writeJson(res, 400, {
        error: "invalid_request",
        message: "请求体不是合法 JSON",
      });
    }
    return;
  }

  if (method === "POST" && pathname === "/auth/qr-login") {
    try {
      const body = await readJsonBody(req);

      if (!isRecord(body) || !hasString(body.pairingToken) || !hasString(body.baseUrl)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供 pairingToken 和 baseUrl",
        });
        return;
      }

      const baseUrl = normalizeClientBaseUrl(body.baseUrl);
      const lanBaseUrl = hasString(body.lanBaseUrl)
        ? normalizeClientBaseUrl(body.lanBaseUrl)
        : undefined;
      if (!baseUrl || (hasString(body.lanBaseUrl) && !lanBaseUrl)) {
        writeJson(res, 400, {
          error: "invalid_base_url",
          message: "Gateway 地址格式不正确",
        });
        return;
      }

      const ticketConnection = consumeQrLoginTicket(body.pairingToken);
      if (!ticketConnection) {
        writeJson(res, 401, {
          error: "qr_login_ticket_invalid",
          message: "二维码已失效，请在 Console 重新打开连接二维码后再扫。",
        });
        return;
      }
      const ticketLanBaseUrl = hasString(ticketConnection.lanBaseUrl)
        ? normalizeClientBaseUrl(ticketConnection.lanBaseUrl)
        : undefined;

      writeJson(res, 200, {
        token: config.authToken,
        username: config.authUsername,
        gatewayName: config.gatewayName,
        baseUrl,
        lanBaseUrl: ticketLanBaseUrl ?? lanBaseUrl,
      }, NO_STORE_HEADERS);
    } catch {
      writeJson(res, 400, {
        error: "invalid_request",
        message: "请求体不是合法 JSON",
      });
    }
    return;
  }

  if (method === "GET" && pathname === "/auth/captcha") {
    writeJson(res, 200, createCaptchaChallenge());
    return;
  }

  if (isInternalScheduleRoute(pathname)) {
    if (method !== "POST") {
      writeJson(res, 405, { ok: false, error: "method_not_allowed" });
      return;
    }
    try {
      const result = await scheduleRouteService.handleInternal({
        remoteAddress: req.socket.remoteAddress,
        authorization: req.headers.authorization,
        body: await readJsonBody(req),
      });
      writeJson(res, result.statusCode, result.body);
    } catch {
      writeJson(res, 400, { ok: false, error: "invalid_request" });
    }
    return;
  }

  if (isProtectedRequest && !authorizedAsUser && !authorizedAsBoard) {
    writeJson(res, 401, {
      error: "unauthorized",
      message: "缺少有效认证信息",
    });
    return;
  }

  const memoryRoute = await handleGatewayMemoryRoute({ method, pathname, searchParams: requestUrl.searchParams,
    authorized: authorizedAsUser, readBody: () => readJsonBody(req, 64 * 1024) }, gatewayMemory, {
    sessionExists: id => Boolean(sessionManager.getSessionById(id)),
    workspaceAllowed: value => isPathWithinAllowedRoots(value, allowedFilesystemRoots),
  });
  if (memoryRoute) {
    res.setHeader("Cache-Control", "no-store");
    writeJson(res, memoryRoute.status, memoryRoute.body);
    return;
  }

  const subagentStopRoute = await handleSessionSubagentStopRoute({ method, pathname, authorized: authorizedAsUser,
    readBody: () => readJsonBody(req, 48 * 1024) }, sessionManager);
  if (pathname === "/app/usage-report" || pathname === "/console-api/usage-report") {
    if (!authorizedAsUser) {
      writeJson(res, 401, { error: "unauthorized", message: "缺少有效认证信息" });
      return;
    }
    try {
      const result = await handleUsageReportRoute({
        method,
        pathname,
        readBody: () => readJsonBody(req, 8 * 1024),
        deps: {
          recordApp: (value) => appUsageRegistry.record(value),
          isEnabled: () => usageReportScheduler.getStatus().enabled,
          getStatus: () => usageReportScheduler.getStatus(),
          setEnabled: (enabled) => usageReportScheduler.setEnabled(enabled),
        },
      });
      if (result) {
        res.setHeader("Cache-Control", "no-store");
        writeJson(res, result.statusCode, result.body);
        return;
      }
    } catch {
      writeJson(res, 400, { error: "invalid_request" });
      return;
    }
  }
  if (subagentStopRoute) {
    res.setHeader("Cache-Control", "no-store");
    writeJson(res, subagentStopRoute.statusCode, subagentStopRoute.body);
    return;
  }

  const undoRoute = await handleTurnFileUndoRoute({ method, pathname, authorized: authorizedAsUser,
    readBody: () => readJsonBody(req, 4096) }, turnFileUndo);
  if (undoRoute) {
    res.setHeader("Cache-Control", "no-store");
    writeJson(res, undoRoute.statusCode, undoRoute.body);
    return;
  }

  if (pathname === "/model-reasoning-policy") {
    if (!reasoningPolicyReadBudget.acquire(res)) {
      writeJson(res, 429, { error: "model_reasoning_policy_overloaded", message: "请求过于频繁，请稍后重试。" });
      return;
    }
    const result = await handleModelReasoningPolicyRoute({ method, pathname, authorized: authorizedAsUser,
      readBody: () => readJsonBody(req, 1024 * 1024 + 1024) }, modelReasoningPolicyStore);
    writeJson(res, result!.statusCode, result!.body);
    if (method === "PUT" && result!.statusCode === 200) {
      console.info("[model-reasoning-policy]", JSON.stringify({ revision: modelReasoningPolicyStore.revision(),
        modelCount: modelReasoningPolicyStore.document().models.length }));
    }
    return;
  }

  if (pathname === "/model-capabilities/models-dev" || pathname === "/model-capabilities/models-dev/match") {
    if (!reasoningPolicyReadBudget.acquire(res)) {
      writeJson(res, 429, { error: "model_capabilities_overloaded", message: "请求过于频繁，请稍后重试。" });
      return;
    }
    const result = await handleModelCapabilitiesModelsDevRoute({
      method,
      pathname,
      searchParams: requestUrl.searchParams,
      authorized: authorizedAsUser,
      readBody: () => readJsonBody(req, 64 * 1024),
    }, piModelCatalogService, modelReasoningPolicyStore);
    if (result) {
      res.setHeader("Cache-Control", "no-store");
      writeJson(res, result.statusCode, result.body);
      return;
    }
  }

  if (pathname === "/console-api/relay") {
    try {
      const result = await handleGatewayRelayConsoleRoute({
        method,
        pathname,
        body: method === "POST" ? await readJsonBody(req) : undefined,
        controller: relayController,
      });
      if (result) {
        writeJson(res, result.statusCode, result.body);
        return;
      }
    } catch {
      writeJson(res, 500, {
        error: "gateway_relay_update_failed",
        message: "远程访问设置保存失败，请稍后重试。",
      });
      return;
    }
  }

  if (isAuthenticatedChannelPluginRoute(pathname)) {
    try {
      const result = await channelPluginRouteService.handle({
        method,
        pathname,
        body: method === "POST" || method === "PUT"
          ? await readJsonBody(req)
          : undefined,
      });
      if (result) {
        writeJson(res, result.statusCode, result.body);
        return;
      }
    } catch {
      writeJson(res, 400, { ok: false, error: "invalid_request" });
      return;
    }
  }

  if (isAuthenticatedScheduleRoute(pathname)) {
    if (method === "GET" && /^\/schedule-runs\/[^/]+\/details$/.test(pathname)) {
      // 执行详情与会话时间线共用读取并发预算，避免多个详情窗口同时压满磁盘。
      if (!timelineReadBudget.acquire(res)) {
        res.setHeader("Retry-After", "1");
        writeJson(res, 429, { error: "timeline_read_busy" });
        return;
      }
      res.setHeader("Cache-Control", "private, no-store");
    }
    try {
      const result = await scheduleRouteService.handleAuthenticated({
        method,
        pathname,
        searchParams: requestUrl.searchParams,
        body: method === "GET" ? undefined : await readJsonBody(req),
      });
      if (result) {
        writeJson(res, result.statusCode, result.body);
        return;
      }
    } catch {
      writeJson(res, 400, { ok: false, error: "invalid_request" });
      return;
    }
  }

  const gatewayUpdateRoute = await handleConsoleGatewayUpdateRoute({
    method,
    pathname,
    coordinator: gatewayUpdateCoordinator,
  });
  if (gatewayUpdateRoute) {
    writeJson(res, gatewayUpdateRoute.statusCode, gatewayUpdateRoute.body, NO_STORE_HEADERS);
    return;
  }

  const extensionCenterRoute = await handleExtensionCenterRoute({
    method,
    pathname,
    searchParams: requestUrl.searchParams,
    service: extensionCenterService,
    isWorkspaceAllowed: (cwd) =>
      isPathWithinAllowedRoots(cwd, allowedFilesystemRoots),
    log: (entry) => {
      console.info(
        `[gateway] extension-center source=${entry.sourceId} category=${entry.category} durationMs=${entry.durationMs} itemCount=${entry.itemCount} truncated=${String(entry.truncated)} mode=${entry.mode}`,
      );
    },
  });
  if (extensionCenterRoute) {
    writeJson(
      res,
      extensionCenterRoute.statusCode,
      extensionCenterRoute.body,
    );
    return;
  }

  const selectedCodexProviderId = requestUrl.searchParams.get("providerId")?.trim()
    || (typeof req.headers["x-rcodex-provider-id"] === "string" ? req.headers["x-rcodex-provider-id"].trim() : undefined);
  const codexExtensionRoute = matchCodexExtensionRoute(method, pathname);
  if (codexExtensionRoute) {
    try {
      const codexExtensionService = selectedCodexProviderId
        ? codexProviderServices.get(selectedCodexProviderId).extensions : legacyCodexExtensionService;
      if (codexExtensionRoute.kind === "skills-list") {
        const cwd = new URL(
          url,
          `http://${req.headers.host ?? "127.0.0.1"}`,
        ).searchParams.get("cwd");
        if (!cwd || !isPathWithinAllowedRoots(cwd, allowedFilesystemRoots)) {
          writeJson(res, 400, {
            error: "invalid_workspace_path",
            message: "需要提供允许访问的工作目录",
          });
          return;
        }
        const forceReload = new URL(
          url,
          `http://${req.headers.host ?? "127.0.0.1"}`,
        ).searchParams.get("refresh") === "true";
        writeJson(
          res,
          200,
          await codexExtensionService.listSkills(cwd, forceReload),
        );
        return;
      }
      if (codexExtensionRoute.kind === "skill-update") {
        const body = await readJsonBody(req);
        if (
          !isRecord(body) ||
          !hasString(body.cwd) ||
          typeof body.enabled !== "boolean" ||
          !isPathWithinAllowedRoots(body.cwd, allowedFilesystemRoots)
        ) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "需要提供允许访问的 cwd 和 enabled",
          });
          return;
        }
        const skill = await codexExtensionService.setSkillEnabled(
          codexExtensionRoute.id,
          body.cwd,
          body.enabled,
        );
        writeJson(res, 200, { skill });
        return;
      }
      if (codexExtensionRoute.kind === "plugins-list") {
        const requestUrl = new URL(
          url,
          `http://${req.headers.host ?? "127.0.0.1"}`,
        );
        const cwd = requestUrl.searchParams.get("cwd")?.trim() || undefined;
        if (cwd && !isPathWithinAllowedRoots(cwd, allowedFilesystemRoots)) {
          writeJson(res, 400, {
            error: "invalid_workspace_path",
            message: "工作目录不在允许访问范围内",
          });
          return;
        }
        writeJson(
          res,
          200,
          await codexExtensionService.listPlugins(
            cwd ? [cwd] : undefined,
            requestUrl.searchParams.get("refresh") === "true",
          ),
        );
        return;
      }
      if (codexExtensionRoute.kind === "plugin-detail") {
        writeJson(res, 200, {
          plugin: await codexExtensionService.readPlugin(codexExtensionRoute.id),
        });
        return;
      }
      if (codexExtensionRoute.kind === "plugin-install") {
        const body = await readJsonBody(req);
        if (!isRecord(body) || !hasString(body.pluginId)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "需要提供 pluginId",
          });
          return;
        }
        const installResult = await codexExtensionService.installPlugin(
          body.pluginId,
        );
        writeJson(res, 200, { ok: true, ...installResult });
        return;
      }
      if (codexExtensionRoute.kind === "plugin-uninstall") {
        const body = await readJsonBody(req);
        if (!isRecord(body) || !hasString(body.confirmation)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "需要提供插件名称确认值",
          });
          return;
        }
        await codexExtensionService.uninstallPlugin(
          codexExtensionRoute.id,
          body.confirmation,
        );
        writeJson(res, 200, { ok: true });
        return;
      }
      if (codexExtensionRoute.kind === "mcp-list") {
        writeJson(res, 200, await codexExtensionService.listMcpServers());
        return;
      }
      if (codexExtensionRoute.kind === "mcp-refresh") {
        writeJson(res, 200, await codexExtensionService.refreshMcpServers());
        return;
      }
      if (codexExtensionRoute.kind === "apps-list") {
        const forceRefetch = new URL(
          url,
          `http://${req.headers.host ?? "127.0.0.1"}`,
        ).searchParams.get("refresh") === "true";
        writeJson(res, 200, await codexExtensionService.listApps(forceRefetch));
        return;
      }
      if (codexExtensionRoute.kind === "hooks-list") {
        const requestUrl = new URL(
          url,
          `http://${req.headers.host ?? "127.0.0.1"}`,
        );
        const cwd = requestUrl.searchParams.get("cwd");
        if (!cwd || !isPathWithinAllowedRoots(cwd, allowedFilesystemRoots)) {
          writeJson(res, 400, {
            error: "invalid_workspace_path",
            message: "需要提供允许访问的工作目录",
          });
          return;
        }
        writeJson(
          res,
          200,
          await codexExtensionService.listHooks(
            cwd,
            requestUrl.searchParams.get("refresh") === "true",
          ),
        );
        return;
      }
      if (codexExtensionRoute.kind === "mcp-oauth-callback-submit") {
        const body = await readJsonBody(req);
        if (
          !isRecord(body)
          || !hasString(body.callbackSessionId)
          || !hasString(body.callbackUrl)
        ) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "需要提供 callbackSessionId 和 callbackUrl",
          });
          return;
        }
        try {
          await mcpOauthCallbackProxy.submitCallback(
            body.callbackSessionId,
            body.callbackUrl,
            {
              scope: selectedCodexProviderId ?? "",
              complete: (name, forward) => codexExtensionService.completeMcpOauthCallback(name, forward),
            },
          );
          codexExtensionService.invalidateMcpServerCache();
        } catch (error) {
          throw new CodexExtensionValidationError(
            error instanceof Error ? error.message : "MCP OAuth 回调提交失败",
          );
        }
        writeJson(res, 200, { ok: true });
        return;
      }
      const authorizationUrl = await codexExtensionService.startMcpOauth(
        codexExtensionRoute.id,
      );
      const callbackRegistration = mcpOauthCallbackProxy.registerAuthorizationUrl(
        codexExtensionRoute.id,
        authorizationUrl,
        selectedCodexProviderId ?? "",
      );
      writeJson(res, 200, {
        authorizationUrl,
        ...callbackRegistration,
      });
    } catch (error) {
      writeCodexExtensionError(res, error);
    }
    return;
  }

  if (method === "GET" && pathname === "/boards") {
    writeJson(res, 200, {
      devices: boardDeviceStore.listDevices(),
    });
    return;
  }

  // -- Unified Provider CRUD ------------------------------------------------

  const piModelMetadataRoute = await handlePiModelCatalogRoute({ method, pathname,
    authorized: authorizedAsUser, readBody: () => readJsonBody(req, 4096) }, piModelCatalogService);
  if (piModelMetadataRoute) {
    writeJson(res, piModelMetadataRoute.status, piModelMetadataRoute.body);
    return;
  }

  if (method === "GET" && pathname === "/providers") {
    writeJson(res, 200, {
      providers: unifiedProviderService.list(),
    });
    return;
  }

  const providerUsageRoute = await resolveProviderUsageRequest({
    method,
    pathname,
    searchParams: requestUrl.searchParams,
    service: providerUsageService,
  });
  if (providerUsageRoute) {
    writeJson(res, providerUsageRoute.status, providerUsageRoute.body);
    return;
  }

  const providerAgentPresetsMatch = pathname.match(
    /^\/providers\/([^/]+)\/agent-presets$/,
  );
  if (method === "GET" && providerAgentPresetsMatch) {
    const providerId = decodeURIComponent(providerAgentPresetsMatch[1]!);
    const provider = unifiedProviderService.getStored(providerId);
    if (!provider) {
      writeJson(res, 404, { error: "provider_not_found" });
      return;
    }
    if (provider.type !== "deepseek-harness") {
      writeJson(res, 400, { error: "agent_presets_provider_unsupported" });
      return;
    }
    if (!provider.enabled) {
      writeJson(res, 409, { error: "deepseek_harness_disabled" });
      return;
    }
    try {
      writeJson(res, 200, await deepseekHarnessClient.listAgentPresets(provider));
    } catch (error) {
      writeJson(res, 502, {
        error: "agent_presets_unavailable",
        message: error instanceof Error ? error.message : "Agent 模式暂不可用",
      });
    }
    return;
  }

  const providerActionMatch = pathname.match(
    /^\/providers\/([^/]+)\/(test|refresh-models)$/,
  );
  if (method === "POST" && providerActionMatch) {
    const providerId = providerActionMatch[1]!;
    const action = providerActionMatch[2]!;

    if (action === "test") {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "请求体不是合法配置。",
          });
          return;
        }
        writeJson(res, 200, await unifiedProviderService.test(providerId, body));
      } catch (error) {
        writeJson(res, 400, {
          error: "invalid_provider_config",
          message:
            error instanceof Error ? error.message : "Provider 配置无效",
        });
      }
      return;
    }

    if (action === "refresh-models") {
      try {
        const current = unifiedProviderService.getStoredSnapshot(providerId);
        const summary = current?.type === "openai-compatible"
          ? await appServerClient.withProviderMutation(providerId, () => unifiedProviderService.refreshModels(providerId))
          : await unifiedProviderService.refreshModels(providerId);
        const provider = unifiedProviderService.getStoredSnapshot(providerId);
        if (provider) await modelDiscovery.getModels(provider, true);
        writeJson(res, 200, { config: summary ?? null });
      } catch (error) {
        if (!writeProviderRuntimeStateFailure(res, error)) writeJson(res, 502,
          { error: "provider_models_unavailable", message: "模型列表暂不可用，请稍后重试。" });
      }
      return;
    }
  }

  const officialAccountResult = await handleOfficialCodexAccountRoute({ method, pathname, readBody: () => readJsonBody(req) }, {
    getProvider: (id) => unifiedProviderService.getStoredSnapshot(id), runtime: appServerClient,
  });
  if (officialAccountResult) { writeJson(res, officialAccountResult.statusCode, officialAccountResult.body); return; }

  const antigravityAccountResult = await handleAntigravityAccountRoute(
    { method, pathname, searchParams: requestUrl.searchParams, readBody: () => readJsonBody(req) },
    {
      getProvider: (id) => unifiedProviderService.getStoredSnapshot(id),
      accountService: antigravityAccountService,
    },
  );
  if (antigravityAccountResult) { writeJson(res, antigravityAccountResult.statusCode, antigravityAccountResult.body); return; }


  if (await handleProviderQuotaSummaryRoute(res, method, pathname, requestUrl.searchParams, {
    getProviders: () => unifiedProviderService.getAllProviders(),
    usageService: providerUsageService,
    antigravityInstaller: antigravityRuntimeInstaller,
    getAntigravityAccountInfo: () => antigravityAccountService.getCachedAccountInfo(),

    writeJson,
  })) {
    return;
  }

  const providerIdMatch = pathname.match(/^\/providers\/([^/]+)$/);
  if (providerIdMatch) {
    const providerId = providerIdMatch[1]!;

    if (method === "GET") {
      const summary = unifiedProviderService.get(providerId);
      if (!summary) {
        writeJson(res, 404, { error: "provider_not_found" });
        return;
      }
      writeJson(res, 200, { config: summary });
      return;
    }

    if (method === "PUT") {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "请求体不是合法配置。",
          });
          return;
        }
        const summary = await saveGatewayProvider(providerId, body);
        const savedProvider = unifiedProviderService.getStoredSnapshot(providerId);
        if (savedProvider) void modelDiscovery.getModels(savedProvider, true)
          .catch(() => console.warn("[model-discovery] Provider 模型能力刷新失败"));

        // 运行配置只更新目标实例，不写全局 TOML/auth，也不打断其他 Provider。
        const stored = unifiedProviderService.getStored(providerId);
        if (stored?.type === "claude-code") {
          await claudeCodeUnifiedConfig.syncLegacyMirror();
        }

        writeJson(res, 200, {
          config: unifiedProviderService.get(providerId) ?? summary,
        });
      } catch (error) {
        if (error instanceof ProviderRuntimeConfigApplyError) {
          writeJson(res, 503, { error: "provider_runtime_apply_failed", saved: true,
            runtimeApplied: false, config: error.savedConfig, message: error.message });
          return;
        }
        if (writeProviderRuntimeStateFailure(res, error)) return;
        writeJson(res, 400, {
          error: "invalid_provider_config",
          message:
            error instanceof Error ? error.message : "保存 Provider 配置失败",
        });
      }
      return;
    }

    if (method === "DELETE") {
      try {
        const deleted = unifiedProviderService.getStored(providerId);
        if (!deleted) {
          throw new Error(`Provider 不存在: ${providerId}`);
        }
        const references = collectProviderSessionReferences(
          sessionManager.listSessions(),
          providerId,
        );
        // 默认先拦截被可继续会话引用的 Provider，由前端弹出二次确认后携带 force=1 执行删除。
        const forceDelete = requestUrl.searchParams.get("force") === "1"
          || requestUrl.searchParams.get("force") === "true";
        if (!forceDelete && references.count > 0) {
          writeJson(res, 409, {
            error: "provider_in_use",
            message: "Provider 仍被可继续会话使用，暂时不能删除。",
            referenceCount: references.count,
            sessionIds: references.sessionIds,
          });
          return;
        }
        if (deleted.type === "codex" || deleted.type === "openai-compatible") {
          await appServerClient.withProviderMutation(providerId, () => unifiedProviderService.delete(providerId));
          codexRuntimeConfig.forget(providerId);
        } else {
          unifiedProviderService.delete(providerId);
        }
        if (deleted.type === "claude-code") {
          await claudeCodeUnifiedConfig.syncLegacyMirror();
        }
        writeJson(res, 200, {
          ok: true,
          ...(forceDelete && references.count > 0 ? { forced: true, referenceCount: references.count } : {}),
        });
      } catch (error) {
        if (writeProviderRuntimeStateFailure(res, error)) return;
        writeJson(res, 404, {
          error: "provider_not_found",
          message:
            error instanceof Error ? error.message : "Provider 不存在",
        });
      }
      return;
    }
  }

  if (await handleRuntimeManagerRoute(req, res, method, pathname, requestUrl.searchParams, {
    codexInstaller: codexRuntimeInstaller,
    claudeInstaller: claudeRuntimeInstaller,
    piInstaller: piAgentSdkInstaller,
    piRuntimeDir: config.piAgentRuntimeDir,
    antigravityInstaller: antigravityRuntimeInstaller,
    devecoCodeInstaller: devecoCodeRuntimeInstaller,
    resolveCodexCommand: () => resolveCurrentCodexRuntime(codexRuntimeInstaller.runtimeDir),
    refreshCodexConfig: refreshCodexRuntimeConfig,
    stopCodexRuntimes: () => appServerClient.stop(),
    readJsonBody,
    writeJson,
  })) {
    return;
  }

  const importPreview = pathname === "/providers/codex-import/preview";
  const importConfirm = pathname === "/providers/codex-import/confirm";
  if (method === "POST" && (pathname === "/providers" || importPreview || importConfirm)) {
    try {
      if ((importPreview || importConfirm) && !authorizedAsUser) { writeJson(res, 401, { error: "unauthorized" }); return; }
      let archiveName: string | undefined;
      let body = await readJsonBody(req, importPreview || importConfirm ? IMPORT_BYTES * 2 : undefined);
      if (importPreview || importConfirm) {
        const source = await readCodexImport(body, { configPath: config.codexConfigPath,
          existing: () => unifiedProviderService.list().filter(p => p.type === "openai-compatible") });
        if (importPreview) { writeJson(res, 200, { candidates: source.candidates }); return; }
        archiveName = isRecord(body) && typeof body.key === "string" ? body.key : undefined;
        body = source.selected();
      }
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法配置。",
        });
        return;
      }
      const summary = unifiedProviderService.create(body, archiveName ? { archiveName } : undefined);
      const createdProvider = unifiedProviderService.getStoredSnapshot(summary.id);
      if (createdProvider) void modelDiscovery.getModels(createdProvider, true)
        .catch(() => console.warn("[model-discovery] Provider 模型能力刷新失败"));
      if (summary.type === "codex" || summary.type === "openai-compatible") {
        try {
          if (createdProvider?.type === "codex" || createdProvider?.type === "openai-compatible") await codexRuntimeConfig.prepare(createdProvider);
        } catch {
          writeJson(res, 503, {
            error: "provider_runtime_apply_failed",
            saved: true,
            runtimeApplied: false,
            message: "Provider 已保存，但独立运行配置应用失败。",
            config: summary,
          });
          return;
        }
      }
      if (summary.type === "claude-code") {
        await claudeCodeUnifiedConfig.syncLegacyMirror();
      }
      writeJson(res, 201, { config: summary });
    } catch (error) {
      writeJson(res, 400, {
        error: "invalid_provider_config",
        message:
          error instanceof Error ? error.message : "创建 Provider 失败",
      });
    }
    return;
  }

  // -- Legacy Provider Endpoints (backward compatibility) -------------------

  if (method === "GET" && pathname === "/codex/provider-config") {
    writeJson(res, 200, {
      config: legacyCodexSummary(),
    });
    return;
  }

  if (method === "GET" && pathname === "/codex/account-usage") {
    try {
      const forceRefresh = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      ).searchParams.get("refresh") === "true";
      writeJson(res, 200, await codexAccountService.getSnapshot(forceRefresh));
    } catch (error) {
      writeJson(res, 502, {
        error: "codex_account_usage_failed",
        message:
          error instanceof Error ? error.message : "读取 Codex 账号额度失败",
      });
    }
    return;
  }

  if (method === "GET" && pathname === "/provider/usage") {
    const forceRefresh = new URL(
      url,
      `http://${req.headers.host ?? "127.0.0.1"}`,
    ).searchParams.get("refresh") === "true";
    writeJson(
      res,
      200,
      await legacyProviderUsageService.getSnapshot(forceRefresh),
    );
    return;
  }

  if (method === "GET" && pathname === "/codex/memory") {
    await handleCodexMemoryRead(res, () => (selectedCodexProviderId ? codexProviderServices.get(selectedCodexProviderId).memory : codexMemoryService).getSettings());
    return;
  }

  if (method === "PUT" && pathname === "/codex/memory") {
    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法记忆配置。",
        });
        return;
      }
      writeJson(res, 200, {
        config: await (selectedCodexProviderId ? codexProviderServices.get(selectedCodexProviderId).memory : codexMemoryService).saveSettings(body),
      });
    } catch (error) {
      writeJson(
        res,
        error instanceof CodexMemoryUnsupportedError ? 501 : 400,
        {
          error: error instanceof CodexMemoryUnsupportedError
            ? "memory_unsupported"
            : "invalid_memory_config",
          message: error instanceof Error
            ? error.message
            : "保存记忆配置失败",
        },
      );
    }
    return;
  }

  if (method === "POST" && pathname === "/codex/memory/reset") {
    try {
      await (selectedCodexProviderId ? codexProviderServices.get(selectedCodexProviderId).memory : codexMemoryService).resetMemory();
      writeJson(res, 200, { ok: true });
    } catch (error) {
      writeJson(
        res,
        error instanceof CodexMemoryUnsupportedError ? 501 : 500,
        {
          error: error instanceof CodexMemoryUnsupportedError
            ? "memory_unsupported"
            : "memory_reset_failed",
          message: error instanceof Error ? error.message : "清空空间记忆失败",
        },
      );
    }
    return;
  }

  if (method === "GET" && pathname === "/claude-code/config") {
    writeJson(res, 200, {
      config: claudeCodeUnifiedConfig.getSummary() ?? null,
    });
    return;
  }

  if (method === "POST" && pathname === "/claude-code/config/test") {
    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法配置。",
        });
        return;
      }

      writeJson(res, 200, await claudeCodeUnifiedConfig.testDraft(body));
    } catch (error) {
      writeJson(res, 400, {
        error: "invalid_claude_code_config",
        message:
          error instanceof Error ? error.message : "Claude Code 配置无效",
      });
    }
    return;
  }

  if (method === "PUT" && pathname === "/claude-code/config") {
    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法配置。",
        });
        return;
      }

      writeJson(res, 200, { config: await claudeCodeUnifiedConfig.save(body) });
    } catch (error) {
      writeJson(res, 400, {
        error: "invalid_claude_code_config",
        message:
          error instanceof Error ? error.message : "保存 Claude Code 配置失败",
      });
    }
    return;
  }

  if (method === "POST" && pathname === "/codex/provider-config/test") {
    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法配置。",
        });
        return;
      }

      const provider = unifiedProviderService.findFirstByType("openai-compatible");
      writeJson(res, 200, provider ? await unifiedProviderService.test(provider.id, body)
        : await testCodexProviderConfig(body));
    } catch (error) {
      writeJson(res, 400, {
        error: "invalid_provider_config",
        message: error instanceof Error ? error.message : "Provider 配置无效",
      });
    }
    return;
  }

  if (method === "PUT" && pathname === "/codex/provider-config") {
    let summary;
    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法配置。",
        });
        return;
      }

      // 老客户端单 Provider 入口只映射兼容服务，不再能修改官方认证。
      const current = unifiedProviderService.findFirstByType("openai-compatible");
      const saved = current ? await saveGatewayProvider(current.id, body)
        : unifiedProviderService.create({ ...body, type: "openai-compatible" });
      const stored = unifiedProviderService.getStoredSnapshot(saved.id);
      if (stored?.type === "openai-compatible") {
        if (!current) {
          const applied = await applySavedProviderRuntimeConfig(() => codexRuntimeConfig.prepare(stored));
          if (!applied.applied) throw new ProviderRuntimeConfigApplyError(saved);
        }
        void modelDiscovery.getModels(stored, true).catch(() => undefined);
      }
      summary = legacyCodexSummary();
    } catch (error) {
      if (writeProviderRuntimeStateFailure(res, error)) return;
      if (error instanceof ProviderRuntimeConfigApplyError) {
        writeJson(res, 503, { error: "provider_runtime_apply_failed", saved: true,
          runtimeApplied: false, config: error.savedConfig, message: error.message });
        return;
      }
      writeJson(res, 400, {
        error: "invalid_provider_config",
        message:
          error instanceof Error ? error.message : "保存 Provider 配置失败",
      });
      return;
    }

    try {
      writeJson(res, 200, { config: summary });
    } catch (error) {
      writeJson(res, 500, {
        error: "app_server_restart_failed",
        message:
          error instanceof Error
            ? error.message
            : "Provider 配置已保存，但 Codex 服务刷新失败。",
        config: summary,
      });
    }
    return;
  }

  if (
    method === "POST" &&
    pathname === "/codex/provider-config/refresh-models"
  ) {
    const provider = unifiedProviderService.findFirstByType("openai-compatible");
    try {
      if (provider) await appServerClient.withProviderMutation(provider.id, async () => {
        await unifiedProviderService.refreshModels(provider.id);
        const refreshed = unifiedProviderService.getStoredSnapshot(provider.id);
        if (refreshed?.type === "openai-compatible") await codexRuntimeConfig.prepare(refreshed);
      });
      writeJson(res, 200, {
        config: legacyCodexSummary(),
      });
    } catch (error) {
      if (!writeProviderRuntimeStateFailure(res, error)) writeJson(res, 502,
        { error: "provider_models_unavailable", message: "模型列表暂不可用，请稍后重试。" });
    }
    return;
  }

  if (method === "GET" && pathname === "/boards/preferences") {
    writeJson(res, 200, boardPreferencesStore.getPreferences());
    return;
  }

  if (method === "PUT" && pathname === "/boards/preferences") {
    if (!authorizedAsUser) {
      writeJson(res, 403, {
        error: "forbidden",
        message: "只有 App 登录凭证可以修改桌面看板设置。",
      });
      return;
    }

    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法 JSON 对象",
        });
        return;
      }

      const weatherCity = normalizeWeatherCity(body.weatherCity);
      if (!weatherCity) {
        writeJson(res, 200, boardPreferencesStore.clearWeatherLocation());
        return;
      }

      const location = await weatherService.geocodeCity(weatherCity);
      writeJson(res, 200, boardPreferencesStore.setWeatherLocation(location));
    } catch (error) {
      if (error instanceof WeatherCityNotFoundError) {
        writeJson(res, 422, {
          error: "weather_city_not_found",
          message: error.message,
        });
        return;
      }
      writeJson(res, 400, {
        error: "invalid_request",
        message: error instanceof Error ? error.message : "请求体不是合法 JSON",
      });
    }
    return;
  }

  if (method === "POST" && pathname === "/boards/pairings") {
    if (!authorizedAsUser) {
      writeJson(res, 403, {
        error: "forbidden",
        message: "只有 App 登录凭证可以绑定新的桌面看板。",
      });
      return;
    }

    try {
      const body = await readJsonBody(req);
      if (!isRecord(body) || !hasString(body.boardId)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供 boardId",
        });
        return;
      }

      const pairing = boardDeviceStore.createPairing({
        boardId: body.boardId,
        name: hasString(body.name) ? body.name : undefined,
        boardUrl: hasString(body.boardUrl) ? body.boardUrl : undefined,
      });
      writeJson(res, 200, pairing);
    } catch (error) {
      writeJson(res, 400, {
        error: "invalid_request",
        message: error instanceof Error ? error.message : "请求体不是合法 JSON",
      });
    }
    return;
  }

  if (method === "DELETE") {
    const boardMatch = pathname.match(/^\/boards\/([^/]+)$/);
    if (boardMatch) {
      const boardId = normalizeBoardId(decodeURIComponent(boardMatch[1] ?? ""));
      if (!boardDeviceStore.revokeDevice(boardId)) {
        writeJson(res, 404, {
          error: "board_not_found",
          message: "看板不存在或已经撤销。",
          boardId,
        });
        return;
      }
      writeJson(res, 200, { ok: true, boardId });
      return;
    }
  }

  const sessionListRoute = handleSessionListRoute({
    method,
    pathname,
    searchParams: requestUrl.searchParams,
    listSessions: () => sessionManager.listSessions(),
  });
  if (sessionListRoute) {
    writeJson(res, sessionListRoute.statusCode, sessionListRoute.body);
    return;
  }

  if (method === "GET" && url === "/approval-rules") {
    writeJson(res, 200, {
      rules: sessionManager.listApprovalRules(),
    });
    return;
  }

  if (method === "GET" && url === "/importable-threads") {
    writeJson(
      res,
      200,
      await sessionManager.listImportableThreadGroups(
        unifiedProviderService.getAllProviders(),
        req.headers["x-rcodex-import-view"] === "groups",
      ),
      { Vary: "X-Rcodex-Import-View", "Cache-Control": "private, no-store" },
    );
    return;
  }

  if (method === "GET") {
    const importJobRoute = matchSessionImportJobRoute(url);
    if (importJobRoute) {
      const job = sessionImportJobService.get(importJobRoute.jobId);
      if (!job) {
        writeJson(res, 404, {
          error: "session_import_job_not_found",
          message: "导入任务不存在或已过期",
        });
        return;
      }
      res.setHeader("Cache-Control", "private, no-store");
      writeJson(res, 200, { job });
      return;
    }
  }

  if (method === "GET" && url === "/models") {
    writeJson(
      res,
      200,
      buildRuntimeModelCatalogFromProviders(
        unifiedProviderService.getAllProviders(),
        config,
        await loadRuntimeModelOptions(),
      ),
    );
    return;
  }

  const filesystemRootsRoute = await handleFilesystemRootsRoute({ method, pathname, authorized: authorizedAsUser,
    readBody: () => readJsonBody(req, FILESYSTEM_ROOT_LIMITS.bodyBytes) }, filesystemRootsStore, (canonicalRoot) => {
    workspaceGitStatusService.addAllowedFilesystemRoot(canonicalRoot);
    workspaceGitBrowserService.addAllowedFilesystemRoot(canonicalRoot);
    workspaceGitHistoryService.addAllowedFilesystemRoot(canonicalRoot);
  });
  if (filesystemRootsRoute) {
    writeJson(res, filesystemRootsRoute.statusCode, filesystemRootsRoute.body, NO_STORE_HEADERS);
    return;
  }

  if (method === "GET" && url === "/diagnostics") {
    const now = new Date();
    const insights = await buildDiagnosticsInsights({
      now, loadServerHealth: () => getConsoleServerHealth(now),
      getClients: getWebSocketClientSnapshot,
    });
    const sessions = sessionManager.listSessions();
    const updateSnapshot = await updateManifestService.getSnapshot();
    const diagnosticsUpdateSourceUrl =
      updateSnapshot.updateSourceUrl ||
      `${buildRequestOrigin(req)}/rcoding/version.json`;
    const runningCount = sessions.filter(
      (session) =>
        session.status === "running" || session.status === "starting",
    ).length;
    const pendingApprovalCount = sessions.filter(
      (session) => session.status === "waiting-approval",
    ).length;
    writeJson(res, 200, {
      gatewayName: config.gatewayName,
      gatewayVersion: config.gatewayVersion,
      timestamp: new Date().toISOString(),
      ...insights,
      updateSourceUrl: diagnosticsUpdateSourceUrl,
      gatewayUpdate: updateSnapshot.gatewayUpdate,
      appCompatibility: updateSnapshot.appCompatibility,
      allowedFilesystemRoots: config.allowedFilesystemRoots,
      sessionCount: sessions.length,
      runningCount,
      pendingApprovalCount,
      sessionRuntime: sessionManager.getSessionRuntimeDiagnostics(),
      schedules: {
        ...scheduleEngine.getDiagnostics(),
        active: scheduleStore.listSchedules({ status: "active" }).total,
        runs: scheduleStore.listRuns().total,
        pendingNotifications: scheduleStore.listOutbox({ status: "queued" }).total
          + scheduleStore.listOutbox({ status: "failed" }).total,
        channels: scheduleStore.listChannels().length,
      },
      agentProviders: {
        items: buildProviderRuntimeDiagnostics(
          unifiedProviderService.getAllProviders(),
        ),
      },
    });
    return;
  }

  if (method === "GET" && pathname === "/console-api/summary") {
    writeJson(res, 200, await getConsoleSummary(buildRequestOrigin(req), sessionManager.listSessions(),
      requestUrl.searchParams.get("view") === "console"));
    return;
  }

  if (method === "GET" && pathname === "/console-api/approvals") {
    const sessions = sessionManager.listSessions().filter((session) => !session.hiddenAt)
      .map((session) => ({ session, approvals: deduplicatePendingApprovalRequests(sessionManager.listApprovals(session.id)) }));
    writeJson(res, 200, buildConsoleApprovalDetails(sessions, sessionManager.listApprovalRules()), NO_STORE_HEADERS);
    return;
  }

  if (method === "GET" && pathname === "/console-api/overview") {
    const now = new Date();
    const overview = await consoleOverviewCache.get(now, async () => {
      const sessions = sessionManager.listSessions();
      const summaries = await getConsoleSessionSummaries(
        sessions.filter((session) => !session.hiddenAt),
        now,
      );
      return buildConsoleOverview({
        now,
        sessions,
        summaries,
        tokenTotals: buildConsoleTokenTotals(sessions),
        usageLedgerSummary: usageLedgerStore.summarize(now),
        serverHealth: await getConsoleServerHealth(now),
      });
    });
    writeJson(res, 200, overview);
    return;
  }

  if (method === "GET" && pathname === "/api/usage/summary") {
    const requestUrl = new URL(
      url,
      `http://${req.headers.host ?? "127.0.0.1"}`,
    );
    const period = parseAppUsagePeriod(requestUrl.searchParams.get("period"));
    if (!period) {
      writeJson(res, 400, {
        error: "invalid_usage_period",
        message: "period 仅支持 today、7d 或 all。",
      });
      return;
    }
    const now = new Date();
    const summary = await appUsageCacheFor(period).get(now, async () =>
      buildAppUsageSummary({
        now,
        period,
        snapshot: usageLedgerStore.toSnapshot(),
        sessions: sessionManager.listSessions(),
      }),
    );
    writeJson(res, 200, summary);
    return;
  }

  if (method === "GET" && pathname === "/console-api/usage-analytics") {
    const now = new Date();
    const requestUrl = new URL(
      url,
      `http://${req.headers.host ?? "127.0.0.1"}`,
    );
    const period = parseConsoleUsagePeriod(
      requestUrl.searchParams.get("period"),
    );
    const compact = requestUrl.searchParams.get("view") === "console";
    const analytics = await consoleUsageCacheFor(period, compact).get(now, async () =>
      buildConsoleUsageAnalytics({
        now,
        period,
        sessions: sessionManager.listSessions(),
        usageLedgerSnapshot: usageLedgerStore.toSnapshot(),
        tokenUsageSnapshot: sessionTokenUsageStore.toSnapshot(),
        usageHistorySupplement,
      }, compact),
    );
    writeJson(res, 200, analytics);
    return;
  }

  if (method === "GET" && pathname === "/console-api/quality-analytics") {
    const now = new Date();
    const analytics = await consoleQualityCache.get(now, async () => {
      const sessions = sessionManager.listSessions();
      return buildConsoleQualityAnalytics({
        now,
        sessions,
        summaries: await getConsoleSessionSummaries(
          sessions.filter((session) => !session.hiddenAt),
          now,
        ),
        tokenTotals: buildConsoleTokenTotals(sessions),
      });
    });
    writeJson(res, 200, analytics);
    return;
  }

  if (method === "GET" && pathname === "/console-api/activity-feed") {
    const requestUrl = new URL(
      url,
      `http://${req.headers.host ?? "127.0.0.1"}`,
    );
    const limit = parseConsoleActivityLimit(
      requestUrl.searchParams.get("limit"),
    );
    const sessions = sessionManager
      .listSessions()
      .filter((session) => !session.hiddenAt)
      .sort(
        (left, right) =>
          Date.parse(latestSessionActivityAt(right)) -
          Date.parse(latestSessionActivityAt(left)),
      )
      .slice(0, 80);
    const now = new Date();
    const eventsBySession = await getConsoleActivityEvents(sessions, now);
    writeJson(
      res,
      200,
      buildConsoleActivityFeed({
        now,
        sessions,
        eventsBySession,
        cursor: requestUrl.searchParams.get("cursor") ?? undefined,
        limit,
      }),
    );
    return;
  }

  if (method === "GET" && pathname === "/console-api/connection") {
    writeJson(
      res,
      200,
      await buildConsoleConnectionSnapshot({
        config,
        relayPublicBaseUrl: relayController.getPublicBaseUrlForConnection(),
        relayE2ee: relayController.getE2eePublicInfo(),
        currentOrigin: buildRequestOrigin(req),
        appReleaseDirectoryPath,
        versionDirectoryPath,
        updateManifestService,
      }),
    );
    return;
  }

  if (method === "GET" && pathname === "/console-api/server-health") {
    writeJson(res, 200, await getConsoleServerHealth(new Date()));
    return;
  }

  if (method === "GET" && pathname === "/widget/summary") {
    const weatherLocation = boardPreferencesStore.getWeatherLocation();
    const weather = await weatherService.getWeather(weatherLocation);
    const summary = buildWidgetSummary({
      gatewayName: config.gatewayName,
      gatewayVersion: config.gatewayVersion,
      sessions: sessionManager.listSessions(),
      listApprovals: (sessionId) => sessionManager.listApprovals(sessionId),
      listInputRequests: (sessionId) =>
        sessionManager.listInputRequests(sessionId),
      listEvents: (sessionId) =>
        sessionManager.listRecentSessionEvents(sessionId, 30),
      usageLedger: usageLedgerStore.summarize(),
      clockTimezone: weatherLocation?.timezone,
      weather,
    });
    writeJson(res, 200, summary);
    return;
  }

  if (method === "GET" && url.startsWith("/sessions/")) {
    const sessionTimelineRoute = matchSessionTimelineRoute(url);
    if (sessionTimelineRoute) {
      if (!timelineReadBudget.acquire(res)) {
        res.setHeader("Retry-After", "1");
        writeJson(res, 429, { error: "timeline_read_busy", message: "会话读取繁忙，请稍后重试。" });
        return;
      }
      const session = sessionManager.getSessionById(sessionTimelineRoute.sessionId);
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionTimelineRoute.sessionId,
        });
        return;
      }
      const requestUrl = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      const rawLimit = Number.parseInt(
        requestUrl.searchParams.get("limit") ?? "",
        10,
      );
      try {
        const page = buildSessionTimelinePage({
          sessionId: sessionTimelineRoute.sessionId,
          secret: config.authToken,
          limit: Number.isFinite(rawLimit) ? rawLimit : undefined,
          cursor: requestUrl.searchParams.get("cursor") ?? undefined,
          beforeSequence: Number(requestUrl.searchParams.get("beforeSequence")) || undefined,
          latestSequence: sessionManager.getAgentTimelineSequence(
            sessionTimelineRoute.sessionId,
          ),
          loadLatest: (limit) => sessionManager.listAgentTimelineItems(
            sessionTimelineRoute.sessionId,
            limit,
          ),
          loadBefore: (beforeSequence, limit) =>
            sessionManager.listAgentTimelineItems(
              sessionTimelineRoute.sessionId,
              limit,
              beforeSequence,
            ),
          hasEarlier: (beforeSequence) => sessionManager.listAgentTimelineItems(sessionTimelineRoute.sessionId, 1, beforeSequence).length > 0,
        });
        const pageTurnIds = new Set(
          page.items.map((item) => item.turnId).filter(Boolean),
        );
        [page.turnFileCounts, page.turnFileChanges] = await Promise.all([
          sessionInsightService.getTurnFileCounts(session, pageTurnIds),
          sessionInsightService.getTurnFileChanges(session, pageTurnIds),
        ]);
        res.setHeader("Cache-Control", "private, no-store");
        writeJson(res, 200, page);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("agent_timeline_migration_")) {
          res.setHeader("Retry-After", "5");
          writeJson(res, 503, {
            error: error.message,
            message: error.message === "agent_timeline_migration_pending"
              ? "正在准备会话历史，请稍后重试。"
              : "会话历史准备未完成，请稍后重试或检查服务状态。",
          });
          return;
        }
        if (error instanceof SessionTimelineCursorError) {
          writeJson(res, 400, {
            error: error.message,
            message: "时间线游标无效或已不属于当前会话，请重新加载。",
          });
          return;
        }
        throw error;
      }
      return;
    }

    const sessionContentRoute = matchSessionContentRoute(url);
    if (sessionContentRoute) {
      if (!timelineReadBudget.acquire(res)) {
        res.setHeader("Retry-After", "1");
        writeJson(res, 429, { error: "content_read_busy", message: "内容读取繁忙，请稍后重试。" });
        return;
      }
      const session = sessionManager.getSessionById(sessionContentRoute.sessionId);
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionContentRoute.sessionId,
        });
        return;
      }
      try {
        if (sessionContentRoute.download) {
          const content = await sessionManager.readAllRetainedAgentContent(
            sessionContentRoute.sessionId,
            sessionContentRoute.contentRef,
          );
          const payload = Buffer.from(content.text, "utf8");
          const fallbackName = `agent-content-${createHash("sha256")
            .update(sessionContentRoute.contentRef)
            .digest("hex")
            .slice(0, 12)}.txt`;
          res.writeHead(200, {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Length": payload.length,
            "Content-Disposition": `attachment; filename="${fallbackName}"`,
            "Cache-Control": "private, no-store",
            "X-RCoding-Content-Total-Bytes": content.totalBytes,
            "X-RCoding-Content-Retained-Bytes": content.retainedBytes,
            "X-RCoding-Content-Omitted-Bytes": content.omittedBytes,
          });
          res.end(payload);
          return;
        }
        const requestUrl = new URL(
          url,
          `http://${req.headers.host ?? "127.0.0.1"}`,
        );
        const offset = Number.parseInt(
          requestUrl.searchParams.get("offset") ?? "0",
          10,
        );
        const limit = Number.parseInt(
          requestUrl.searchParams.get("limit") ?? "",
          10,
        );
        const content = await sessionManager.readAgentContent(
          sessionContentRoute.sessionId,
          sessionContentRoute.contentRef,
          Number.isFinite(offset) ? offset : 0,
          Number.isFinite(limit) ? limit : undefined,
        );
        res.setHeader("Cache-Control", "private, no-store");
        writeJson(res, 200, { content });
      } catch (error) {
        const message = error instanceof Error
          ? error.message
          : "agent_content_read_failed";
        const status = message === "agent_content_not_found"
          ? 404
          : message === "agent_content_store_unavailable"
            ? 503
            : 400;
        writeJson(res, status, {
          error: message,
          message: status === 404
            ? "该完整内容已不存在或已随会话清理。"
            : status === 503
              ? "当前 Gateway 尚未启用完整内容读取。"
              : "完整内容读取参数无效。",
        });
      }
      return;
    }

    const sessionFileResolveRoute = matchSessionChildRoute(url, "/files/resolve");
    const sessionFileContentRoute = matchSessionChildRoute(url, "/files/content");
    const sessionFileDownloadRoute = matchSessionChildRoute(url, "/files/download");
    const sessionFilesRoute = matchSessionChildRoute(url, "/files");
    const sessionFileRoute = sessionFileResolveRoute
      ?? sessionFileContentRoute
      ?? sessionFileDownloadRoute
      ?? sessionFilesRoute;
    if (sessionFileRoute) {
      const session = sessionManager.getSessionById(sessionFileRoute.sessionId);
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionFileRoute.sessionId,
        });
        return;
      }

      const requestUrl = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      const relativePath = requestUrl.searchParams.get("path") ?? "";
      const worktreePath = requestUrl.searchParams.get("worktreePath") || undefined;
      try {
        if (sessionFileResolveRoute) {
          const file = await resolveSessionFileLink({
            session,
            worktreePath,
            href: requestUrl.searchParams.get("href") ?? "",
            allowedFilesystemRoots,
          });
          const { absolutePath: _absolutePath, ...publicFile } = file;
          res.setHeader("Cache-Control", "private, no-store");
          writeJson(res, 200, { file: publicFile });
          return;
        }

        if (sessionFileContentRoute) {
          const file = await readSessionTextFile({
            session,
            worktreePath,
            relativePath,
            allowedFilesystemRoots,
          });
          res.writeHead(200, {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Length": file.size,
            "Cache-Control": "private, no-store",
            "X-RCoding-File-Path": encodeURIComponent(file.relativePath),
            "Last-Modified": new Date(file.modifiedAt).toUTCString(),
          });
          res.end(file.content);
          return;
        }

        if (sessionFileDownloadRoute) {
          const file = await resolveSessionDownloadFile({
            session,
            worktreePath,
            relativePath,
            allowedFilesystemRoots,
          });
          await streamSessionFileDownload(req, res, file);
          return;
        }

        const listing = await listSessionWorkspaceDirectory({
          session,
          worktreePath,
          relativePath,
          allowedFilesystemRoots,
        });
        res.setHeader("Cache-Control", "private, no-store");
        writeJson(res, 200, { listing });
      } catch (error) {
        const message = error instanceof Error ? error.message : "session_file_read_failed";
        if (res.headersSent || res.destroyed) {
          res.destroy();
          return;
        }
        const status = message === "workspace_not_allowed"
          || message === "session_file_path_escape"
          || message === "session_file_symlink_not_allowed"
          ? 403
          : message === "session_file_not_found"
            || message === "session_directory_not_found"
            ? 404
            : message === "session_file_preview_too_large"
              ? 413
              : message === "session_file_invalid_utf8"
                ? 422
                : 400;
        writeJson(res, status, {
          error: message,
          message: status === 403
            ? "该文件不在可访问的工作区或已登记 worktree 内，或路径包含符号链接。"
            : status === 404
              ? "没有找到该文件或目录。"
              : status === 413
                ? "文件超过 10 MiB，无法预览，但仍可尝试下载。"
                : status === 422
                  ? "该文件不是有效的 UTF-8 文本，无法作为代码预览。"
                  : "文件路径无效，无法访问。",
        });
      }
      return;
    }

    const sessionVisualizationRoute = matchSessionChildRoute(
      url,
      "/visualizations",
    );
    if (sessionVisualizationRoute) {
      const session = sessionManager.getSessionById(
        sessionVisualizationRoute.sessionId,
      );
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionVisualizationRoute.sessionId,
        });
        return;
      }

      try {
        const requestUrl = new URL(
          url,
          `http://${req.headers.host ?? "127.0.0.1"}`,
        );
        const visualization = await readInlineVisualizationFile({
          session,
          relativePath: requestUrl.searchParams.get("path") ?? "",
          allowedFilesystemRoots,
        });
        res.setHeader("Cache-Control", "private, no-store");
        writeJson(res, 200, { visualization });
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "visualization_read_failed";
        const status =
          message === "workspace_not_allowed" ||
          message === "visualization_path_escape" ||
          message === "visualization_symlink_not_allowed"
            ? 403
            : message === "visualization_not_found"
              ? 404
              : message === "visualization_too_large"
                ? 413
                : 400;
        writeJson(res, status, {
          error: message,
          message:
            status === 403
              ? "该可视化文件不在当前会话工作区内，无法预览。"
              : status === 404
                ? "没有找到可预览的 HTML 文件。"
                : status === 413
                  ? "可视化文件超过 4 MiB，无法预览。"
                  : "无法预览该文件，仅支持当前工作区内的 UTF-8 HTML 文件。",
        });
      }
      return;
    }

    const sessionImageRoute = matchSessionImageRoute(pathname);
    if (sessionImageRoute) {
      const session = sessionManager.getSessionById(
        sessionImageRoute.sessionId,
      );

      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionImageRoute.sessionId,
        });
        return;
      }

      try {
        const requestUrl = new URL(
          url,
          `http://${req.headers.host ?? "127.0.0.1"}`,
        );
        const image = await resolveSessionImageFile({
          session,
          worktreePath: requestUrl.searchParams.get("worktreePath") || undefined,
          preview: requestUrl.searchParams.get("preview") === "1",
          relativePath: requestUrl.searchParams.get("path") ?? "",
          allowedFilesystemRoots,
          assistantRuntime: assistantSessionRuntime,
        });

        res.writeHead(200, {
          "Content-Type": image.mimeType,
          "Content-Length": image.size,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        });

        await pipeFileToResponse(image.absolutePath, res);
      } catch (error) {
        // 响应头已发出（读文件中途失败）时无法再改状态码，只能断开连接让客户端感知失败。
        if (res.headersSent) {
          res.destroy();
          return;
        }
        const message =
          error instanceof Error ? error.message : "image_read_failed";
        const status =
          message === "workspace_not_allowed" || message === "image_path_escape"
            || message === "session_file_path_escape" || message === "session_file_symlink_not_allowed"
            ? 403
            : message === "image_not_found"
              ? 404
              : message === "session_file_preview_too_large" ? 413 : 400;
        writeJson(res, status, {
          error: message,
          message:
            status === 403
              ? "该图片不在可访问的工作区或已登记 worktree 内，或路径包含符号链接。"
              : status === 404
                ? "没有找到可预览的图片文件。"
                : status === 413 ? "图片超过 10 MiB，无法直接预览。请在文件阅读器中下载。"
                  : "无法预览该图片，仅支持 png、jpg、jpeg、gif、webp 文件。",
        });
      }
      return;
    }

    const sessionSubagentEventsRoute = matchSessionSubagentEventsRoute(url);
    if (sessionSubagentEventsRoute) {
      const session = sessionManager.getSessionById(
        sessionSubagentEventsRoute.sessionId,
      );
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionSubagentEventsRoute.sessionId,
        });
        return;
      }

      const agent = sessionManager.getSessionSubagentByThreadId(
        sessionSubagentEventsRoute.sessionId,
        sessionSubagentEventsRoute.threadId,
      );
      if (!agent) {
        writeJson(res, 404, { error: "subagent_not_found" });
        return;
      }

      const requestUrl = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      const limit = parseSubagentEventLimit(
        requestUrl.searchParams.get("limit"),
      );
      const beforeCursor = (
        requestUrl.searchParams.get("before") ?? ""
      ).trim();
      const afterCursor = (
        requestUrl.searchParams.get("after") ?? ""
      ).trim();
      const direction = beforeCursor
        ? "before"
        : afterCursor
          ? "after"
          : "latest";
      const eventPage = buildClientSessionEventPage({
        includeRaw: false,
        limit,
        direction,
        cursor: beforeCursor || afterCursor || undefined,
        hasEarlierEntries:
          direction === "after"
            ? undefined
            : (beforeTimestamp) =>
                sessionManager.listRecentSessionSubagentEventsBefore(
                  sessionSubagentEventsRoute.sessionId,
                  sessionSubagentEventsRoute.threadId,
                  1,
                  beforeTimestamp,
                ).length > 0,
        loadEntries: (maxEntries, cursor) => {
          if (direction === "before") {
            return sessionManager.listRecentSessionSubagentEventsBefore(
              sessionSubagentEventsRoute.sessionId,
              sessionSubagentEventsRoute.threadId,
              maxEntries,
              cursor ?? beforeCursor,
            );
          }
          if (direction === "after") {
            return sessionManager.listRecentSessionSubagentEventsAfter(
              sessionSubagentEventsRoute.sessionId,
              sessionSubagentEventsRoute.threadId,
              maxEntries,
              cursor ?? afterCursor,
            );
          }
          return sessionManager.listRecentSessionSubagentEvents(
            sessionSubagentEventsRoute.sessionId,
            sessionSubagentEventsRoute.threadId,
            maxEntries,
          );
        },
      });

      writeJson(res, 200, {
        agent,
        events: eventPage.events,
        hasMore: eventPage.hasMore,
        nextBefore: eventPage.nextBefore,
        nextAfter: eventPage.nextAfter,
      });
      return;
    }

    const sessionEventsRoute = matchSessionEventsRoute(url);
    if (sessionEventsRoute) {
      if (!eventHistoryReadBudget.acquire(res)) {
        res.setHeader("Retry-After", "1");
        writeJson(res, 429, { error: "event_history_read_busy", message: "会话读取繁忙，请稍后重试。" });
        return;
      }
      const session = sessionManager.getSessionById(
        sessionEventsRoute.sessionId,
      );

      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionEventsRoute.sessionId,
        });
        return;
      }

      const requestUrl = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      const includeRaw = parseIncludeRaw(
        requestUrl.searchParams.get("includeRaw"),
        false,
      );
      const includeAgentTimeline = parseIncludeRaw(
        requestUrl.searchParams.get("agentTimeline"),
        false,
      );
      const limit = parseSessionEventLimit(
        requestUrl.searchParams.get("limit"),
      );
      const before = requestUrl.searchParams.get("before") ?? "";
      const after = requestUrl.searchParams.get("after") ?? "";
      const beforeCursor = before.trim();
      const afterCursor = after.trim();
      const eventPageDirection =
        beforeCursor.length > 0
          ? "before"
          : afterCursor.length > 0
            ? "after"
            : "latest";
      const eventPage = await buildClientSessionEventPageAsync({
        includeRaw,
        includeAgentTimeline,
        hasMaterializedTimelineItem: includeRaw
          ? undefined
          : (itemId) => sessionManager.hasMaterializedAgentTimelineItem(
              sessionEventsRoute.sessionId,
              itemId,
            ),
        limit,
        direction: eventPageDirection,
        cursor: beforeCursor || afterCursor || undefined,
        loadSnapshot: (maxEntries) => sessionManager.listSessionEventSnapshot(
          sessionEventsRoute.sessionId, maxEntries,
          eventPageDirection === "before" ? { before: beforeCursor }
            : eventPageDirection === "after" ? { after: afterCursor } : {},
        ),
      });
      const enrichedEventPage = await enrichSessionEventPageWithTurnFiles(
        eventPage,
        {
          getTurnFileCounts: (turnIds) =>
            sessionInsightService.getTurnFileCounts(session, turnIds),
          getTurnFileChanges: (turnIds) =>
            sessionInsightService.getTurnFileChanges(session, turnIds),
        },
      );
      let tokenUsage;
      try {
        tokenUsage = await sessionTokenUsageRecovery.get(sessionEventsRoute.sessionId);
      } catch (error) {
        if (!(error instanceof SessionTokenUsageRecoveryBusyError)) throw error;
        res.setHeader("Retry-After", "1");
        writeJson(res, 429, { error: "event_history_read_busy", message: "会话读取繁忙，请稍后重试。" });
        return;
      }

      await writeCompressedHistoryJson(req, res, {
        ...enrichedEventPage,
        tokenUsage,
      });
      return;
    }

    const sessionWorkbenchRoute = matchSessionChildRoute(
      url,
      "/workbench",
    );
    if (sessionWorkbenchRoute) {
      const session = sessionManager.getSessionById(
        sessionWorkbenchRoute.sessionId,
      );
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionWorkbenchRoute.sessionId,
        });
        return;
      }

      const requestUrl = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      const limit = parseSessionEventLimit(
        requestUrl.searchParams.get("limit"),
      );
      const rawEvents = sessionManager.listRecentSessionEvents(
        sessionWorkbenchRoute.sessionId,
        CONSOLE_WORKBENCH_RAW_EVENT_LIMIT,
      );
      const eventPage = buildClientSessionEventPage({
        includeRaw: false,
        includeAgentTimeline: true,
        hasMaterializedTimelineItem: (itemId) =>
          sessionManager.hasMaterializedAgentTimelineItem(
            sessionWorkbenchRoute.sessionId,
            itemId,
          ),
        limit,
        direction: "latest",
        hasEarlierEntries: (beforeTimestamp) =>
          sessionManager.listRecentSessionEventsBefore(
            sessionWorkbenchRoute.sessionId,
            1,
            beforeTimestamp,
          ).length > 0,
        loadEntries: (maxEntries, cursor) => {
          const cursorMs = Date.parse(
            cursor ?? "9999-01-01T00:00:00.000Z",
          );
          return trimSessionTimelineEntriesToRecentTimestampBoundary(
            rawEvents.filter((entry) => {
              const timestamp = Date.parse(entry.message.timestamp);
              return Number.isFinite(timestamp) && timestamp < cursorMs;
            }),
            maxEntries,
          );
        },
      });
      const enrichedEventPage = await enrichSessionEventPageWithTurnFiles(
        eventPage,
        {
          getTurnFileCounts: (turnIds) =>
            sessionInsightService.getTurnFileCounts(session, turnIds),
          getTurnFileChanges: (turnIds) =>
            sessionInsightService.getTurnFileChanges(session, turnIds),
        },
      );
      const summaryEvents = rawEvents.slice(-DEFAULT_SESSION_EVENT_LIMIT);
      const pendingApprovals = selectPendingSessionActions(
        sessionManager.listApprovals(sessionWorkbenchRoute.sessionId),
      );
      const pendingInputRequests = selectPendingSessionActions(
        sessionManager.listInputRequests(sessionWorkbenchRoute.sessionId),
      );
      let tokenUsage = sessionTokenUsageStore.getSession(
        sessionWorkbenchRoute.sessionId,
      );
      if (!tokenUsage) {
        tokenUsage = buildSessionTokenUsageSnapshot(
          sessionManager.listSessionEvents(
            sessionWorkbenchRoute.sessionId,
            2,
          ),
        );
      }
      const [overview, changes] = await Promise.all([
        sessionInsightService.getOverview(session),
        sessionInsightService.getChangesSummary(
          session,
          CONSOLE_WORKBENCH_CHANGED_FILE_LIMIT,
        ),
      ]);
      overview.counts.pendingApprovals = pendingApprovals.length;
      overview.counts.pendingInputs = pendingInputRequests.length;

      writeJson(res, 200, {
        session,
        events: enrichedEventPage,
        summary: buildSessionSummary({
          session,
          approvals: pendingApprovals,
          inputRequests: pendingInputRequests,
          events: summaryEvents,
        }),
        overview,
        changes,
        approvals: pendingApprovals.map(filterApprovalForClient),
        inputRequests: pendingInputRequests,
        tokenUsage,
      });
      return;
    }

    const sessionOverviewRoute = matchSessionChildRoute(
      url,
      "/overview",
    );
    if (sessionOverviewRoute) {
      if (!timelineReadBudget.acquire(res)) {
        res.setHeader("Retry-After", "1");
        writeJson(res, 429, {
          error: "session_overview_busy",
          message: "会话概览读取繁忙，请稍后重试。",
        });
        return;
      }
      const session = sessionManager.getSessionById(
        sessionOverviewRoute.sessionId,
      );
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionOverviewRoute.sessionId,
        });
        return;
      }
      const overview = await sessionInsightService.getOverview(session);
      overview.counts.pendingApprovals = selectPendingSessionActions(
        sessionManager.listApprovals(session.id),
      ).length;
      overview.counts.pendingInputs = selectPendingSessionActions(
        sessionManager.listInputRequests(session.id),
      ).length;
      const overviewTurnIds = new Set([
        session.activeTurnId || "",
        sessionManager.listAgentTimelineItems(session.id, 1)[0]?.turnId || "",
      ].filter(Boolean));
      const [turnFileCounts, turnFileChanges] = await Promise.all([
        sessionInsightService.getTurnFileCounts(session, overviewTurnIds),
        sessionInsightService.getTurnFileChanges(session, overviewTurnIds),
      ]);
      writeJson(res, 200, {
        overview,
        changes: await sessionInsightService.getChangesSummary(session, 5),
        turnFileCounts,
        turnFileChanges,
        tokenUsage: sessionTokenUsageStore.getSession(session.id),
      });
      return;
    }

    const sessionSummaryRoute = matchSessionSummaryRoute(url);
    if (sessionSummaryRoute) {
      const session = sessionManager.getSessionById(
        sessionSummaryRoute.sessionId,
      );

      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionSummaryRoute.sessionId,
        });
        return;
      }

      writeJson(res, 200, {
        summary: buildSessionSummary({
          session,
          approvals: sessionManager.listApprovals(
            sessionSummaryRoute.sessionId,
          ),
          inputRequests: sessionManager.listInputRequests(
            sessionSummaryRoute.sessionId,
          ),
          events: sessionManager.listRecentSessionEvents(
            sessionSummaryRoute.sessionId,
            DEFAULT_SESSION_EVENT_LIMIT,
          ),
        }),
      });
      return;
    }

    const sessionFileDiffRoute = matchSessionFileDiffRoute(url);
    if (sessionFileDiffRoute) {
      const session = sessionManager.getSessionById(
        sessionFileDiffRoute.sessionId,
      );

      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionFileDiffRoute.sessionId,
        });
        return;
      }

      const requestUrl = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      const filePath = requestUrl.searchParams.get("path") ?? "";
      const cursor = Number.parseInt(
        requestUrl.searchParams.get("cursor") ?? "0",
        10,
      );
      const limit = Number.parseInt(
        requestUrl.searchParams.get("limit") ?? "300",
        10,
      );
      const ignoreWhitespace = requestUrl.searchParams.get("ignoreWhitespace") === "true";
      const chunk = await sessionInsightService.getDiffChunk(
        session,
        filePath,
        Number.isFinite(cursor) ? cursor : 0,
        Number.isFinite(limit) ? limit : 300,
        ignoreWhitespace,
      );
      if (!chunk) {
        writeJson(res, 404, {
          error: "diff_not_found",
          message:
            "未找到该文件的 diff，可能历史事件已被压缩或当前文件没有变更。",
        });
        return;
      }

      writeJson(res, 200, { diff: chunk });
      return;
    }

      const sessionChangesRoute = matchSessionChangesRoute(url);
    if (sessionChangesRoute) {
      const session = sessionManager.getSessionById(
        sessionChangesRoute.sessionId,
      );

      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionChangesRoute.sessionId,
        });
        return;
      }

      const requestUrl = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      const limit = Number.parseInt(
        requestUrl.searchParams.get("limit") ?? "50",
        10,
      );
      const rawStatus = requestUrl.searchParams.get("status") ?? "";
      const status = ["added", "modified", "deleted", "renamed", "unknown"].includes(rawStatus)
        ? rawStatus as "added" | "modified" | "deleted" | "renamed" | "unknown"
        : undefined;
      writeJson(res, 200, {
        changes: await sessionInsightService.listChanges(session, {
          cursor: requestUrl.searchParams.get("cursor") ?? undefined,
          limit: Number.isFinite(limit) ? limit : 50,
          query: requestUrl.searchParams.get("query") ?? undefined,
          status,
        }),
      });
      return;
    }

    const approvalListRoute = matchApprovalListRoute(url);
    if (approvalListRoute) {
      const session = sessionManager.getSessionById(
        approvalListRoute.sessionId,
      );

      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: approvalListRoute.sessionId,
        });
        return;
      }

      const requestUrl = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      const status = requestUrl.searchParams
        .get("status")
        ?.trim()
        .toLowerCase();
      const limit = parseSessionActionListLimit(
        requestUrl.searchParams.get("limit"),
      );
      const approvals = filterSessionActionList(
        sessionManager.listApprovals(approvalListRoute.sessionId),
        { status, limit },
      )
        .map(filterApprovalForClient);

      writeJson(res, 200, { approvals });
      return;
    }

    const inputRequestListRoute = matchInputRequestListRoute(url);
    if (inputRequestListRoute) {
      const session = sessionManager.getSessionById(
        inputRequestListRoute.sessionId,
      );

      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: inputRequestListRoute.sessionId,
        });
        return;
      }

      const requestUrl = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      const status = requestUrl.searchParams
        .get("status")
        ?.trim()
        .toLowerCase();
      const limit = parseSessionActionListLimit(
        requestUrl.searchParams.get("limit"),
      );
      writeJson(res, 200, {
        requests: filterSessionActionList(
          sessionManager.listInputRequests(inputRequestListRoute.sessionId),
          { status, limit },
        ),
      });
      return;
    }

    const sessionId = decodeURIComponent(pathname.slice("/sessions/".length));
    const session = sessionManager.getSessionById(sessionId);

    if (!session) {
      writeJson(res, 404, {
        error: "session_not_found",
        sessionId,
      });
      return;
    }

    writeJson(res, 200, { session });
    return;
  }

  const workspaceGitBrowserRoute = await handleWorkspaceGitBrowserRoute({
    method, pathname, searchParams: requestUrl.searchParams, authorized: authorizedAsUser,
    readBody: () => readJsonBody(req, 8192),
  }, workspaceGitBrowserService);
  if (workspaceGitBrowserRoute) {
    writeJson(res, workspaceGitBrowserRoute.statusCode, workspaceGitBrowserRoute.body);
    return;
  }

  const workspaceGitRoute = await handleWorkspaceGitRoute({
    method, pathname, searchParams: requestUrl.searchParams, authorized: authorizedAsUser,
  }, workspaceGitStatusService);
  if (workspaceGitRoute) {
    writeJson(res, workspaceGitRoute.statusCode, workspaceGitRoute.body);
    return;
  }

  const workspaceGitHistoryRoute = await handleWorkspaceGitHistoryRoute({
    method, pathname, searchParams: requestUrl.searchParams, authorized: authorizedAsUser,
  }, workspaceGitHistoryService);
  if (workspaceGitHistoryRoute) {
    writeJson(res, workspaceGitHistoryRoute.statusCode, workspaceGitHistoryRoute.body);
    return;
  }

  if (method === "GET" && url.startsWith("/filesystem/workspace/list")) {
    try {
      const requestUrl = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      const workspacePath = requestUrl.searchParams.get("workspacePath") ?? "";
      const relativePath = requestUrl.searchParams.get("path") ?? "";
      if (!workspacePath.trim()) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供会话 workspacePath。",
        });
        return;
      }

      const listing = await listWorkspaceDirectory({
        workspacePath,
        relativePath,
        allowedFilesystemRoots,
      });
      writeJson(res, 200, listing);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "workspace_list_failed";
      const status =
        message === "workspace_not_allowed" ||
        message === "document_path_escape"
          ? 403
          : 400;
      writeJson(res, status, {
        error: message,
        message:
          status === 403
            ? "该会话工作区不在允许访问范围内，或目录路径试图离开当前工作区。"
            : "无法读取当前会话目录，请确认目录存在且路径没有上探。",
      });
    }
    return;
  }

  if (method === "GET" && url.startsWith("/filesystem/workspace/search")) {
    try {
      const requestUrl = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      const workspacePath = requestUrl.searchParams.get("workspacePath") ?? "";
      const query = requestUrl.searchParams.get("query") ?? "";
      if (!workspacePath.trim()) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供会话 workspacePath。",
        });
        return;
      }

      const results = await searchWorkspaceFiles({
        workspacePath,
        query,
        allowedFilesystemRoots,
      });
      writeJson(res, 200, { results });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "workspace_search_failed";
      const status = message === "workspace_not_allowed" ? 403 : 400;
      writeJson(res, status, {
        error: message,
        message:
          status === 403
            ? "该会话工作区不在允许访问范围内，无法搜索文件。"
            : "无法搜索当前会话工作区文件。",
      });
    }
    return;
  }

  if (method === "GET" && url.startsWith("/filesystem/read")) {
    try {
      const requestUrl = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      const workspacePath = requestUrl.searchParams.get("workspacePath") ?? "";
      const relativePath = requestUrl.searchParams.get("path") ?? "";
      if (!workspacePath.trim() || !relativePath.trim()) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供会话 workspacePath 和相对文件路径。",
        });
        return;
      }

      const document = await readWorkspaceFile({
        workspacePath,
        relativePath,
        allowedFilesystemRoots,
      });
      writeJson(res, 200, { document });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "workspace_file_read_failed";
      const status =
        message === "workspace_not_allowed" ||
        message === "document_path_escape"
          ? 403
          : message === "document_not_found"
            ? 404
            : 400;
      writeJson(res, status, {
        error: message,
        message:
          status === 403
            ? "该会话工作区不在允许访问范围内，或文件路径试图离开当前工作区。"
            : status === 404
              ? "没有找到可读取的文件。"
              : "无法读取该文件，请确认它位于当前工作区内且没有超过大小限制。",
      });
    }
    return;
  }

  if (method === "GET" && url.startsWith("/filesystem/list")) {
    try {
      const requestUrl = new URL(
        url,
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      const rawPath = requestUrl.searchParams.get("path") ?? "/";
      const directoriesOnly =
        requestUrl.searchParams.get("directoriesOnly") === "1";
      if (!path.isAbsolute(rawPath)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "目录查询只支持绝对路径，例如 /home/user/project",
        });
        return;
      }

      const resolvedPath = normalizeWorkspacePath(rawPath);
      if (!isPathWithinAllowedRoots(resolvedPath, allowedFilesystemRoots)) {
        writeJson(res, 403, {
          error: "forbidden",
          message: `当前目录不在允许访问的范围内，仅支持访问：${allowedFilesystemRoots.join(", ")}`,
          details: {
            path: resolvedPath,
            allowedRoots: allowedFilesystemRoots,
          },
        });
        return;
      }

      const listing = await listFilesystemDirectory({
        requestedPath: resolvedPath,
        allowedRoots: allowedFilesystemRoots,
        directoriesOnly,
        limit: MAX_DIRECTORY_PICKER_ENTRIES,
      });
      writeJson(res, 200, listing);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "filesystem_list_failed";
      const status = message === "workspace_not_allowed" ? 403 : 400;
      writeJson(res, status, {
        error: status === 403 ? "forbidden" : "invalid_request",
        message:
          status === 403
            ? `当前目录不在允许访问的范围内，仅支持访问：${allowedFilesystemRoots.join(", ")}`
            : "无法读取该目录，请确认路径存在且当前用户有权限访问。",
        details: {
          path:
            typeof new URL(
              url,
              `http://${req.headers.host ?? "127.0.0.1"}`,
            ).searchParams.get("path") === "string"
              ? new URL(
                  url,
                  `http://${req.headers.host ?? "127.0.0.1"}`,
                ).searchParams.get("path")
              : undefined,
        },
      });
    }
    return;
  }

  if (method === "POST" && url === "/sessions") {
    try {
      const body = await readJsonBody(req);
      const session = await sessionManager.startSession(
        parseStartSessionBody(body),
      );

      writeJson(res, 201, { session });
    } catch (error) {
      if (error instanceof TurnFileUndoError) {
        writeJson(res, error.status, { error: error.code, message: error.message });
        return;
      }
      if (
        error instanceof SessionActionUnavailableError
        && error.code === "assistant_session_unsupported"
      ) {
        writeJson(res, 409, {
          error: error.code,
          message: error.message,
        });
        return;
      }
      const errorMessage = error instanceof Error ? error.message : "";
      const status = errorMessage === "workspace_not_allowed" ? 403 : 400;
      writeJson(res, status, {
        error: errorMessage === SESSION_MODEL_REQUIRED_ERROR
          ? SESSION_MODEL_REQUIRED_ERROR
          : errorMessage === "workspace_not_allowed"
            ? "workspace_not_allowed"
          : errorMessage === "workspace_not_directory"
            ? "workspace_not_directory"
          : "invalid_request",
        message:
          errorMessage === SESSION_MODEL_REQUIRED_ERROR
            ? "当前 Provider 没有可用模型，请先配置模型。"
          : errorMessage === "unsupported_provider"
            ? "不支持所选 Provider"
            : errorMessage === "unsupported_permission_mode"
              ? SESSION_PERMISSION_MODE_MESSAGE
            : errorMessage === "unsupported_reasoning_effort"
              ? SESSION_REASONING_EFFORT_MESSAGE
              : errorMessage === "workspace_required"
                ? "研发会话需要提供 workspacePath"
              : errorMessage === "workspace_not_allowed"
                ? `当前目录不在允许访问的范围内，仅支持访问：${allowedFilesystemRoots.join(", ")}`
              : errorMessage === "workspace_not_directory"
                ? "工作目录路径存在但不是目录。"
              : errorMessage === "prompt_required"
                ? "需要提供 prompt"
              : error instanceof Error
                ? error.message
                : "请求体不是合法 JSON",
      });
    }
    return;
  }

  if (method === "POST") {
    if (matchSessionImportRoute(url)) {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body) || !hasString(body.threadId)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "需要提供 threadId",
          });
          return;
        }

        const provider = parseSessionProvider(body.provider) ?? "codex";
        if (body.async === true) {
          const job = sessionImportJobService.create({
            threadId: body.threadId,
            title: hasString(body.title) ? body.title : undefined,
            provider,
          });
          res.setHeader("Cache-Control", "private, no-store");
          writeJson(res, 202, { job });
          return;
        }

        const session = await sessionManager.importSession({
          threadId: body.threadId,
          title: hasString(body.title) ? body.title : undefined,
          provider,
        });
        if (!session) {
          writeJson(res, 404, {
            error: "session_not_found",
            message: "找不到对应的会话历史，可能已归档或当前账号不可见。",
            threadId: body.threadId,
          });
          return;
        }

        writeJson(res, 200, { session });
      } catch (error) {
        if (error instanceof SessionImportJobCapacityError) {
          writeJson(res, 429, {
            error: "session_import_capacity_reached",
            message: error.message,
          });
          return;
        }
        writeJson(res, 400, {
          error: "invalid_request",
          message: error instanceof Error
            ? error.message
            : "请求体不是合法 JSON",
        });
      }
      return;
    }

    const sessionAttachmentCreateRoute = matchSessionAttachmentCreateRoute(url);
    if (sessionAttachmentCreateRoute) {
      const session = sessionManager.getSessionById(
        sessionAttachmentCreateRoute.sessionId,
      );
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionAttachmentCreateRoute.sessionId,
        });
        return;
      }

      if (
        sessionTypeOf(session) !== "assistant"
        && !isPathWithinAllowedRoots(session.workspacePath, allowedFilesystemRoots)
      ) {
        writeJson(res, 403, {
          error: "path_not_allowed",
          message: "该会话工作区不在允许访问的目录中，无法保存附件。",
          path: session.workspacePath,
        });
        return;
      }

      try {
        const attachments = await readSessionAttachments(req, session);
        writeJson(res, 201, { attachments });
      } catch (error) {
        writeJson(res, 400, {
          error: "attachment_upload_failed",
          message: error instanceof Error ? error.message : "附件上传失败",
        });
      }
      return;
    }

    const sessionTurnCreateRoute = matchSessionTurnCreateRoute(url);
    if (sessionTurnCreateRoute) {
      try {
        const body = await readJsonBody(req);

        if (!isRecord(body) || !hasString(body.prompt)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "需要提供 prompt",
          });
          return;
        }

        const existingSession = sessionManager.getSessionById(
          sessionTurnCreateRoute.sessionId,
        );
        if (!existingSession) {
          writeJson(res, 404, {
            error: "session_not_found",
            sessionId: sessionTurnCreateRoute.sessionId,
          });
          return;
        }

        const attachments = validateAttachmentsForSession(
          existingSession,
          body.attachments,
        );
        const workspaceFileRefs =
          await validateWorkspaceFileReferencesForSession(
            existingSession,
            body.workspaceFileRefs,
          );

        const session = await sessionManager.continueSession({
          sessionId: sessionTurnCreateRoute.sessionId,
          prompt: body.prompt,
          attachments,
          workspaceFileRefs,
          runtimeConfig: parseRuntimeConfig(body),
          skillName: parseCodexSkillSelection(body.skill)?.name,
        });

        if (!session) {
          writeJson(res, 404, {
            error: "session_not_found",
            sessionId: sessionTurnCreateRoute.sessionId,
          });
          return;
        }

        if (session.canResume == false) {
          writeJson(res, 409, {
            error: "session_not_resumable",
            message: "当前会话只能回看历史，底层线程已不可恢复",
            session,
          });
          return;
        }

        writeJson(res, 200, { session });
      } catch (error) {
        if (error instanceof TurnFileUndoError) {
          writeJson(res, error.status, { error: error.code, message: error.message });
          return;
        }
        if (error instanceof SessionBusyError) {
          writeJson(
            res,
            409,
            buildSessionBusyPayload(
              error,
              sessionManager.getSessionById(error.sessionId),
            ),
          );
          return;
        }

        if (error instanceof SessionActionUnavailableError) {
          writeSessionActionUnavailable(res, error);
          return;
        }

        writeJson(res, 400, {
          error: "invalid_request",
          message:
            error instanceof Error ? error.message : "请求体不是合法 JSON",
        });
      }
      return;
    }

    const sessionInterruptRoute = matchSessionInterruptRoute(url);
    if (sessionInterruptRoute) {
      try {
        const session = await sessionManager.interruptSession(
          sessionInterruptRoute.sessionId,
        );

        if (!session) {
          writeJson(res, 404, {
            error: "session_not_found",
            sessionId: sessionInterruptRoute.sessionId,
          });
          return;
        }

        writeJson(res, 200, { session });
      } catch (error) {
        if (error instanceof SessionActionUnavailableError) {
          writeSessionActionUnavailable(res, error);
          return;
        }

        writeJson(res, 409, {
          error: "session_interrupt_unavailable",
          message:
            error instanceof Error ? error.message : "当前会话暂时无法中断",
        });
      }
      return;
    }

    const sessionSteerRoute = matchSessionSteerRoute(url);
    if (sessionSteerRoute) {
      const observation = observeSessionSteerResponse(res, sessionSteerRoute.sessionId);
      try {
        const body = await readJsonBody(req);

        if (!isRecord(body) || !hasString(body.prompt)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "需要提供 prompt",
          });
          return;
        }

        if (body.skill != null) {
          writeJson(res, 409, {
            error: "skill_not_available_for_steer",
            message: "运行中插话暂不支持使用 Skill，请等待本轮结束后继续追问",
          });
          return;
        }

        const existingSession = sessionManager.getSessionById(
          sessionSteerRoute.sessionId,
        );
        if (!existingSession) {
          writeJson(res, 404, {
            error: "session_not_found",
            sessionId: sessionSteerRoute.sessionId,
          });
          return;
        }

        const attachments = validateAttachmentsForSession(
          existingSession,
          body.attachments,
        );
        const workspaceFileRefs =
          await validateWorkspaceFileReferencesForSession(
            existingSession,
            body.workspaceFileRefs,
          );

        if (body.deliveryMode != null && !["steer", "followUp"].includes(String(body.deliveryMode))) {
          writeJson(res, 400, { error: "invalid_request", message: "输入发送方式不正确" });
          return;
        }
        if (body.clientUserMessageId != null && (typeof body.clientUserMessageId !== "string"
          || !/^[A-Za-z0-9._:-]{1,128}$/.test(body.clientUserMessageId))) {
          writeJson(res, 400, { error: "invalid_request", message: "输入标识不正确" });
          return;
        }
        const session = await sessionManager.steerSession({
          sessionId: sessionSteerRoute.sessionId,
          deliveryMode: body.deliveryMode as "steer" | "followUp" | undefined,
          clientUserMessageId: body.clientUserMessageId as string | undefined,
          prompt: body.prompt,
          attachments,
          workspaceFileRefs,
        });

        if (!session) {
          writeJson(res, 404, {
            error: "session_not_found",
            sessionId: sessionSteerRoute.sessionId,
          });
          return;
        }

        observation.markAccepted();
        writeJson(res, 200, { session });
      } catch (error) {
        if (error instanceof SessionActionUnavailableError) {
          writeSessionActionUnavailable(res, error);
          return;
        }

        writeJson(res, 409, {
          error: "session_steer_unavailable",
          message:
            error instanceof Error ? error.message : "当前会话暂时无法插话",
        });
      }
      return;
    }

    if (await handleSessionBranchRoute(req, res, url, {
      branch: (input) => sessionManager.branchSession(input),
      flush: () => persistence.flushSessions(),
      writeJson,
    })) return;

    const sessionForkRoute = matchSessionForkRoute(url);
    if (sessionForkRoute) {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "请求体不是合法 JSON",
          });
          return;
        }

        const session = await sessionManager.forkSession({
          sessionId: sessionForkRoute.sessionId,
          prompt: hasString(body.prompt) ? body.prompt : undefined,
          title: hasString(body.title) ? body.title : undefined,
          runtimeConfig: parseRuntimeConfig(body),
        });

        if (!session) {
          writeJson(res, 404, {
            error: "session_not_found",
            sessionId: sessionForkRoute.sessionId,
          });
          return;
        }

        writeJson(res, 201, { session });
      } catch (error) {
        writeJson(res, 400, {
          error: "invalid_request",
          message:
            error instanceof Error ? error.message : "请求体不是合法 JSON",
        });
      }
      return;
    }

    const sessionRuntimeConfigRoute = matchSessionRuntimeConfigRoute(url);
    if (sessionRuntimeConfigRoute) {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "请求体不是合法 JSON",
          });
          return;
        }

        const session = await sessionManager.updateSessionRuntimeConfig(
          sessionRuntimeConfigRoute.sessionId,
          parseRuntimeConfig(body),
        );

        if (!session) {
          writeJson(res, 404, {
            error: "session_not_found",
            sessionId: sessionRuntimeConfigRoute.sessionId,
          });
          return;
        }

        writeJson(res, 200, { session });
      } catch (error) {
        writeJson(res, 400, {
          error: "invalid_request",
          message:
            error instanceof Error &&
            error.message === "unsupported_reasoning_effort"
              ? SESSION_REASONING_EFFORT_MESSAGE
              : error instanceof Error &&
                  error.message === "unsupported_permission_mode"
                ? SESSION_PERMISSION_MODE_MESSAGE
              : error instanceof Error
                ? error.message
                : "请求体不是合法 JSON",
        });
      }
      return;
    }

    const sessionMemoryModeRoute = matchSessionMemoryModeRoute(url);
    if (sessionMemoryModeRoute) {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "请求体不是合法 JSON",
          });
          return;
        }

        const session = await sessionManager.updateSessionMemoryMode(
          sessionMemoryModeRoute.sessionId,
          parseSessionMemoryMode(body.mode),
        );
        if (!session) {
          writeJson(res, 404, {
            error: "session_not_found",
            sessionId: sessionMemoryModeRoute.sessionId,
          });
          return;
        }

        writeJson(res, 200, { session });
      } catch (error) {
        if (error instanceof SessionActionUnavailableError) {
          writeSessionActionUnavailable(res, error);
          return;
        }
        writeJson(res, 400, {
          error: "invalid_memory_mode",
          message: error instanceof Error ? error.message : "更新会话记忆失败",
        });
      }
      return;
    }

    if (matchDocumentRenderRoute(url)) {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body) || !hasString(body.url)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "需要提供文档 url",
          });
          return;
        }

        const document = await fetchRenderedDocument(body.url);
        writeJson(res, 200, { document });
      } catch (error) {
        writeJson(res, 422, {
          error: "document_render_failed",
          message: error instanceof Error ? error.message : "文档渲染失败",
        });
      }
      return;
    }

    const sessionHideRoute = matchSessionHideRoute(url);
    if (sessionHideRoute) {
      const session = sessionManager.hideSession(sessionHideRoute.sessionId);
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionHideRoute.sessionId,
        });
        return;
      }

      writeJson(res, 200, { session });
      return;
    }

    const sessionUnhideRoute = matchSessionUnhideRoute(url);
    if (sessionUnhideRoute) {
      const session = sessionManager.unhideSession(
        sessionUnhideRoute.sessionId,
      );
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionUnhideRoute.sessionId,
        });
        return;
      }

      writeJson(res, 200, { session });
      return;
    }

    const sessionPinRoute = matchSessionPinRoute(url);
    if (sessionPinRoute) {
      const session = sessionManager.pinSession(sessionPinRoute.sessionId);
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionPinRoute.sessionId,
        });
        return;
      }

      writeJson(res, 200, { session });
      return;
    }

    const sessionUnpinRoute = matchSessionUnpinRoute(url);
    if (sessionUnpinRoute) {
      const session = sessionManager.unpinSession(sessionUnpinRoute.sessionId);
      if (!session) {
        writeJson(res, 404, {
          error: "session_not_found",
          sessionId: sessionUnpinRoute.sessionId,
        });
        return;
      }

      writeJson(res, 200, { session });
      return;
    }

    const inputRequestResolveRoute = matchInputRequestResolveRoute(url);
    if (inputRequestResolveRoute) {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body) || !isRecord(body.answers)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "需要提供 answers 对象",
          });
          return;
        }

        const resolvedRequest = await sessionManager.resolveInputRequest(
          inputRequestResolveRoute.sessionId,
          inputRequestResolveRoute.requestId,
          body.answers as Record<string, string[]>,
          {
            submissionId: body.submissionId as string | undefined,
            skippedQuestionIds: body.skippedQuestionIds,
            continueAfterTurn: body.continueAfterTurn === true,
            cancel: body.cancel === true,
          },
        );

        if (!resolvedRequest) {
          writeJson(res, 404, {
            error: "input_request_not_found",
            sessionId: inputRequestResolveRoute.sessionId,
            requestId: inputRequestResolveRoute.requestId,
          });
          return;
        }

        writeJson(res, 200, { request: resolvedRequest });
      } catch (error) {
        if (error instanceof InputRequestError) {
          writeJson(res, error.statusCode, { error: error.code, message: error.message });
          return;
        }
        if (error instanceof SessionActionUnavailableError) {
          writeSessionActionUnavailable(res, error);
          return;
        }

        writeJson(res, 400, {
          error: "invalid_request",
          message: "请求体不是合法 JSON",
        });
      }
      return;
    }

    const approvalResolveRoute = matchApprovalResolveRoute(url);
    if (approvalResolveRoute) {
      try {
        const body = await readJsonBody(req);

        if (!isRecord(body) || !isApprovalResolveMode(body.decision)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "需要提供 decision，取值为 approved、rejected 或 always",
          });
          return;
        }

        const resolvedApproval = await sessionManager.resolveApproval(
          approvalResolveRoute.sessionId,
          approvalResolveRoute.approvalId,
          body.decision,
          hasString(body.note) ? body.note : undefined,
        );

        if (!resolvedApproval) {
          writeJson(res, 404, {
            error: "approval_not_found",
            sessionId: approvalResolveRoute.sessionId,
            approvalId: approvalResolveRoute.approvalId,
          });
          return;
        }

        writeJson(res, 200, { approval: resolvedApproval });
      } catch (error) {
        if (error instanceof JsonBodyReadError) {
          writeJson(res, error.code === "request_body_too_large" ? 413 : 400, {
            error: error.code,
            message: error.code === "request_body_too_large"
              ? "请求体过大"
              : "请求体不是合法 JSON",
          });
          return;
        }
        if (error instanceof SessionActionUnavailableError) {
          writeSessionActionUnavailable(res, error);
          return;
        }

        if (error instanceof Error && error.message === "此授权请求不支持所选操作") {
          writeJson(res, 409, {
            error: "approval_decision_not_supported",
            message: error.message,
          });
          return;
        }

        if (error instanceof Error && error.message.includes("授权请求已失效")) {
          writeJson(res, 409, {
            error: "approval_expired",
            message: error.message,
          });
          return;
        }

        console.warn("[approval-resolve] 授权处理失败", JSON.stringify({
          sessionId: approvalResolveRoute.sessionId,
          approvalId: approvalResolveRoute.approvalId,
          error: error instanceof Error ? error.message : String(error),
        }));

        writeJson(res, 400, {
          error: "approval_resolution_failed",
          message: "授权处理失败，请刷新后重试",
        });
      }
      return;
    }
  }

  if (method === "PATCH") {
    const sessionDisplayNameRoute = matchSessionDisplayNameRoute(url);
    if (sessionDisplayNameRoute) {
      try {
        const body = await readJsonBody(req);
        if (!isRecord(body)) {
          writeJson(res, 400, {
            error: "invalid_request",
            message: "请求体不是合法 JSON",
          });
          return;
        }

        const session = sessionManager.updateSessionDisplayName(
          sessionDisplayNameRoute.sessionId,
          hasString(body.displayName) ? body.displayName : undefined,
        );
        if (!session) {
          writeJson(res, 404, {
            error: "session_not_found",
            sessionId: sessionDisplayNameRoute.sessionId,
          });
          return;
        }

        writeJson(res, 200, { session });
      } catch (error) {
        writeJson(res, 400, {
          error: "invalid_request",
          message:
            error instanceof Error && error.message === "display_name_too_long"
              ? "会话名称最多 80 个字符"
              : error instanceof Error
                ? error.message
                : "请求体不是合法 JSON",
        });
      }
      return;
    }
  }

  if (method === "DELETE") {
    const sessionIdMatch = url.match(/^\/sessions\/([^/]+)$/);
    if (sessionIdMatch) {
      const sessionId = decodeURIComponent(sessionIdMatch[1]);
      const existingSession = sessionManager.getSessionById(sessionId);
      let deleted = false;
      try {
        await turnFileUndo.deleteSession(sessionId, () => { deleted = sessionManager.deleteSession(sessionId); });
      } catch (error) {
        const safe = error instanceof TurnFileUndoError ? error : new TurnFileUndoError("storage_error", 500);
        writeJson(res, safe.status, { error: safe.code, message: safe.message });
        return;
      }
      if (!deleted) {
        writeJson(res, 404, {
          error: "session_not_found",
          message: "会话不存在，可能已经被删除。",
          sessionId,
        });
        return;
      }

      persistence.deleteSessionHistory(sessionId);
      persistence.deleteApprovalsBySession(sessionId);
      persistence.deleteInputRequestsBySession(sessionId);
      feishuConversationStore.deleteBySession(sessionId);
      sessionTokenUsageStore.deleteSession(sessionId);
      persistence.scheduleSessionTokenUsageSave(() => sessionTokenUsageStore.toSnapshot());
      await sessionInsightService.delete(sessionId);
      if (existingSession && sessionTypeOf(existingSession) === "assistant") {
        scheduleAssistantWorkspaceCleanup(sessionId);
      }

      writeJson(res, 200, {
        ok: true,
        sessionId,
      });
      return;
    }

    const approvalRuleDeleteRoute = matchApprovalRuleDeleteRoute(url);
    if (approvalRuleDeleteRoute) {
      const deleted = sessionManager.deleteApprovalRule(
        approvalRuleDeleteRoute.ruleId,
      );
      if (!deleted) {
        writeJson(res, 404, {
          error: "approval_rule_not_found",
          message: "自动授权规则不存在，可能已经被删除。",
          ruleId: approvalRuleDeleteRoute.ruleId,
        });
        return;
      }

      writeJson(res, 200, {
        ok: true,
        ruleId: approvalRuleDeleteRoute.ruleId,
      });
      return;
    }
  }

  if (method === "GET" && url === "/protocol") {
    writeJson(res, 200, {
      gatewayName: config.gatewayName,
      capabilities: gatewayProtocolCapabilities,
      agentProviders: enabledAgentProviders(
        unifiedProviderService.getAllProviders(),
      ),
      httpRoutes: [
        "/healthz",
        "/auth/captcha",
        "/auth/login",
        "/auth/qr-login",
        "/sessions",
        "/sessions/import",
        "/sessions/import/jobs/:jobId",
        "/boards",
        "/boards/pairings",
        "/boards/preferences",
        "/boards/:id",
        "/approval-rules",
        "/approval-rules/:ruleId",
        "/diagnostics",
        "/console-api/summary",
        "/console-api/approvals",
        "/console-api/overview",
        "/console-api/usage-analytics",
        "/console-api/quality-analytics",
        "/console-api/activity-feed",
        "/console-api/connection",
        "/console-api/server-health",
        "/models",
        "/model-reasoning-policy",
        "/model-capabilities/models-dev",
        "/model-capabilities/models-dev/match",
        "/providers",
        "/memory/config",
        "/memory/options",
        "/memory/entries",
        "/memory/entries/:id",
        "/memory/stats",
        "/memory/jobs",
        "/memory/projects",
        "/memory/sessions/:id/project",
        "/memory/import",
        "/providers/pi-agent/model-metadata",
        "/providers/:id",
        "/providers/:id/test",
        "/providers/:id/refresh-models",
        "/providers/:id/agent-presets",
        "/providers/:id/usage",
        "/codex/memory",
        "/codex/memory/reset",
        "/codex/account-usage",
        "/provider/usage",
        ...EXTENSION_CENTER_HTTP_ROUTES,
        "/codex/extensions/skills",
        "/codex/extensions/plugins",
        "/codex/extensions/apps",
        "/codex/extensions/mcp-servers",
        "/codex/extensions/hooks",
        "/documents/render",
        "/schedules",
        "/schedules/:id",
        "/schedules/:id/pause",
        "/schedules/:id/resume",
        "/schedules/:id/run-once",
        "/schedule-runs",
        "/schedule-runs/:id",
        "/schedule-drafts/:id/confirm",
        "/schedule-drafts/:id/cancel",
        "/notification-channels",
        "/notification-channels/ilink/qr",
        "/notification-channels/ilink/qr/:bindingId",
        "/notification-channels/:id/test",
        "/notification-channels/:id/disable",
        "/notification-channels/:id/enable",
        "/notification-channels/feishu",
        "/notification-channels/:id/feishu",
        "/notification-channels/:id/feishu/binding-code",
        "/notification-channels/:id/feishu/allowlist",
        "/notification-channels/:id/feishu/allowlist/:kind/:key",
        "/notification-channels/:id/feishu/admins/:key",
        "/channel-plugins",
        "/channel-plugins/feishu/install",
        "/channel-plugins/feishu/update",
        "/channel-plugins/feishu/enable",
        "/channel-plugins/feishu/disable",
        "/channel-plugins/feishu",
        "/rcoding/:file.apk",
        "/rcoding/:file.ipa",
        "/rcoding/deploy.html",
        "/rcoding/releases/:version.html",
        "/rcoding/releases/latest.html",
        "/importable-threads",
        "/sessions/:id",
        "/sessions/:id/overview",
        "/sessions/:id/summary",
        "/sessions/:id/changes",
        "/sessions/:id/changes/diff",
        "/sessions/:id/turns/:turnId/file-undo",
        "/sessions/:id/events",
        "/sessions/:id/timeline",
        "/sessions/:id/content/:contentRef",
        "/sessions/:id/content/:contentRef/download",
        "/sessions/:id/subagents/:threadId/events",
        "/sessions/:id/workbench",
        "/sessions/:id/images",
        "/sessions/:id/attachments",
        "/sessions/:id/turns",
        "/sessions/:id/fork",
        "/sessions/:id/branch",
        "/sessions/:id/runtime-config",
        "/sessions/:id/memory-mode",
        "/sessions/:id/hide",
        "/sessions/:id/unhide",
        "/sessions/:id/approvals",
        "/sessions/:id/approvals/:approvalId/resolve",
        "/sessions/:id/input-requests",
        "/sessions/:id/input-requests/:requestId/resolve",
        "/filesystem/roots",
        "/filesystem/list",
        "/filesystem/workspace/list",
        "/filesystem/workspace/search",
        "/filesystem/workspace/git-status",
        "/filesystem/workspace/git-history",
        "/filesystem/read",
        "/protocol",
      ],
      websocketPath: "/ws",
      consoleWebsocketPath: "/console-ws",
      supportedEvents: [
        "gateway-ready",
        "session-started",
        "session-user-input",
        "session-status",
        "session-output",
        "session-subagent-output",
        "session-generated-image",
        "session-memory-citation",
        "schedule-draft",
        "schedule-draft-updated",
        "schedule-run-result",
        "approval-requested",
        "approval-resolved",
        "input-requested",
        "input-resolved",
        "session-finished",
        "error",
      ],
    });
    return;
  }

  writeJson(res, 404, { error: "not_found" });
}, (error, req) => {
  // 只记录路径，不输出查询参数、认证信息或请求正文。
  console.error("[http-request] 请求处理异常", req.method, req.url?.split("?")[0],
    error instanceof Error ? error.name : "UnknownError");
}));

attachGatewayWebSocketServer(server, config, sessionManager);
attachConsoleWebSocketServer(
  server,
  config,
  sessionManager,
  (request) => buildConsoleDashboardSnapshot(
    `http://127.0.0.1:${config.port}`,
    request,
  ),
  {
    getSessionsByIds: (sessionIds) => {
      const sessionsById = new Map(
        sessionManager.listSessions().map((session) => [session.id, session]),
      );
      return sessionIds
        .map((sessionId) => sessionsById.get(sessionId))
        .filter((session) => session !== undefined);
    },
  },
);

function stopScheduleBackgroundWorkers(): void {
  usageReportScheduler.stop();
  scheduleEngine.stop();
  notificationOutboxWorker.stop();
  ilinkManagedWorker.stop();
}

function detachTerminationSignalHandlers(): void {
  process.removeListener("SIGINT", handleSigint);
  process.removeListener("SIGTERM", handleSigterm);
}

const forwardTerminationSignal = createGracefulSignalForwarder({
  detach: detachTerminationSignalHandlers,
  beforeForward: createGatewayShutdownTask({
    stopRelay: () => relayController.shutdown(),
    stopBackgroundWorkers: stopScheduleBackgroundWorkers,
    stopChannelPlugins: () => channelPluginManager.stop(),
    flushSessions: async () => {
      // 空闲待命的 claude 进程不会自行退出，先关掉，避免 Gateway 退出后遗留孤儿进程。
      claudeCodeClient.closeWarmSessions();
      antigravityAccountService.shutdown();
      await antigravityClient.shutdown();
      await devecoCodeClient.shutdown();
      await sessionManager.stopSessionReconciliation();
      await Promise.all([
        persistence.flushSessions(),
        persistence.flushUsageSnapshots(),
        sessionManager.flushAgentPersistence(),
        sessionInsightService.flush(),
        appServerClient.stop(),
      ]);
      await gatewayMemory.close();
      await turnFileUndo.flush();
    },
  }),
  onError: (error) => {
    console.error(
      "[gateway] 退出前会话持久化失败:",
      error instanceof Error ? error.message : String(error),
    );
  },
  forward: (signal) => process.kill(process.pid, signal),
});

function handleSigint(): void {
  forwardTerminationSignal("SIGINT");
}

function handleSigterm(): void {
  forwardTerminationSignal("SIGTERM");
}

process.once("SIGINT", handleSigint);
process.once("SIGTERM", handleSigterm);

server.listen(config.port, config.host, () => {
  sessionManager.startSessionReconciliation();
  // Relay 只能在本地 HTTP 服务已监听后接入，避免公网请求转发到尚未就绪的 Gateway。
  void relayController.activateAfterGatewayListen();
  usageReportScheduler.start();
  scheduleEngine.start();
  notificationOutboxWorker.start();
  ilinkManagedWorker.start();
  void channelPluginManager.startInstalled().catch((error) => {
    console.warn(
      "[gateway] 渠道插件启动失败:",
      error instanceof Error ? error.message : String(error),
    );
  });
  printStartupBanner({
    envPath: resolveGatewayStartupEnvPath(process.env, { existsSync }),
    dataDirectoryPath,
    appReleaseDirectoryPath,
    updateManifestFilePath,
  });
  void modelDiscovery.modelOptions()
    .catch(() => console.warn("[model-discovery] 启动模型能力刷新失败"));
  // 只刷新过期元数据，不创建推理请求；定时器不阻止正常进程退出。
  const modelDiscoveryTimer = setInterval(() => {
    void modelDiscovery.modelOptions()
      .catch(() => console.warn("[model-discovery] 定时模型能力刷新失败"));
  }, 60_000);
  modelDiscoveryTimer.unref();
  // 旧历史迁移在端口监听后启动，避免大文件处理拖慢 Gateway 可用时间。
  persistence.startSessionHistoryMigration();
  void persistence.runEventHistoryRetentionMaintenance().then((result) => {
    if (!result) {
      return;
    }
    console.info(
      `[event-history] 已扫描 ${result.fileCount} 个归档段，`
      + `共 ${result.totalBytes} 字节，候选 ${result.candidates.length} 个/`
      + `${result.candidateBytes} 字节，`
      + (result.executed
        ? `已删除 ${result.deletedFileCount} 个/${result.deletedBytes} 字节`
        : "当前为 dry-run，未删除文件"),
    );
  }).catch((error: unknown) => {
    console.warn(
      "[event-history] 归档保留审计失败:",
      error instanceof Error ? error.message : String(error),
    );
  });
});
