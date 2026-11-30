import type { AgentSafeValue } from "./agent-runtime-event.js";

const DEFAULT_MAX_DEPTH = 6;
const DEFAULT_MAX_ARRAY_ITEMS = 100;
const DEFAULT_MAX_OBJECT_FIELDS = 80;
const DEFAULT_MAX_STRING_BYTES = 64 * 1024;
const SENSITIVE_KEY_PATTERN = /(?:api[_-]?key|auth(?:orization)?|cookie|password|passwd|secret|token|environment|(?:^|[_-])env(?:$|[_-])|thinking[_-]?signature)/i;

export interface AgentRuntimeSanitizeOptions {
  maxDepth?: number;
  maxArrayItems?: number;
  maxObjectFields?: number;
  maxStringBytes?: number;
}

export interface TruncatedUtf8Text {
  text: string;
  totalBytes: number;
  retainedBytes: number;
  omittedBytes: number;
  truncated: boolean;
}

export function truncateUtf8Text(
  value: string,
  maxBytes: number,
): TruncatedUtf8Text {
  const safeMaxBytes = Math.max(0, Math.trunc(maxBytes));
  const totalBytes = Buffer.byteLength(value, "utf8");
  if (totalBytes <= safeMaxBytes) {
    return {
      text: value,
      totalBytes,
      retainedBytes: totalBytes,
      omittedBytes: 0,
      truncated: false,
    };
  }

  let retainedBytes = 0;
  let text = "";
  for (const character of value) {
    const characterBytes = Buffer.byteLength(character, "utf8");
    if (retainedBytes + characterBytes > safeMaxBytes) {
      break;
    }
    text += character;
    retainedBytes += characterBytes;
  }

  return {
    text,
    totalBytes,
    retainedBytes,
    omittedBytes: totalBytes - retainedBytes,
    truncated: true,
  };
}

export function sanitizeAgentRuntimeValue(
  value: unknown,
  options: AgentRuntimeSanitizeOptions = {},
): AgentSafeValue {
  const limits = {
    maxDepth: normalizeLimit(options.maxDepth, DEFAULT_MAX_DEPTH),
    maxArrayItems: normalizeLimit(
      options.maxArrayItems,
      DEFAULT_MAX_ARRAY_ITEMS,
    ),
    maxObjectFields: normalizeLimit(
      options.maxObjectFields,
      DEFAULT_MAX_OBJECT_FIELDS,
    ),
    maxStringBytes: normalizeLimit(
      options.maxStringBytes,
      DEFAULT_MAX_STRING_BYTES,
    ),
  };
  return sanitizeValue(value, limits, 0, new WeakSet<object>());
}

function sanitizeValue(
  value: unknown,
  limits: Required<AgentRuntimeSanitizeOptions>,
  depth: number,
  ancestors: WeakSet<object>,
): AgentSafeValue {
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "string") {
    const truncated = truncateUtf8Text(value, limits.maxStringBytes);
    return truncated.truncated
      ? `${truncated.text}\n[已省略 ${truncated.omittedBytes} 字节]`
      : truncated.text;
  }
  if (
    typeof value === "undefined"
    || typeof value === "function"
    || typeof value === "symbol"
  ) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (depth >= limits.maxDepth) {
    return "[已达到结构深度上限]";
  }
  if (ancestors.has(value)) {
    return "[循环引用]";
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const retained = value
        .slice(0, limits.maxArrayItems)
        .map((item) => sanitizeValue(item, limits, depth + 1, ancestors));
      const omitted = value.length - retained.length;
      if (omitted > 0) {
        retained.push(`[已省略 ${omitted} 项]`);
      }
      return retained;
    }

    const entries = Object.entries(value as Record<string, unknown>);
    const retainedEntries = entries.slice(0, limits.maxObjectFields);
    const result: Record<string, AgentSafeValue> = {};
    for (const [key, item] of retainedEntries) {
      result[key] = SENSITIVE_KEY_PATTERN.test(key)
        ? "[已隐藏]"
        : sanitizeValue(item, limits, depth + 1, ancestors);
    }
    const omitted = entries.length - retainedEntries.length;
    if (omitted > 0) {
      result.__truncatedFields = `已省略 ${omitted} 个字段`;
    }
    return result;
  } finally {
    ancestors.delete(value);
  }
}

function normalizeLimit(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.trunc(value));
}

