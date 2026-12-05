import { createHash } from "node:crypto";

const MANAGED_BLOCK_START = "# >>> rcoding managed provider";
const MANAGED_BLOCK_END = "# <<< rcoding managed provider";
const MODEL_PROVIDER_KEY_PATTERN = /^\s*model_provider\s*=/;
const MODEL_CATALOG_KEY_PATTERN = /^\s*model_catalog_json\s*=/;
const UPDATE_PLAN_TOOL_SECTION = "tools.update_plan";
const UPDATE_PLAN_ENABLED_KEY_PATTERN = /^\s*enabled\s*=/;

export type CodexProviderModelsSource = "manual" | "remote";

export interface StoredCodexProviderConfig {
  providerName: string;
  displayName: string;
  baseUrl: string;
  apiKey?: string;
  models: string[];
  modelsSource: CodexProviderModelsSource;
  updatedAt: string;
}

export interface CodexProviderConfigSummary {
  providerName: string;
  displayName: string;
  baseUrl: string;
  hasApiKey: boolean;
  models: string[];
  modelsSource: CodexProviderModelsSource;
  updatedAt: string;
}

export interface CodexProviderConfigInput {
  providerName?: unknown;
  displayName?: unknown;
  baseUrl?: unknown;
  apiKey?: unknown;
  clearApiKey?: unknown;
  models?: unknown;
  modelsSource?: unknown;
}

export interface NormalizedCodexProviderConfigInput {
  providerName: string;
  displayName: string;
  baseUrl: string;
  apiKey?: string;
  clearApiKey: boolean;
  models: string[];
  modelsSource: CodexProviderModelsSource;
}

export interface CodexProviderTomlBinding {
  config: StoredCodexProviderConfig;
  envKey?: string;
  requiresOpenAiAuth?: boolean;
}

export function codexProviderApiKeyEnvName(providerId: string): string {
  const digest = createHash("sha256")
    .update(providerId.trim())
    .digest("hex")
    .slice(0, 16)
    .toUpperCase();
  return `RCODING_CODEX_PROVIDER_${digest}_API_KEY`;
}

export function buildCodexProviderConfigSummary(
  config: StoredCodexProviderConfig,
): CodexProviderConfigSummary {
  return {
    providerName: config.providerName,
    displayName: config.displayName,
    baseUrl: config.baseUrl,
    hasApiKey: Boolean(config.apiKey?.trim()),
    models: [...config.models],
    modelsSource: config.modelsSource,
    updatedAt: config.updatedAt,
  };
}

export function normalizeCodexProviderConfigInput(
  input: CodexProviderConfigInput,
): NormalizedCodexProviderConfigInput {
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  const displayName = normalizeDisplayName(input.displayName ?? input.providerName);
  const providerName = normalizeProviderName(input.providerName ?? displayName);
  const apiKey = typeof input.apiKey === "string" && input.apiKey.trim().length > 0
    ? input.apiKey.trim()
    : undefined;
  const models = normalizeModels(input.models);
  const modelsSource = input.modelsSource === "remote" ? "remote" : "manual";

  return {
    providerName,
    displayName,
    baseUrl,
    apiKey,
    clearApiKey: input.clearApiKey === true,
    models,
    modelsSource,
  };
}

export function parseOpenAiCompatibleModelsPayload(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") {
    return [];
  }

  const data = (payload as Record<string, unknown>).data;
  if (!Array.isArray(data)) {
    return [];
  }

  return normalizeModels(
    data.map((item) => {
      if (!item || typeof item !== "object") {
        return "";
      }
      return (item as Record<string, unknown>).id;
    }),
  );
}

export function buildProviderModelsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/models")) {
    return trimmed;
  }
  return `${trimmed}/models`;
}

export function renderCodexProviderTomlPatch(
  config: StoredCodexProviderConfig,
): string {
  const providerName = normalizeProviderName(config.providerName);
  const providerSection = renderCodexProviderSection(config, providerName);
  return [
    `model_provider = ${tomlString(providerName)}`,
    "",
    providerSection,
  ].join("\n");
}

