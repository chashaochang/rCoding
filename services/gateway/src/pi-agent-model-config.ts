/** Pi 的原生协议名称；auto 为旧配置提供兼容默认值。 */
export const PI_MODEL_APIS = ["auto", "openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"] as const;
export type PiModelApi = typeof PI_MODEL_APIS[number];

const COMPAT_BOOLEANS = [
  "supportsStrictMode", "supportsStrictTools", "supportsDeveloperRole", "supportsReasoningEffort",
  "supportsUsageInStreaming", "supportsFinishReason", "supportsMaxOutputTokens",
  "supportsOpenAIGrammarTools", "supportsAdditionalTools", "supportsToolSearch",
  "supportsExplicitPromptCacheMode", "supportsMidConvoEffort", "supportsMidConvoSystemMessages",
  "supportsMidConvoToolAdditions", "supportsMidConvoToolChanges", "supportsCacheControlOnTools",
  "supportsEagerToolInputStreaming", "supportsLongCacheRetention", "forceAdaptiveThinking",
] as const;
export type PiModelCompat = Partial<Record<typeof COMPAT_BOOLEANS[number], boolean>> & {
  maxTokensField?: "max_tokens" | "max_completion_tokens";
};

export interface PiModelDefinition {
  id: string;
  name?: string;
  api?: Exclude<PiModelApi, "auto">;
  reasoning?: boolean;
  thinkingLevelMap?: Partial<Record<"off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max", string | null>>;
  input?: Array<"text" | "image">;
  contextWindow?: number;
  maxTokens?: number;
  cost?: Partial<Record<"input" | "output" | "cacheRead" | "cacheWrite", number>>;
  compat?: PiModelCompat;
}

export interface PiModelSettings {
  modelApi?: PiModelApi;
  modelCompat?: PiModelCompat;
  modelDefinitions?: PiModelDefinition[];
}

function record(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(message);
  return value as Record<string, unknown>;
}

function api(value: unknown): PiModelApi {
  const name = typeof value === "string" ? value.trim() || "auto" : value;
  if (!PI_MODEL_APIS.includes(name as PiModelApi)) throw new Error("PI 模型 API 协议不支持");
  return name as PiModelApi;
}

function compat(value: unknown): PiModelCompat {
  const source = record(value, "PI 模型兼容设置必须是对象");
  if (Object.keys(source).some(k => !COMPAT_BOOLEANS.includes(k as typeof COMPAT_BOOLEANS[number]) && k !== "maxTokensField")) {
    throw new Error("PI 模型兼容设置包含不支持的字段");
  }
  const result: PiModelCompat = {};
  for (const key of COMPAT_BOOLEANS) {
    if (source[key] === undefined) continue;
    if (typeof source[key] !== "boolean") throw new Error("PI 模型兼容选项必须为布尔值");
    result[key] = source[key];
  }
  if (source.maxTokensField !== undefined) {
    if (source.maxTokensField !== "max_tokens" && source.maxTokensField !== "max_completion_tokens") {
      throw new Error("PI 模型 Token 参数不支持");
    }
    result.maxTokensField = source.maxTokensField;
  }
  return result;
}

function boundedString(value: unknown, limit: number, message: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit || /[\r\n\x00]/.test(value)) throw new Error(message);
  return value.trim();
}

