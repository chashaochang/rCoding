import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveCodexCommand, type CodexRuntimeSource } from "./codex-command.js";
import {
  pathApiForPlatform,
  resolveUserHomeDirectory,
  resolveUserScopedPath,
  type UserPathOptions,
} from "./user-paths.js";

export interface GatewayConfig {
  host: string;
  port: number;
  gatewayName: string;
  gatewayVersion: string;
  dataDir: string;
  assistantSessionDataDir: string;
  piAgentRuntimeDir: string;
  codexRuntimeDir?: string;
  claudeRuntimeDir?: string;
  updateManifestFilePath: string;
  appReleaseDirectory: string;
  allowedFilesystemRoots: string[];
  codexCommand: string;
  codexCommandArgs: string[];
  codexCommandDisplay: string;
  codexRuntimeAvailable?: boolean;
  codexRuntimeSource?: CodexRuntimeSource;
  codexDefaultArgs: string[];
  codexAvailableModels: string[];
  codexConfigPath: string;
  codexAppServerPort: number;
  codexAppServerStartupTimeoutMs: number;
  codexAppServerRequestTimeoutMs?: number;
  enableClaudeCode: boolean;
  claudeCommand: string;
  claudeHomePath: string;
  claudeDefaultModel: string;
  claudeAvailableModels: string[];
  claudePermissionMode: "default" | "acceptEdits" | "bypassPermissions" | "plan" | "dontAsk" | "auto";
  claudeAutoApprove: boolean;
  /** 轮次结束后最多保留多少个空闲 Claude 进程供下一轮直接复用；0 表示关闭常驻。 */
  claudeWarmSessionMax?: number;
  /** 空闲 Claude 进程的保留时长（毫秒），超时后关闭输入让进程退出。 */
  claudeWarmSessionIdleMs?: number;
  authUsername: string;
  authPassword: string;
  authPasswordGenerated: boolean;
  authToken: string;
  authTokenGenerated: boolean;
  updateManifestUrl: string;
  scheduleInternalUrl: string;
  relayServiceUrl?: string;
  relay?: GatewayRelayConfig;
  /** GATEWAY_USAGE_REPORT=off/false/0 时强制关闭匿名使用统计。 */
  usageReportDisabled?: boolean;
  eventHistoryRetention: {
    retentionDays: number;
    maxBackupBytes: number;
    maxBackupBytesPerSession: number;
    scanIntervalMs: number;
    dryRun: boolean;
  };
}

export interface GatewayRelayConfig {
  url: string;
  gatewayId: string;
  gatewayToken: string;
  publicBaseUrl: string;
}