export function applyCodexProviderConfigToToml(
  existingToml: string,
  config: StoredCodexProviderConfig,
): string {
  const providerName = normalizeProviderName(config.providerName);
  const targetSection = `model_providers.${providerName}`;
  const providerSection = renderCodexProviderSection(config, providerName);
  const lines = stripManagedProviderBlock(existingToml).split(/\r?\n/);
  const output: string[] = [];
  let currentSection = "";
  let rootProviderWritten = false;
  let providerSectionWritten = false;
  let skippingTargetProviderSection = false;

  for (const line of lines) {
    const sectionName = parseTomlSectionName(line);

    if (sectionName !== undefined) {
      if (!rootProviderWritten) {
        appendRootModelProvider(output, providerName);
        rootProviderWritten = true;
      }

      currentSection = sectionName;
      skippingTargetProviderSection = isTargetProviderSection(
        sectionName,
        targetSection,
      );

      if (skippingTargetProviderSection) {
        if (!providerSectionWritten) {
          appendSection(output, providerSection);
          providerSectionWritten = true;
        }
        continue;
      }
    }

    if (skippingTargetProviderSection) {
      continue;
    }

    if (currentSection === "" && MODEL_PROVIDER_KEY_PATTERN.test(line)) {
      if (!rootProviderWritten) {
        output.push(`model_provider = ${tomlString(providerName)}`);
        rootProviderWritten = true;
      }
      continue;
    }

    output.push(line);
  }

  if (!rootProviderWritten) {
    appendRootModelProvider(output, providerName);
  }

  if (!providerSectionWritten) {
    appendSection(output, providerSection);
  }

  return `${trimTrailingBlankLines(output).join("\n")}\n`;
}

export function applyCodexProviderConfigsToToml(
  existingToml: string,
  bindings: CodexProviderTomlBinding[],
  defaultProviderName: string,
  previousManagedProviderNames: string[] = [],
  preserveIdentifiers = false,
): string {
  if (bindings.length === 0) {
    return existingToml;
  }

  const identifier = (name: string) => preserveIdentifiers && /^[a-zA-Z0-9_-]{1,48}$/.test(name) ? name : normalizeProviderName(name);
  const normalizedDefaultProvider = identifier(defaultProviderName);
  const normalizedBindings = bindings.map((binding) => ({
    ...binding,
    providerName: identifier(binding.config.providerName),
  }));
  const targetProviderNames = new Set([
    ...normalizedBindings.map((binding) => binding.providerName),
    ...previousManagedProviderNames.map(normalizeProviderName),
  ]);
  const targetSections = [...targetProviderNames].map(
    (providerName) => `model_providers.${providerName}`,
  );
  const lines = stripManagedProviderBlock(existingToml).split(/\r?\n/);
  const output: string[] = [];
  let currentSection = "";
  let rootProviderWritten = false;
  let skippingManagedSection = false;

  for (const line of lines) {
    const sectionName = parseTomlSectionName(line);
    if (sectionName !== undefined) {
      if (!rootProviderWritten) {
        appendRootModelProvider(output, normalizedDefaultProvider);
        rootProviderWritten = true;
      }
      currentSection = sectionName;
      skippingManagedSection = targetSections.some(
        (targetSection) => isTargetProviderSection(sectionName, targetSection),
      );
    }

    if (skippingManagedSection) {
      continue;
    }
    if (currentSection === "" && MODEL_PROVIDER_KEY_PATTERN.test(line)) {
      if (!rootProviderWritten) {
        output.push(
          `model_provider = ${tomlString(normalizedDefaultProvider)}`,
        );
        rootProviderWritten = true;
      }
      continue;
    }
    output.push(line);
  }

  if (!rootProviderWritten) {
    appendRootModelProvider(output, normalizedDefaultProvider);
  }
  appendBlankLineIfNeeded(output);
  output.push(MANAGED_BLOCK_START);
  for (const binding of normalizedBindings) {
    appendSection(
      output,
      renderCodexProviderSection(binding.config, binding.providerName, {
        envKey: binding.envKey,
        requiresOpenAiAuth: binding.requiresOpenAiAuth,
      }),
    );
  }
  appendBlankLineIfNeeded(output);
  output.push(MANAGED_BLOCK_END);
  return `${trimTrailingBlankLines(output).join("\n")}\n`;
}