function definitions(value: unknown): PiModelDefinition[] {
  if (!Array.isArray(value) || value.length > 256) throw new Error("PI 模型定义最多支持 256 项");
  const seen = new Set<string>();
  const allowed = new Set(["id", "name", "api", "reasoning", "thinkingLevelMap", "input", "contextWindow", "maxTokens", "cost", "compat"]);
  return value.map(v => {
    const source = record(v, "PI 模型定义必须是对象");
    if (Object.keys(source).some(k => !allowed.has(k))) throw new Error("PI 模型定义包含不支持的字段");
    const id = boundedString(source.id, 256, "PI 模型 ID 不能为空且最多 256 个字符");
    if (seen.has(id)) throw new Error("PI 模型定义不能重复");
    seen.add(id);
    const result: PiModelDefinition = { id };
    if (source.name !== undefined) result.name = boundedString(source.name, 160, "PI 模型名称不能为空且最多 160 个字符");
    if (source.api !== undefined) {
      const name = api(source.api);
      if (name === "auto") throw new Error("PI 单个模型的 API 协议不能为 auto");
      result.api = name;
    }
    if (source.reasoning !== undefined) {
      if (typeof source.reasoning !== "boolean") throw new Error("PI 模型推理能力必须为布尔值");
      result.reasoning = source.reasoning;
    }
    if (source.thinkingLevelMap !== undefined) {
      const levels = record(source.thinkingLevelMap, "PI 模型推理映射必须是对象");
      const known = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
      if (Object.keys(levels).some(key => !known.includes(key))) throw new Error("PI 模型推理映射包含不支持的档位");
      result.thinkingLevelMap = Object.fromEntries(Object.entries(levels).map(([key, value]) =>
        [key, value === null ? null : boundedString(value, 64, "PI 模型推理映射最多 64 个字符")]));
    }
    if (source.input !== undefined) {
      if (!Array.isArray(source.input) || !source.input.length || source.input.length > 2
        || source.input.some(x => x !== "text" && x !== "image")) throw new Error("PI 模型输入类型不支持");
      result.input = [...new Set(source.input)] as Array<"text" | "image">;
    }
    for (const key of ["contextWindow", "maxTokens"] as const) {
      const maximum = key === "contextWindow" ? 10_000_000 : 1_000_000;
      if (source[key] === undefined) continue;
      if (!Number.isSafeInteger(source[key]) || (source[key] as number) <= 0 || (source[key] as number) > maximum) {
        throw new Error(key === "contextWindow" ? "PI 模型上下文窗口必须为 1 到 10000000 的整数" : "PI 模型最大输出必须为 1 到 1000000 的整数");
      }
      result[key] = source[key] as number;
    }
    if (result.contextWindow !== undefined && result.maxTokens !== undefined && result.maxTokens > result.contextWindow) {
      throw new Error("PI 模型最大输出不能超过上下文窗口");
    }
    if (source.cost !== undefined) {
      const prices = record(source.cost, "PI 模型价格必须是对象");
      const keys = ["input", "output", "cacheRead", "cacheWrite"] as const;
      const cost: NonNullable<PiModelDefinition["cost"]> = {};
      if (Object.keys(prices).some(k => !keys.includes(k as typeof keys[number]))) throw new Error("PI 模型价格包含不支持的字段");
      for (const key of keys) {
        if (prices[key] === undefined) continue;
        if (typeof prices[key] !== "number" || !Number.isFinite(prices[key]) || prices[key] < 0 || prices[key] > 1_000_000) {
          throw new Error("PI 模型价格必须为有效的非负数");
        }
        cost[key] = prices[key];
      }
      result.cost = cost;
    }
    if (source.compat !== undefined) result.compat = compat(source.compat);
    return result;
  });
}

/** 外层请求和持久配置均走同一有界白名单，禁止把命令、Header 或凭据混入模型定义。 */
export function normalizePiModelSettings(source: Record<string, unknown>, existing: PiModelSettings = {}): PiModelSettings {
  return {
    modelApi: source.modelApi !== undefined ? api(source.modelApi) : existing.modelApi ?? "auto",
    modelCompat: source.modelCompat !== undefined ? compat(source.modelCompat) : structuredClone(existing.modelCompat ?? {}),
    modelDefinitions: source.modelDefinitions !== undefined ? definitions(source.modelDefinitions) : structuredClone(existing.modelDefinitions ?? []),
  };
}

export function clonePiModelSettings(source: PiModelSettings): PiModelSettings {
  return {
    ...(source.modelApi !== undefined ? { modelApi: source.modelApi } : {}),
    ...(source.modelCompat ? { modelCompat: structuredClone(source.modelCompat) } : {}),
    ...(source.modelDefinitions ? { modelDefinitions: structuredClone(source.modelDefinitions) } : {}),
  };
}
