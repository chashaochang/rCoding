export const REASONING_PAGE_SIZE = 50;
const VALID_PROTOCOLS = new Set(["codex", "claude-code", "pi-agent", "deepseek-harness", "antigravity", "deveco-code"]);
const COST_FIELDS = ["input", "output", "cacheRead", "cacheWrite"];

export const reasoningModelKey = (item) => `${item.protocol}\0${item.providerConfigId || ""}\0${item.model}`;

export function providerTypeToPolicyProtocol(type) {
  if (type === "openai-compatible" || type === "codex") return "codex";
  if (type === "claude-code" || type === "pi-agent" || type === "deepseek-harness" || type === "antigravity"
    || type === "deveco-code") return type;
  return "codex";
}

export function formatTokenShort(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "";
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1))}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`;
  return String(value);
}

/** 把单条模型能力压缩成紧凑易扫的一行摘要，隐藏单价等低频细节。 */
export function formatCapabilitySummary(entry, translate = (value) => value) {
  const parts = [];
  if (Array.isArray(entry.efforts) && entry.efforts.length) {
    parts.push(`${translate("推理")} ${entry.efforts.length}${translate("档")}${entry.defaultEffort ? ` (${entry.defaultEffort})` : ""}`);
  } else {
    parts.push(translate("关闭推理"));
  }
  const ctx = formatTokenShort(entry.contextWindow);
  if (ctx) parts.push(`${ctx} ${translate("上下文")}`);
  const maxOut = formatTokenShort(entry.maxTokens);
  if (maxOut) parts.push(`${maxOut} ${translate("输出")}`);
  if (Array.isArray(entry.input) && entry.input.includes("image")) parts.push(translate("图片"));
  if (Array.isArray(entry.serviceTiers) && entry.serviceTiers.includes("fast")) parts.push("Fast");
  return parts;
}

export function reasoningPolicyPage(policy, { search = "", protocol = "", providerConfigId = "", page = 0 } = {}) {
  const query = String(search).slice(0, 256).toLowerCase();
  const filtered = policy.models.slice(0, 4096).filter((item) => {
    if (protocol && item.protocol !== protocol) return false;
    if (providerConfigId === "__protocol_only__" && item.providerConfigId) return false;
    if (providerConfigId && providerConfigId !== "__protocol_only__" && item.providerConfigId !== providerConfigId) return false;
    if (!query) return true;
    return item.model.toLowerCase().includes(query)
      || (item.displayName && item.displayName.toLowerCase().includes(query));
  });
  const pages = Math.max(1, Math.ceil(filtered.length / REASONING_PAGE_SIZE));
  const current = Math.min(pages - 1, Math.max(0, Math.floor(Number(page) || 0)));
  return { rows: filtered.slice(current * REASONING_PAGE_SIZE, (current + 1) * REASONING_PAGE_SIZE),
    total: filtered.length, pages, page: current };
}

function validId(value, limit) {
  return typeof value === "string" && value.length > 0 && value.length <= limit
    && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
}

function normalizeEntry(entry) {
  if (!validId(entry.model, 256)) throw new Error("model_name_invalid");
  if (!VALID_PROTOCOLS.has(entry.protocol)) throw new Error("reasoning_protocol_invalid");
  if (entry.providerConfigId !== undefined && !validId(entry.providerConfigId, 128)) {
    throw new Error("provider_scope_invalid");
  }
  if (!Array.isArray(entry.efforts) || entry.efforts.length > 32
    || entry.efforts.some((id) => !validId(id, 64)) || new Set(entry.efforts).size !== entry.efforts.length) {
    throw new Error("reasoning_levels_invalid");
  }
  if (entry.defaultEffort !== undefined && !entry.efforts.includes(entry.defaultEffort)) throw new Error("reasoning_default_invalid");
  const serviceTiers = entry.serviceTiers === undefined ? ["standard"] : entry.serviceTiers;
  if (!Array.isArray(serviceTiers) || serviceTiers[0] !== "standard" || ![1, 2].includes(serviceTiers.length)
    || (serviceTiers.length === 2 && (serviceTiers[1] !== "fast" || entry.protocol !== "codex"))) {
    throw new Error("service_tiers_invalid");
  }

  const normalized = {
    protocol: entry.protocol,
    ...(entry.providerConfigId ? { providerConfigId: entry.providerConfigId } : {}),
    model: entry.model,
    efforts: [...entry.efforts],
    ...(entry.defaultEffort !== undefined ? { defaultEffort: entry.defaultEffort } : {}),
    serviceTiers: [...serviceTiers],
  };

  if (entry.displayName !== undefined) {
    if (!validId(entry.displayName, 160)) throw new Error("display_name_invalid");
    normalized.displayName = entry.displayName;
  }
  if (entry.contextWindow !== undefined) {
    if (!Number.isSafeInteger(entry.contextWindow) || entry.contextWindow <= 0 || entry.contextWindow > 10_000_000) {
      throw new Error("context_window_invalid");
    }
    normalized.contextWindow = entry.contextWindow;
  }
  if (entry.maxTokens !== undefined) {
    if (!Number.isSafeInteger(entry.maxTokens) || entry.maxTokens <= 0 || entry.maxTokens > 1_000_000) {
      throw new Error("max_tokens_invalid");
    }
    if (normalized.contextWindow !== undefined && entry.maxTokens > normalized.contextWindow) {
      throw new Error("max_tokens_exceeds_context");
    }
    normalized.maxTokens = entry.maxTokens;
  }
  if (entry.input !== undefined) {
    if (!Array.isArray(entry.input) || !entry.input.length || entry.input.some((v) => v !== "text" && v !== "image")) {
      throw new Error("input_modalities_invalid");
    }
    normalized.input = [...new Set(entry.input)];
  }
  if (entry.cost !== undefined && typeof entry.cost === "object" && entry.cost !== null) {
    const cost = {};
    for (const key of COST_FIELDS) {
      if (entry.cost[key] === undefined) continue;
      if (typeof entry.cost[key] !== "number" || !Number.isFinite(entry.cost[key]) || entry.cost[key] < 0 || entry.cost[key] > 1_000_000) {
        throw new Error("cost_invalid");
      }
      cost[key] = entry.cost[key];
    }
    if (Object.keys(cost).length) normalized.cost = cost;
  }
  if (entry.source !== undefined && ["builtin", "manual", "models.dev"].includes(entry.source)) {
    normalized.source = entry.source;
  }
  return normalized;
}

export function upsertReasoningModel(policy, entry, original) {
  const normalized = normalizeEntry(entry);
  const key = reasoningModelKey(normalized);
  const originalKey = original ? reasoningModelKey(original) : undefined;
  if (policy.models.some((item) => reasoningModelKey(item) === key && key !== originalKey)) throw new Error("model_duplicate");
  const result = structuredClone(policy);
  const position = originalKey ? result.models.findIndex((item) => reasoningModelKey(item) === originalKey) : -1;
  if (position >= 0) result.models[position] = structuredClone(normalized);
  else {
    if (result.models.length >= 4096) throw new Error("model_limit_reached");
    result.models.push(structuredClone(normalized));
  }
  return result;
}

/** 批量导入覆盖：同作用域同模型直接覆盖更新，新增条目受 4096 总上限约束。 */
export function upsertReasoningModelsBatch(policy, entries) {
  const result = structuredClone(policy);
  const byKey = new Map(result.models.map((item, idx) => [reasoningModelKey(item), idx]));
  for (const raw of entries) {
    const normalized = normalizeEntry(raw);
    const key = reasoningModelKey(normalized);
    const existingIdx = byKey.get(key);
    if (existingIdx !== undefined) {
      result.models[existingIdx] = structuredClone(normalized);
    } else {
      if (result.models.length >= 4096) throw new Error("model_limit_reached");
      byKey.set(key, result.models.length);
      result.models.push(structuredClone(normalized));
    }
  }
  return result;
}

/** 合并 models.dev 导入规格：仅更新上下文/输出/模态/价格等元数据，保留已有规则的推理档位与速度配置。 */
export function mergeModelsDevCapabilityEntries(policy, entries) {
  const merged = entries.map((raw) => {
    const scopeMatch = policy.models.find((item) => reasoningModelKey(item) === reasoningModelKey(raw));
    const protocolMatch = !scopeMatch && raw.providerConfigId
      ? policy.models.find((item) => !item.providerConfigId && item.protocol === raw.protocol && item.model === raw.model)
      : undefined;
    const existing = scopeMatch || protocolMatch;
    if (!existing) return raw;
    return {
      ...raw,
      efforts: [...existing.efforts],
      ...(existing.defaultEffort !== undefined ? { defaultEffort: existing.defaultEffort } : { defaultEffort: undefined }),
      serviceTiers: Array.isArray(existing.serviceTiers) ? [...existing.serviceTiers] : ["standard"],
    };
  });
  return upsertReasoningModelsBatch(policy, merged);
}