export function removeManagedCodexProviderConfigsFromToml(
  existingToml: string,
  providerNames: string[],
): string {
  const normalizedNames = new Set(
    providerNames.map(normalizeProviderName).filter(Boolean),
  );
  const targetSections = [...normalizedNames].map(
    (providerName) => `model_providers.${providerName}`,
  );
  const lines = stripManagedProviderBlock(existingToml).split(/\r?\n/);
  const output: string[] = [];
  let currentSection = "";
  let skippingManagedSection = false;
  for (const line of lines) {
    const sectionName = parseTomlSectionName(line);
    if (sectionName !== undefined) {
      currentSection = sectionName;
      skippingManagedSection = targetSections.some(
        (targetSection) => isTargetProviderSection(sectionName, targetSection),
      );
    }
    if (skippingManagedSection) {
      continue;
    }
    if (currentSection === "" && MODEL_PROVIDER_KEY_PATTERN.test(line)) {
      const currentProvider = line.match(
        /^\s*model_provider\s*=\s*["']([^"']+)["']/,
      )?.[1];
      if (currentProvider && normalizedNames.has(normalizeProviderName(currentProvider))) {
        continue;
      }
    }
    output.push(line);
  }
  return `${trimTrailingBlankLines(output).join("\n")}\n`;
}

export function applyCodexModelCatalogPathToToml(
  existingToml: string,
  modelCatalogPath: string,
): string {
  const lines = existingToml.split(/\r?\n/);
  const output: string[] = [];
  let currentSection = "";
  let catalogPathWritten = false;

  for (const line of lines) {
    const sectionName = parseTomlSectionName(line);
    if (sectionName !== undefined) {
      if (!catalogPathWritten) {
        appendRootModelCatalogPath(output, modelCatalogPath);
        catalogPathWritten = true;
      }
      currentSection = sectionName;
    }

    if (currentSection === "" && MODEL_CATALOG_KEY_PATTERN.test(line)) {
      if (!catalogPathWritten) {
        output.push(`model_catalog_json = ${tomlString(modelCatalogPath)}`);
        catalogPathWritten = true;
      }
      continue;
    }

    output.push(line);
  }

  if (!catalogPathWritten) {
    appendRootModelCatalogPath(output, modelCatalogPath);
  }

  return `${trimTrailingBlankLines(output).join("\n")}\n`;
}

export function removeManagedCodexModelCatalogPathFromToml(
  existingToml: string,
  modelCatalogPath: string,
): string {
  const managedLine = `model_catalog_json = ${tomlString(modelCatalogPath)}`;
  const lines = existingToml.split(/\r?\n/);
  const output: string[] = [];
  let currentSection = "";

  for (const line of lines) {
    const sectionName = parseTomlSectionName(line);
    if (sectionName !== undefined) {
      currentSection = sectionName;
    }
    if (currentSection === "" && line.trim() === managedLine) {
      continue;
    }
    output.push(line);
  }

  return `${trimTrailingBlankLines(output).join("\n")}\n`;
}

export function applyCodexUpdatePlanToolConfigToToml(
  existingToml: string,
): string {
  const lines = existingToml.split(/\r?\n/);
  const output: string[] = [];
  let currentSection = "";
  let updatePlanSectionFound = false;

  for (const line of lines) {
    const sectionName = parseTomlSectionName(line);
    if (sectionName !== undefined) {
      currentSection = sectionName;
      if (sectionName === UPDATE_PLAN_TOOL_SECTION) {
        updatePlanSectionFound = true;
        output.push(line);
        // Codex 0.152.0 起默认关闭该工具，必须显式启用才能产生原生计划事件。
        output.push("enabled = true");
        continue;
      }
    }

    if (
      currentSection === UPDATE_PLAN_TOOL_SECTION
      && UPDATE_PLAN_ENABLED_KEY_PATTERN.test(line)
    ) {
      continue;
    }
    output.push(line);
  }

  if (!updatePlanSectionFound) {
    appendBlankLineIfNeeded(output);
    output.push(`[${UPDATE_PLAN_TOOL_SECTION}]`, "enabled = true");
  }

  return `${trimTrailingBlankLines(output).join("\n")}\n`;
}

