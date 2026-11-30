const EXTENSION_CATEGORY_IDS = new Set([
  "plugins",
  "skills",
  "apps",
  "mcp",
  "hooks",
  "agent-presets",
  "agents",
  "extensions",
  "prompts",
  "status",
]);

const EXTENSION_CATEGORY_MODES = new Set([
  "manage",
  "read",
  "context-required",
  "unavailable",
]);

const EXTENSION_RUNTIME_TYPES = new Set([
  "codex",
  "claude-code",
  "deepseek-harness",
  "pi-agent",
]);

const EXTENSION_AVAILABILITY = new Set([
  "available",
  "disabled",
  "unavailable",
  "isolated",
]);

function textValue(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeCategory(value) {
  if (!value || typeof value !== "object") return null;
  const id = textValue(value.id);
  const mode = textValue(value.mode);
  if (!EXTENSION_CATEGORY_IDS.has(id) || !EXTENSION_CATEGORY_MODES.has(mode)) {
    return null;
  }
  const reason = textValue(value.reason);
  return {
    id,
    label: textValue(value.label) || id,
    mode,
    requiresWorkspace: value.requiresWorkspace === true,
    ...(reason ? { reason } : {}),
  };
}

function normalizeSource(value) {
  if (!value || typeof value !== "object") return null;
  const sourceId = textValue(value.sourceId);
  const runtimeType = textValue(value.runtimeType);
  const availability = textValue(value.availability);
  if (
    !sourceId
    || !EXTENSION_RUNTIME_TYPES.has(runtimeType)
    || !EXTENSION_AVAILABILITY.has(availability)
  ) {
    return null;
  }
  const categories = Array.isArray(value.categories)
    ? value.categories.map(normalizeCategory).filter(Boolean)
    : [];
  const statusMessage = textValue(value.statusMessage);
  // 扩展读写依赖这两个来源字段，丢弃后会误访问默认官方配置。
  const providerId = textValue(value.providerId);
  const providerType = textValue(value.providerType);
  return {
    sourceId,
    ...(providerId ? { providerId } : {}),
    ...(providerType ? { providerType } : {}),
    runtimeType,
    displayName: textValue(value.displayName) || sourceId,
    enabled: value.enabled !== false,
    availability,
    categories,
    ...(statusMessage ? { statusMessage } : {}),
  };
}

export function normalizeExtensionSources(payload) {
  if (!Array.isArray(payload?.sources)) return [];
  const sources = [];
  const seen = new Set();
  for (const value of payload.sources) {
    const source = normalizeSource(value);
    if (!source || seen.has(source.sourceId)) continue;
    seen.add(source.sourceId);
    sources.push(source);
  }
  return sources;
}

export function selectExtensionSourceId(sources, currentSourceId = "") {
  const current = textValue(currentSourceId);
  if (current && sources.some((source) => source.sourceId === current)) {
    return current;
  }
  return sources.find((source) => source.runtimeType === "codex" && source.availability === "available")?.sourceId
    || sources[0]?.sourceId
    || "";
}

export function selectExtensionCategoryId(source, currentCategoryId = "") {
  const current = textValue(currentCategoryId);
  if (current && source?.categories?.some((category) => category.id === current)) {
    return current;
  }
  return source?.categories?.[0]?.id || "";
}

export function extensionCategoryRequiresWorkspace(source, categoryId) {
  return source?.categories?.find((category) => category.id === categoryId)
    ?.requiresWorkspace === true;
}

export function isCodexExtensionSource(source) {
  return source?.runtimeType === "codex";
}

export function extensionRuntimeLabel(runtimeType) {
  if (runtimeType === "claude-code") return "Claude Code";
  if (runtimeType === "deepseek-harness") return "DeepSeek Harness";
  if (runtimeType === "pi-agent") return "PI Agent";
  return "Codex";
}

export function extensionAvailabilityLabel(availability) {
  if (availability === "disabled") return "已停用";
  if (availability === "unavailable") return "暂不可用";
  if (availability === "isolated") return "来源隔离";
  // Claude MCP 连接状态。
  if (availability === "connected") return "已连接";
  if (availability === "failed") return "连接失败";
  if (availability === "needs-auth") return "需要授权";
  if (availability === "pending") return "等待连接";
  return "可用";
}

/** 需处理状态优先；正常、停用、只读和来源隔离不使用告警强度。 */
export function extensionAvailabilityTone(availability) {
  if (availability === "failed") return "risk";
  if (availability === "needs-auth" || availability === "unavailable") return "attention";
  return "muted";
}

export function extensionModeLabel(mode) {
  if (mode === "manage") return "可管理";
  if (mode === "context-required") return "需要上下文";
  if (mode === "unavailable") return "暂不可用";
  return "只读";
}

export function extensionScopeLabel(scope) {
  if (scope === "global") return "全局";
  if (scope === "workspace") return "工作区";
  if (scope === "package") return "安装包";
  if (scope === "deployment") return "部署";
  if (scope === "gateway") return "Gateway";
  if (scope === "builtin") return "内置";
  return "";
}

export function extensionCategoryIcon(categoryId) {
  if (categoryId === "skills" || categoryId === "prompts") return "skill";
  if (categoryId === "apps" || categoryId === "agent-presets" || categoryId === "agents") return "app";
  if (categoryId === "mcp") return "mcp";
  if (categoryId === "hooks") return "hook";
  if (categoryId === "status") return "detail";
  return "plugin";
}

export function runtimeExtensionCacheKey(source, categoryId, workspacePath = "") {
  const workspace = extensionCategoryRequiresWorkspace(source, categoryId)
    ? textValue(workspacePath)
    : "";
  return `${textValue(source?.sourceId)}\0${textValue(categoryId)}\0${workspace}`;
}

export function runtimeExtensionItemView(item = {}, categoryId = "") {
  const meta = [];
  const scope = extensionScopeLabel(item.scope);
  if (scope) meta.push(scope);
  if (textValue(item.revision)) meta.push(`版本 ${textValue(item.revision)}`);
  if (textValue(item.model)) meta.push(`模型 ${textValue(item.model)}`);
  if (textValue(item.pluginName)) meta.push(`插件 ${textValue(item.pluginName)}`);
  if (item.isDefault === true) meta.push("默认");
  if (item.authorable === true) meta.push("可创建");
  if (item.modelInvocable === true) meta.push("模型可调用");
  if (typeof item.enabled === "boolean") {
    meta.push(item.enabled ? "已启用" : "已停用");
  }
  const status = textValue(item.status);
  if (status) meta.push(extensionAvailabilityLabel(status));
  return {
    name: textValue(item.displayName) || textValue(item.name) || "未命名扩展",
    description: textValue(item.description) || "暂无描述",
    visualKind: extensionCategoryIcon(categoryId),
    meta,
  };
}
