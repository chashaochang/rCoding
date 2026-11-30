const MAX_AGENT_PRESETS = 64;
const MAX_AGENT_PRESET_ID_CHARS = 160;
const MAX_AGENT_PRESET_NAME_CHARS = 200;
const MAX_AGENT_PRESET_DESCRIPTION_CHARS = 800;
const MAX_AGENT_PRESET_ERROR_CHARS = 500;

export interface DeepSeekHarnessAgentPresetOption {
  id: string;
  name: string;
  description?: string;
  trust: "system" | "user";
  isDefault: boolean;
  broken?: string;
}

export interface DeepSeekHarnessAgentPresetCatalog {
  presets: DeepSeekHarnessAgentPresetOption[];
  authorable: boolean;
}

/**
 * 把 Harness RPC 响应收敛为 Console 可公开消费的元数据，避免把运行时配置或
 * Preset 内部文档带回客户端。条目数和文本长度均有上限，防止异常服务端放大响应。
 */
export function normalizeDeepSeekHarnessAgentPresetCatalog(
  value: unknown,
): DeepSeekHarnessAgentPresetCatalog {
  const record = asRecord(value);
  const source = Array.isArray(record?.presets) ? record.presets : [];
  const presets: DeepSeekHarnessAgentPresetOption[] = [];

  for (const item of source) {
    if (presets.length >= MAX_AGENT_PRESETS) break;
    const entry = asRecord(item);
    const id = boundedString(entry?.id, MAX_AGENT_PRESET_ID_CHARS);
    if (!id || id.includes("\0")) continue;
    const name = boundedString(entry?.name, MAX_AGENT_PRESET_NAME_CHARS) ?? id;
    const description = boundedString(
      entry?.description,
      MAX_AGENT_PRESET_DESCRIPTION_CHARS,
    );
    const broken = normalizeBrokenReason(entry?.broken);
    presets.push({
      id,
      name,
      ...(description ? { description } : {}),
      trust: entry?.trust === "user" ? "user" : "system",
      isDefault: entry?.isDefault === true,
      ...(broken ? { broken } : {}),
    });
  }

  return {
    presets,
    authorable: record?.authorable === true,
  };
}

export function cloneDeepSeekHarnessAgentPresetCatalog(
  catalog: DeepSeekHarnessAgentPresetCatalog,
): DeepSeekHarnessAgentPresetCatalog {
  return {
    presets: catalog.presets.map((preset) => ({ ...preset })),
    authorable: catalog.authorable,
  };
}

function normalizeBrokenReason(value: unknown): string | undefined {
  if (typeof value === "string") {
    return boundedString(value, MAX_AGENT_PRESET_ERROR_CHARS);
  }
  const record = asRecord(value);
  return boundedString(record?.message, MAX_AGENT_PRESET_ERROR_CHARS)
    ?? boundedString(record?.reason, MAX_AGENT_PRESET_ERROR_CHARS);
}

function boundedString(value: unknown, maxChars: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  if (!normalized || normalized.length > maxChars) return undefined;
  return normalized;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}