function parseListEnv(value: string | undefined, fallback: string[]): string[] {
  if (!value) {
    return fallback;
  }

  return value
    .split(/\s+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parsePositiveIntegerEnv(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

function parseNonNegativeIntegerEnv(
  value: string | undefined,
  fallback: number,
): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

const defaultClaudeAvailableModels = [
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-fable-5-1",
  "claude-fable-5",
  "claude-opus-4-8",
  "claude-opus-4-7",
  "claude-opus-4-6",
  "claude-sonnet-4-6",
];

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let cachedPackageVersion: string | undefined;

function defaultGatewayDataDirectory(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  existsSync: (candidate: string) => boolean,
): string {
  // 仓库脚本长期使用 services/gateway/data，优先沿用可避免升级后看不到旧会话。
  const repositoryDataDirectory = repositoryPath("services", "gateway", "data");
  if (existsSync(repositoryDataDirectory)) {
    return repositoryDataDirectory;
  }

  if (platform === "win32") {
    return path.join(env.ProgramData ?? "C:\\ProgramData", "rCodex", "Gateway", "data");
  }

  return path.join(
    resolveUserHomeDirectory(env, { platform }),
    ".rcodex",
    "gateway",
    "data",
  );
}

function repositoryPath(...segments: string[]): string {
  return path.resolve(packageRoot, "..", "..", ...segments);
}

function defaultUpdateManifestFilePath(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  existsSync: (candidate: string) => boolean,
): string {
  const repositoryManifestPath = repositoryPath("deploy", "version", "version.json");
  if (existsSync(repositoryManifestPath)) {
    return repositoryManifestPath;
  }

  return path.join(
    defaultGatewayDataDirectory(env, platform, existsSync),
    "version.json",
  );
}

function defaultAppReleaseDirectory(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  existsSync: (candidate: string) => boolean,
): string {
  const repositoryReleaseDirectory = repositoryPath(
    "apps",
    "mobile",
    "build",
    "app",
    "outputs",
    "flutter-apk",
  );
  if (existsSync(repositoryReleaseDirectory)) {
    return repositoryReleaseDirectory;
  }

  return path.join(
    defaultGatewayDataDirectory(env, platform, existsSync),
    "releases",
  );
}

function readGatewayPackageVersion(): string {
  if (cachedPackageVersion) {
    return cachedPackageVersion;
  }

  try {
    const packageJson = JSON.parse(
      fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"),
    ) as { version?: unknown };
    if (typeof packageJson.version === "string" && packageJson.version.trim()) {
      cachedPackageVersion = packageJson.version.trim();
      return cachedPackageVersion;
    }
  } catch {
    // 版本展示不能影响 Gateway 主链路；极端情况下退回当前源码版本。
  }

  cachedPackageVersion = "1.5.52";

  return cachedPackageVersion;
}

function mergeUniqueLists(...lists: string[][]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (seen.has(item)) {
        continue;
      }
      seen.add(item);
      merged.push(item);
    }
  }
  return merged;
}

// 这里先不引入复杂配置中心，直接从环境变量读取。
// 这样首版更容易在家用 Ubuntu 机器上落地，也方便后续迁移到 systemd 服务。
export interface GatewayConfigLoadOptions extends UserPathOptions {
  existsSync?: (candidate: string) => boolean;
  randomUsername?: () => string;
  randomCredential?: () => string;
}

export function createRandomAdminUsername(): string {
  return `rcoding-${randomBytes(5).toString("hex")}`;
}

export function loadGatewayConfig(
  env: NodeJS.ProcessEnv = process.env,
  options: GatewayConfigLoadOptions = {},
): GatewayConfig {
  const platform = options.platform ?? process.platform;
  const existsSync = options.existsSync ?? fs.existsSync;
  const homeDirectory = resolveUserHomeDirectory(env, options);
  const platformPath = pathApiForPlatform(platform);
  const codexHomePath = resolveUserScopedPath(
    env.CODEX_HOME ?? ".codex",
    homeDirectory,
    platform,
  );
  const codexRuntimeDir = env.GATEWAY_CODEX_RUNTIME_DIR?.trim()
    ? resolveUserScopedPath(
        env.GATEWAY_CODEX_RUNTIME_DIR,
        homeDirectory,
        platform,
      )
    : platformPath.join(
        homeDirectory,
        ".rcodex",
        "gateway",
        "plugins",
        "codex",
      );
  const claudeRuntimeDir = env.GATEWAY_CLAUDE_RUNTIME_DIR?.trim()
    ? resolveUserScopedPath(
        env.GATEWAY_CLAUDE_RUNTIME_DIR,
        homeDirectory,
        platform,
      )
    : platformPath.join(
        homeDirectory,
        ".rcodex",
        "gateway",
        "plugins",
        "claude-code",
      );
  // Codex 为可选按需运行时：优先显式 CODEX_COMMAND，其次托管目录、兼容内置、系统 PATH；未安装时不阻断启动。
  const codexCommand = resolveCodexCommand(env.CODEX_COMMAND, {
    codexRuntimeDir,
    env,
    platform,
  });
  const createRandomCredential =
    options.randomCredential ??
    (() => randomBytes(24).toString("base64url"));
  const createRandomUsername =
    options.randomUsername ?? createRandomAdminUsername;
  const configuredAuthUsername = env.GATEWAY_AUTH_USERNAME?.trim();
  const configuredAuthPassword =
    env.GATEWAY_AUTH_PASSWORD?.trim();
  const configuredAuthToken = env.GATEWAY_AUTH_TOKEN?.trim();
  const configuredClaudeModels = parseListEnv(env.CLAUDE_AVAILABLE_MODELS, []);
  const assistantSessionDataDir = env.GATEWAY_ASSISTANT_DATA_DIR?.trim()
    ? resolveUserScopedPath(
        env.GATEWAY_ASSISTANT_DATA_DIR,
        homeDirectory,
        platform,
      )
    : platformPath.join(
        homeDirectory,
        ".rcodex",
        "gateway",
        "assistant-sessions",
      );
  const piAgentRuntimeDir = env.GATEWAY_PI_AGENT_RUNTIME_DIR?.trim()
    ? resolveUserScopedPath(
        env.GATEWAY_PI_AGENT_RUNTIME_DIR,
        homeDirectory,
        platform,
      )
    : platformPath.join(
        homeDirectory,
        ".rcodex",
        "gateway",
        "plugins",
        "pi-agent",
      );
  const gatewayPort = Number(env.GATEWAY_PORT ?? "8787");
  const parsedScheduleInternalUrl = new URL(
    env.GATEWAY_SCHEDULE_INTERNAL_URL?.trim()
      || `http://127.0.0.1:${gatewayPort}/internal/schedule-tools`,
  );
  if (
    parsedScheduleInternalUrl.protocol !== "http:"
    || !["127.0.0.1", "localhost", "::1"].includes(
      parsedScheduleInternalUrl.hostname.toLowerCase(),
    )
  ) {
    throw new Error("schedule_internal_url_must_be_loopback");
  }
  const relayServiceUrl = parseGatewayRelayServiceUrl(env.GATEWAY_RELAY_URL);
  const relay = parseGatewayRelayConfig(env, relayServiceUrl);
  return {
    host: env.GATEWAY_HOST ?? "0.0.0.0",
    port: gatewayPort,
    gatewayName: env.GATEWAY_NAME ?? "remote-vibecoding-gateway",
    gatewayVersion: readGatewayPackageVersion(),
    dataDir:
      env.GATEWAY_DATA_DIR ??
      defaultGatewayDataDirectory(env, platform, existsSync),
    assistantSessionDataDir,
    piAgentRuntimeDir,
    codexRuntimeDir,
    claudeRuntimeDir,
    updateManifestFilePath:
      env.GATEWAY_UPDATE_MANIFEST_FILE ??
      defaultUpdateManifestFilePath(env, platform, existsSync),
    appReleaseDirectory:
      env.GATEWAY_APP_RELEASE_DIR ??
      defaultAppReleaseDirectory(env, platform, existsSync),
    allowedFilesystemRoots: parseListEnv(env.GATEWAY_ALLOWED_PATHS, ["/data"]).map((item) => item.trim()),
    codexCommand: codexCommand.executable,
    codexCommandArgs: codexCommand.argumentPrefix,
    codexCommandDisplay: codexCommand.displayCommand,
    codexRuntimeAvailable: codexCommand.available,
    codexRuntimeSource: codexCommand.source,
    codexDefaultArgs: parseListEnv(
      env.CODEX_DEFAULT_ARGS,
      ["exec", "--json", "--skip-git-repo-check", "--ignore-rules", "--ephemeral"],
    ),
    codexAvailableModels: parseListEnv(env.CODEX_AVAILABLE_MODELS, ["gpt-5.5", "gpt-5.4-mini"]),
    codexConfigPath:
      env.CODEX_CONFIG_FILE
        ? resolveUserScopedPath(
            env.CODEX_CONFIG_FILE,
            homeDirectory,
            platform,
          )
        : platformPath.join(codexHomePath, "config.toml"),
    codexAppServerPort: Number(env.CODEX_APP_SERVER_PORT ?? "8899"),
    codexAppServerStartupTimeoutMs: parsePositiveIntegerEnv(
      env.CODEX_APP_SERVER_STARTUP_TIMEOUT_MS,
      60_000,
    ),
    codexAppServerRequestTimeoutMs: parsePositiveIntegerEnv(
      env.CODEX_APP_SERVER_REQUEST_TIMEOUT_MS,
      60_000,
    ),
    enableClaudeCode: env.GATEWAY_ENABLE_CLAUDE_CODE === "true",
    claudeCommand: env.CLAUDE_COMMAND ?? "claude",
    claudeHomePath: resolveUserScopedPath(
      env.CLAUDE_HOME ?? ".claude",
      homeDirectory,
      platform,
    ),
    claudeDefaultModel: env.CLAUDE_DEFAULT_MODEL ?? "",
    claudeAvailableModels: mergeUniqueLists(configuredClaudeModels, defaultClaudeAvailableModels),
    claudePermissionMode: parseClaudePermissionMode(env.CLAUDE_PERMISSION_MODE),
    claudeAutoApprove: env.CLAUDE_AUTO_APPROVE === "true",
    // 每个空闲进程约 300MB RSS，默认最多保留 3 个、空闲 10 分钟回收。
    claudeWarmSessionMax: parseNonNegativeIntegerEnv(env.CLAUDE_WARM_SESSION_MAX, 3),
    claudeWarmSessionIdleMs: parsePositiveIntegerEnv(env.CLAUDE_WARM_SESSION_IDLE_MS, 10 * 60 * 1000),
    authUsername: configuredAuthUsername || createRandomUsername(),
    authPassword:
      configuredAuthPassword || createRandomCredential(),
    authPasswordGenerated: !configuredAuthPassword,
    authToken: configuredAuthToken || createRandomCredential(),
    authTokenGenerated: !configuredAuthToken,
    updateManifestUrl:
      env.GATEWAY_UPDATE_MANIFEST_URL ?? "https://dl.rcodex.org/rcodex/version.json",
    scheduleInternalUrl: parsedScheduleInternalUrl.toString(),
    relayServiceUrl,
    relay,
    usageReportDisabled: /^(off|false|0|no|disabled)$/i.test(env.GATEWAY_USAGE_REPORT?.trim() ?? ""),
    eventHistoryRetention: {
      retentionDays: parseNonNegativeIntegerEnv(
        env.GATEWAY_EVENT_HISTORY_RETENTION_DAYS,
        90,
      ),
      maxBackupBytes: parseNonNegativeIntegerEnv(
        env.GATEWAY_EVENT_HISTORY_BACKUP_MAX_BYTES,
        8 * 1_024 * 1_024 * 1_024,
      ),
      maxBackupBytesPerSession: parseNonNegativeIntegerEnv(
        env.GATEWAY_EVENT_HISTORY_BACKUP_MAX_BYTES_PER_SESSION,
        1 * 1_024 * 1_024 * 1_024,
      ),
      scanIntervalMs: parseNonNegativeIntegerEnv(
        env.GATEWAY_EVENT_HISTORY_RETENTION_SCAN_INTERVAL_MS,
        6 * 60 * 60 * 1_000,
      ),
      // 只有显式设为 false 才允许维护任务执行删除。
      dryRun: env.GATEWAY_EVENT_HISTORY_RETENTION_DRY_RUN !== "false",
    },
  };
}

function parseGatewayRelayConfig(
  env: NodeJS.ProcessEnv,
  relayServiceUrl: string | undefined,
): GatewayRelayConfig | undefined {
  const gatewayId = env.GATEWAY_RELAY_GATEWAY_ID?.trim() ?? "";
  const gatewayToken = env.GATEWAY_RELAY_GATEWAY_TOKEN?.trim() ?? "";
  const publicBaseUrl = env.GATEWAY_RELAY_PUBLIC_BASE_URL?.trim() ?? "";
  const values = [gatewayId, gatewayToken, publicBaseUrl];
  if (values.every((value) => !value)) {
    return undefined;
  }
  if (!relayServiceUrl || values.some((value) => !value)) {
    throw new Error("gateway_relay_config_incomplete");
  }
  if (!/^gw-[a-f0-9]{16}$/.test(gatewayId)) {
    throw new Error("gateway_relay_gateway_id_invalid");
  }
  if (gatewayToken.length < 16) {
    throw new Error("gateway_relay_gateway_token_invalid");
  }
  const normalizedPublicBaseUrl = normalizeGatewayRelayPublicBaseUrl(
    publicBaseUrl,
    gatewayId,
  );
  return {
    url: relayServiceUrl,
    gatewayId,
    gatewayToken,
    publicBaseUrl: normalizedPublicBaseUrl,
  };
}

/** 官方 Relay 服务地址；未配置 GATEWAY_RELAY_URL 时自动使用。 */
const DEFAULT_RELAY_SERVICE_URL = "wss://relay.rcodex.org/relay/gateway";

function parseGatewayRelayServiceUrl(value: string | undefined): string | undefined {
  const url = value?.trim();
  return normalizeGatewayRelayUrl(url || DEFAULT_RELAY_SERVICE_URL);
}

export function normalizeGatewayRelayUrl(value: string): string {
  let parsedRelayUrl: URL;
  try {
    parsedRelayUrl = new URL(value);
  } catch {
    throw new Error("gateway_relay_url_invalid");
  }
  const relayIsLoopback = isLoopbackHostname(parsedRelayUrl.hostname);
  if (
    !["ws:", "wss:"].includes(parsedRelayUrl.protocol)
    || (!relayIsLoopback && parsedRelayUrl.protocol !== "wss:")
    || parsedRelayUrl.username
    || parsedRelayUrl.password
    || parsedRelayUrl.search
    || parsedRelayUrl.hash
    || parsedRelayUrl.pathname !== "/relay/gateway"
  ) {
    throw new Error("gateway_relay_url_invalid");
  }
  return parsedRelayUrl.toString();
}

export function normalizeGatewayRelayPublicBaseUrl(
  value: string,
  expectedGatewayId?: string,
): string {
  let parsedPublicBaseUrl: URL;
  try {
    parsedPublicBaseUrl = new URL(value);
  } catch {
    throw new Error("gateway_relay_public_base_url_invalid");
  }
  const publicIsLoopback = isLoopbackHostname(parsedPublicBaseUrl.hostname);
  const gatewayPathMatch = parsedPublicBaseUrl.pathname.match(
    /^\/(gw-[a-f0-9]{16})\/?$/,
  );
  if (
    !["http:", "https:"].includes(parsedPublicBaseUrl.protocol)
    || (!publicIsLoopback && parsedPublicBaseUrl.protocol !== "https:")
    || parsedPublicBaseUrl.username
    || parsedPublicBaseUrl.password
    || parsedPublicBaseUrl.search
    || parsedPublicBaseUrl.hash
    || !gatewayPathMatch
    || (expectedGatewayId && gatewayPathMatch[1] !== expectedGatewayId)
  ) {
    throw new Error("gateway_relay_public_base_url_invalid");
  }
  parsedPublicBaseUrl.pathname = `/${gatewayPathMatch[1]}`;
  return parsedPublicBaseUrl.toString();
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "localhost"
    || normalized === "::1"
    || normalized === "127.0.0.1";
}

function parseClaudePermissionMode(
  value: string | undefined,
): GatewayConfig["claudePermissionMode"] {
  if (
    value === "default" ||
    value === "acceptEdits" ||
    value === "bypassPermissions" ||
    value === "plan" ||
    value === "dontAsk" ||
    value === "auto"
  ) {
    return value;
  }

  return "default";
}
