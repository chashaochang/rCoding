import type { GatewayConfig } from "./config.js";
import type { ClaudeCodeProviderConfig } from "./provider-config.js";

const MAX_CLAUDE_MODELS = 256;
const MAX_CLAUDE_MODEL_LENGTH = 256;
const MAX_CLAUDE_URL_LENGTH = 2048;
const MAX_CLAUDE_API_KEY_LENGTH = 16 * 1024;

export type ClaudeCodePermissionMode = GatewayConfig["claudePermissionMode"];

export interface StoredClaudeCodeConfig {
  enabled: boolean;
  command: string;
  homePath: string;
  baseUrl?: string;
  apiKey?: string;
  defaultModel: string;
  models: string[];
  permissionMode: ClaudeCodePermissionMode;
  autoApprove: boolean;
  updatedAt: string;
}

export interface ClaudeCodeConfigSummary {
  enabled: boolean;
  command: string;
  homePath: string;
  baseUrl: string;
  hasApiKey: boolean;
  defaultModel: string;
  models: string[];
  permissionMode: ClaudeCodePermissionMode;
  autoApprove: boolean;
  updatedAt: string;
}

export interface ClaudeCodeConfigInput {
  enabled?: unknown;
  command?: unknown;
  homePath?: unknown;
  baseUrl?: unknown;
  apiKey?: unknown;
  clearApiKey?: unknown;
  defaultModel?: unknown;
  models?: unknown;
  permissionMode?: unknown;
  autoApprove?: unknown;
}

export interface NormalizedClaudeCodeConfigInput {
  enabled: boolean;
  command: string;
  homePath: string;
  baseUrl?: string;
  apiKey?: string;
  clearApiKey: boolean;
  defaultModel: string;
  models: string[];
  permissionMode: ClaudeCodePermissionMode;
  autoApprove: boolean;
}

export interface ClaudeCodeRuntimeConfig {
  enabled: boolean;
  command: string;
  homePath: string;
  baseUrl?: string;
  apiKey?: string;
  defaultModel: string;
  models: string[];
  permissionMode: ClaudeCodePermissionMode;
  autoApprove: boolean;
}

/** 统一 Provider 配置 → Claude 运行时配置；会话、扩展目录与旧 API 共用。 */
export function claudeRuntimeConfigFromProvider(
  provider: ClaudeCodeProviderConfig,
): ClaudeCodeRuntimeConfig {
  return {
    enabled: provider.enabled,
    command: provider.command,
    homePath: provider.homePath,
    baseUrl: provider.baseUrl,
    apiKey: provider.apiKey,
    defaultModel: provider.defaultModel,
    models: [...provider.models],
    permissionMode: provider.permissionMode,
    autoApprove: provider.autoApprove,
  };
}

export function buildClaudeCodeConfigSummary(
  config: StoredClaudeCodeConfig,
): ClaudeCodeConfigSummary {
  return {
    enabled: config.enabled,
    command: config.command,
    homePath: config.homePath,
    baseUrl: config.baseUrl ?? "",
    hasApiKey: Boolean(config.apiKey?.trim()),
    defaultModel: config.defaultModel,
    models: [...config.models],
    permissionMode: config.permissionMode,
    autoApprove: config.autoApprove,
    updatedAt: config.updatedAt,
  };
}

export function normalizeClaudeCodeConfigInput(
  input: ClaudeCodeConfigInput,
  fallback: ClaudeCodeRuntimeConfig,
): NormalizedClaudeCodeConfigInput {
  const command = normalizeString(input.command, fallback.command, 160);
  const homePath = normalizeString(input.homePath, fallback.homePath, 260);
  const baseUrl =
    input.baseUrl === undefined
      ? fallback.baseUrl
      : normalizeClaudeCodeBaseUrl(input.baseUrl);
  const defaultModel = normalizeString(
    input.defaultModel,
    fallback.defaultModel,
    120,
  );
  const models = normalizeModels(input.models);

  return {
    enabled:
      input.enabled === undefined ? fallback.enabled : input.enabled === true,
    command,
    homePath,
    baseUrl,
    apiKey: normalizeApiKey(input.apiKey),
    clearApiKey: input.clearApiKey === true,
    defaultModel,
    models,
    permissionMode: normalizePermissionMode(
      input.permissionMode,
      fallback.permissionMode,
    ),
    autoApprove:
      input.autoApprove === undefined
        ? fallback.autoApprove
        : input.autoApprove === true,
  };
}

export function buildInitialClaudeCodeConfig(
  config: GatewayConfig,
): StoredClaudeCodeConfig {
  return {
    enabled: config.enableClaudeCode,
    command: config.claudeCommand,
    homePath: config.claudeHomePath,
    defaultModel: config.claudeDefaultModel,
    models: [...config.claudeAvailableModels],
    permissionMode: config.claudePermissionMode,
    autoApprove: config.claudeAutoApprove,
    updatedAt: new Date().toISOString(),
  };
}

export function buildClaudeCodeRuntimeConfig(
  config: GatewayConfig,
  stored: StoredClaudeCodeConfig | undefined,
): ClaudeCodeRuntimeConfig {
  if (stored) {
    return {
      enabled: stored.enabled,
      command: stored.command,
      homePath: stored.homePath,
      baseUrl: normalizeClaudeCodeBaseUrl(stored.baseUrl),
      apiKey: stored.apiKey,
      defaultModel: stored.defaultModel,
      models: [...stored.models],
      permissionMode: stored.permissionMode,
      autoApprove: stored.autoApprove,
    };
  }

  return {
    enabled: config.enableClaudeCode,
    command: config.claudeCommand,
    homePath: config.claudeHomePath,
    defaultModel: config.claudeDefaultModel,
    models: [...config.claudeAvailableModels],
    permissionMode: config.claudePermissionMode,
    autoApprove: config.claudeAutoApprove,
  };
}

function normalizeString(
  value: unknown,
  fallback: string,
  maxLength: number,
): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return fallback;
  }

  return value.trim().slice(0, maxLength);
}

export function normalizeClaudeCodeBaseUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim().length === 0) {
    return undefined;
  }
  if (value.trim().length > MAX_CLAUDE_URL_LENGTH) {
    throw new Error("claude_base_url_too_long");
  }

  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("invalid_claude_base_url");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("unsupported_claude_base_url");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("invalid_claude_base_url");
  }

  // Claude Agent SDK 会自行拼接 `/v1/messages`，配置只保存 Provider 根地址。
  return value
    .trim()
    .replace(/\/+$/, "")
    .replace(/(?:\/v1)+$/i, "")
    .replace(/\/+$/, "");
}

function normalizeModels(value: unknown): string[] {
  const rawModels = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/\r?\n|,/)
      : [];
  const seen = new Set<string>();
  const models: string[] = [];

  for (const item of rawModels) {
    const model = typeof item === "string"
      ? item.trim().slice(0, MAX_CLAUDE_MODEL_LENGTH)
      : "";
    if (!model || seen.has(model)) {
      continue;
    }
    seen.add(model);
    models.push(model);
    if (models.length >= MAX_CLAUDE_MODELS) {
      break;
    }
  }

  return models;
}

function normalizeApiKey(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim().length === 0) {
    return undefined;
  }
  const normalized = value.trim();
  if (normalized.length > MAX_CLAUDE_API_KEY_LENGTH) {
    throw new Error("claude_api_key_too_long");
  }
  return normalized;
}

function normalizePermissionMode(
  value: unknown,
  fallback: ClaudeCodePermissionMode,
): ClaudeCodePermissionMode {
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

  return fallback;
}