function renderCodexProviderSection(
  config: StoredCodexProviderConfig,
  providerName: string,
  auth: { envKey?: string; requiresOpenAiAuth?: boolean } = {},
): string {
  const lines = [
    `[model_providers.${providerName}]`,
    `name = ${tomlString(config.displayName || providerName)}`,
    `base_url = ${tomlString(config.baseUrl)}`,
  ];

  // 有 API key 时交给 Codex auth.json 的 OPENAI_API_KEY 读取，避免依赖进程环境变量。
  if (config.apiKey?.trim() && auth.envKey) {
    lines.push(`env_key = ${tomlString(auth.envKey)}`);
  } else if (
    config.apiKey?.trim()
    && (auth.requiresOpenAiAuth ?? true)
  ) {
    lines.push("requires_openai_auth = true");
  }

  return lines.join("\n");
}

function appendRootModelProvider(output: string[], providerName: string): void {
  appendBlankLineIfNeeded(output);
  output.push(`model_provider = ${tomlString(providerName)}`);
}

function appendRootModelCatalogPath(output: string[], modelCatalogPath: string): void {
  appendBlankLineIfNeeded(output);
  output.push(`model_catalog_json = ${tomlString(modelCatalogPath)}`);
}

function appendSection(output: string[], section: string): void {
  appendBlankLineIfNeeded(output);
  output.push(...section.split("\n"));
}

function appendBlankLineIfNeeded(output: string[]): void {
  const lastLine = output.at(-1);
  if (lastLine !== undefined && lastLine.trim().length > 0) {
    output.push("");
  }
}

function trimTrailingBlankLines(lines: string[]): string[] {
  const trimmed = [...lines];
  while (trimmed.length > 0 && trimmed.at(-1)?.trim() === "") {
    trimmed.pop();
  }
  return trimmed;
}

function parseTomlSectionName(line: string): string | undefined {
  // Skill/插件使用数组表；不识别双括号会把后续 enabled 误当成上一节的受管字段。
  const arrayTable = line.match(/^\s*\[\[([^\]]+)\]\]\s*(?:#.*)?$/);
  if (arrayTable) return arrayTable[1].trim();
  const match = line.match(/^\s*\[([^\]]+)\]\s*(?:#.*)?$/);
  return match?.[1]?.trim();
}

function isTargetProviderSection(
  sectionName: string,
  targetSection: string,
): boolean {
  return (
    sectionName === targetSection ||
    sectionName.startsWith(`${targetSection}.`)
  );
}

/**
 * 移除受管块标记和块内 Gateway 自己写的 `[model_providers.*]` 段。
 *
 * 受管块位于文件末尾，Codex 新增 MCP、projects、features 等配置时会直接追加到
 * 文件尾部而落进块内。整块删除会在下次重写（如 Gateway 重启）时丢掉这些用户配置，
 * 所以块内其他段原样保留在块外。
 */
function stripManagedProviderBlock(input: string): string {
  let output = input;
  for (;;) {
    const start = output.indexOf(MANAGED_BLOCK_START);
    const end = output.indexOf(MANAGED_BLOCK_END, start);
    if (start < 0 || end < start) {
      return output;
    }
    const afterEnd = end + MANAGED_BLOCK_END.length;
    const inner = output.slice(start + MANAGED_BLOCK_START.length, end);
    output = `${output.slice(0, start)}${keepUserSections(inner)}${output.slice(afterEnd)}`;
  }
}

function keepUserSections(block: string): string {
  const kept: string[] = [];
  let inProviderSection = false;
  let inSection = false;
  for (const line of block.split(/\r?\n/)) {
    const sectionName = parseTomlSectionName(line);
    if (sectionName !== undefined) {
      inSection = true;
      inProviderSection = isTargetProviderSection(sectionName, "model_providers");
    }
    // 块开头到第一个段之间只有 Gateway 写的空行，不保留。
    if (!inSection || inProviderSection) continue;
    kept.push(line);
  }
  const text = trimTrailingBlankLines(kept).join("\n").trim();
  return text ? `\n${text}\n` : "";
}

function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("missing_provider_base_url");
  }

  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("invalid_provider_base_url");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("unsupported_provider_base_url");
  }

  return value.trim().replace(/\/+$/, "");
}

function normalizeDisplayName(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return "rCoding App Provider";
  }

  return value.trim().slice(0, 80);
}

function normalizeProviderName(value: unknown): string {
  const source = typeof value === "string" ? value : "";
  const normalized = source
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);

  return normalized || "rcoding_app";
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
    const model = typeof item === "string" ? item.trim() : "";
    if (!model || seen.has(model)) {
      continue;
    }
    seen.add(model);
    models.push(model);
  }

  return models;
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}
