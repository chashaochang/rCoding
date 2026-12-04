export interface DeepSeekHarnessTokenBlock {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalTokens: number;
  reasoningOutputTokens: number;
}

/**
 * 将 Harness 的独立缓存桶转换为 rCoding 统一 TokenBlock。
 *
 * Harness 的 inputTokens 不包含缓存读写，因此统一输入量需要把三个输入桶相加；
 * reasoningTokens 是 outputTokens 的细分项，不再次加入 totalTokens，避免重复计数。
 */
export function normalizeDeepSeekHarnessUsage(
  value: unknown,
): DeepSeekHarnessTokenBlock | undefined {
  const usage = asRecord(value);
  if (!usage) return undefined;

  const inputTokens = readTokenCount(usage.inputTokens);
  const outputTokens = readTokenCount(usage.outputTokens);
  const cacheReadTokens = readOptionalTokenCount(usage.cacheReadTokens);
  const cacheWriteTokens = readOptionalTokenCount(usage.cacheWriteTokens);
  const reasoningTokens = readOptionalTokenCount(usage.reasoningTokens);
  if (
    inputTokens === undefined
    || outputTokens === undefined
    || cacheReadTokens === undefined
    || cacheWriteTokens === undefined
    || reasoningTokens === undefined
  ) {
    return undefined;
  }

  const normalizedInputTokens = safeTokenSum([
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens,
  ]);
  if (normalizedInputTokens === undefined) return undefined;
  const totalTokens = safeTokenSum([normalizedInputTokens, outputTokens]);
  if (totalTokens === undefined || totalTokens === 0) return undefined;

  return {
    inputTokens: normalizedInputTokens,
    cachedInputTokens: cacheReadTokens,
    outputTokens,
    totalTokens,
    reasoningOutputTokens: reasoningTokens,
  };
}

/** 使用 Harness 的 turn + step 作为同一步流式与终态 usage 的去重坐标。 */
export function deepSeekHarnessUsageCoordinate(
  turn: unknown,
  step: unknown,
): string | undefined {
  const turnId = eventCoordinate(turn);
  const stepId = eventCoordinate(step);
  return turnId && stepId ? `${turnId}:${stepId}` : undefined;
}

function eventCoordinate(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return String(value);
  }
  if (typeof value === "string" && value.trim()) {
    return value.trim().slice(0, 80);
  }
  const objectId = asRecord(value)?.id;
  return typeof objectId === "string" && objectId.trim()
    ? objectId.trim().slice(0, 80)
    : undefined;
}

function readOptionalTokenCount(value: unknown): number | undefined {
  return value === undefined ? 0 : readTokenCount(value);
}

function readTokenCount(value: unknown): number | undefined {
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && value >= 0
    ? value
    : undefined;
}

function safeTokenSum(values: number[]): number | undefined {
  let total = 0;
  for (const value of values) {
    total += value;
    if (!Number.isSafeInteger(total)) return undefined;
  }
  return total;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}
