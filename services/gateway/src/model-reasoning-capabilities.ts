export interface ModelReasoningEffort {
  id: string;
  label: string;
  description?: string;
}

export interface ModelReasoningEvidence {
  status: "supported" | "unsupported" | "unknown";
  efforts: ModelReasoningEffort[];
  defaultEffort?: string;
  source: string;
  observedAt?: string;
}

export interface ModelReasoningCapabilities extends ModelReasoningEvidence {
  // 人工/兼容策略可选不等于上游确认支持，保留原始证据供客户端区分。
  reported?: ModelReasoningEvidence;
}

export function isNativeReasoningEffort(value: unknown): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= 64
    && value === value.trim()
    && !/[\x00-\x1f\x7f]/.test(value);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function text(value: unknown, limit: number): string | undefined {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, limit)
    : undefined;
}

/** 仅解释接口明确披露的能力，不根据型号、参数名称或本地生成目录推测。 */
export function parseModelReasoningCapabilities(
  value: unknown,
  source: string,
  observedAt?: string,
): ModelReasoningCapabilities {
  const model = record(value) ?? {};
  const reasoning = record(model.reasoning);
  const levels = model.supportedReasoningEfforts
    ?? model.supportedEffortLevels
    ?? model.supported_reasoning_levels
    ?? reasoning?.efforts
    ?? reasoning?.supported_efforts;
  const capability: ModelReasoningCapabilities = {
    status: "unknown", efforts: [], source, observedAt,
  };
  if (model.supportsEffort === false) {
    capability.status = "unsupported";
    return capability;
  }
  if (!Array.isArray(levels)) return capability;
  const seen = new Set<string>();
  for (const level of levels.slice(0, 256)) {
    const entry = record(level);
    const id = typeof level === "string" ? level
      : entry?.reasoningEffort ?? entry?.id ?? entry?.effort;
    if (!isNativeReasoningEffort(id) || seen.has(id)) continue;
    seen.add(id);
    capability.efforts.push({
      id,
      label: text(entry?.label ?? entry?.name, 120) ?? id,
      ...(text(entry?.description, 256)
        ? { description: text(entry?.description, 256) }
        : {}),
    });
    if (capability.efforts.length >= 32) break;
  }
  // 有字段但内容损坏不能当作明确不支持。
  capability.status = capability.efforts.length ? "supported"
    : levels.length === 0 ? "unsupported" : "unknown";
  const defaultEffort = model.defaultReasoningEffort
    ?? model.default_reasoning_level
    ?? reasoning?.defaultEffort
    ?? reasoning?.default_effort;
  if (isNativeReasoningEffort(defaultEffort) && seen.has(defaultEffort)) {
    capability.defaultEffort = defaultEffort;
  }
  return capability;
}
