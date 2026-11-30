import { createHash } from "node:crypto";
import type { ModelReasoningCapabilities } from "./model-reasoning-capabilities.js";
import { isNativeReasoningEffort } from "./model-reasoning-capabilities.js";
import { SESSION_REASONING_EFFORTS, type SessionProvider } from "./session.js";

export const MAX_MODEL_REASONING_POLICY_BYTES = 1024 * 1024;
const MAX_RULES = 4096;
const PROTOCOLS = new Set<string>(["codex", "claude-code", "pi-agent", "deepseek-harness", "antigravity", "deveco-code"]);
const CODEX_EFFORTS = new Set<string>(SESSION_REASONING_EFFORTS);
const CLAUDE_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
const FALLBACK_EFFORTS = ["low", "medium", "high"];
const COST_FIELDS = ["input", "output", "cacheRead", "cacheWrite"] as const;
const INPUT_MODALITIES = new Set<string>(["text", "image"]);
const ENTRY_SOURCES = new Set<string>(["builtin", "manual", "models.dev"]);

export type ModelServiceTier = "standard" | "fast";
export type ModelCapabilityInput = "text" | "image";
export type ModelCapabilitySource = "builtin" | "manual" | "models.dev";
export type ModelCapabilityCost = Partial<Record<typeof COST_FIELDS[number], number>>;

export interface ModelCapabilityMetadata {
  displayName?: string;
  contextWindow?: number;
  maxTokens?: number;
  input?: ModelCapabilityInput[];
  cost?: ModelCapabilityCost;
  source?: ModelCapabilitySource;
}

interface Rule { efforts: string[]; defaultEffort?: string; serviceTiers?: ModelServiceTier[] }
export interface ModelReasoningPolicyEntry extends Rule, ModelCapabilityMetadata {
  protocol: SessionProvider;
  providerConfigId?: string;
  model: string;
}
export interface ModelReasoningPolicyDocument {
  schemaVersion: 1;
  fallback: Rule;
  models: ModelReasoningPolicyEntry[];
}
export interface ResolvedModelCapabilityOverride {
  entry: ModelReasoningPolicyEntry;
  scope: "provider" | "protocol";
}
export interface ModelReasoningPolicyIndex {
  resolve(protocol: SessionProvider, model: string, providerConfigId?: string): ModelReasoningCapabilities;
  resolveServiceTiers(protocol: SessionProvider, model: string, providerConfigId?: string): ModelServiceTier[];
  findExplicit(protocol: SessionProvider, model: string, providerConfigId?: string): ResolvedModelCapabilityOverride | undefined;
  document(): ModelReasoningPolicyDocument;
  revision(protocol?: SessionProvider): string;
}

/** 唯一键由协议、可选 Provider 实例 ID 与完整模型名组成，使用 \0 隔离避免拼接冲突。 */
export function modelPolicyEntryKey(protocol: string, model: string, providerConfigId?: string): string {
  return `${protocol}\0${providerConfigId ?? ""}\0${model}`;
}

function invalid(kind: string): never { throw new Error(`model_reasoning_policy_${kind}_invalid`); }
function record(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("schema");
  if (Object.keys(value).some((key) => !fields.includes(key))) return invalid("field");
  return value as Record<string, unknown>;
}

function boundedId(value: unknown, max: number, kind: string): string {
  if (typeof value !== "string" || !value || value !== value.trim()
    || value.length > max || /[\x00-\x1f\x7f]/.test(value)) return invalid(kind);
  return value;
}

function positiveInt(value: unknown, max: number, kind: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0 || value > max) return invalid(kind);
  return value;
}

function parseMetadata(input: Record<string, unknown>): ModelCapabilityMetadata {
  const metadata: ModelCapabilityMetadata = {};
  if (input.displayName !== undefined) metadata.displayName = boundedId(input.displayName, 160, "display_name");
  if (input.contextWindow !== undefined) metadata.contextWindow = positiveInt(input.contextWindow, 10_000_000, "context_window");
  if (input.maxTokens !== undefined) metadata.maxTokens = positiveInt(input.maxTokens, 1_000_000, "max_tokens");
  if (metadata.contextWindow !== undefined && metadata.maxTokens !== undefined && metadata.maxTokens > metadata.contextWindow) {
    return invalid("max_tokens");
  }
  if (input.input !== undefined) {
    if (!Array.isArray(input.input) || !input.input.length || input.input.length > 2) return invalid("input");
    const seen = new Set<string>();
    const modalities: ModelCapabilityInput[] = [];
    for (const item of input.input) {
      if (typeof item !== "string" || !INPUT_MODALITIES.has(item) || seen.has(item)) return invalid("input");
      seen.add(item);
      modalities.push(item as ModelCapabilityInput);
    }
    metadata.input = modalities;
  }
  if (input.cost !== undefined) {
    const rawCost = record(input.cost, [...COST_FIELDS]);
    const cost: ModelCapabilityCost = {};
    for (const field of COST_FIELDS) {
      if (rawCost[field] === undefined) continue;
      const price = rawCost[field];
      if (typeof price !== "number" || !Number.isFinite(price) || price < 0 || price > 1_000_000) return invalid("cost");
      cost[field] = price;
    }
    if (Object.keys(cost).length) metadata.cost = cost;
  }
  if (input.source !== undefined) {
    if (typeof input.source !== "string" || !ENTRY_SOURCES.has(input.source)) return invalid("source");
    metadata.source = input.source as ModelCapabilitySource;
  }
  return metadata;
}

function rule(input: Record<string, unknown>, protocol?: SessionProvider): Rule {
  if (!Array.isArray(input.efforts) || input.efforts.length > 32) return invalid("efforts");
  const seen = new Set<string>();
  const allowed = protocol === "codex" ? CODEX_EFFORTS
    : protocol === "claude-code" ? CLAUDE_EFFORTS : undefined;
  const efforts = input.efforts.map((id) => {
    if (!isNativeReasoningEffort(id) || seen.has(id) || (allowed && !allowed.has(id))) return invalid("efforts");
    seen.add(id);
    return id;
  });
  if (input.defaultEffort !== undefined
    && (!isNativeReasoningEffort(input.defaultEffort) || !seen.has(input.defaultEffort))) return invalid("default");
  // 缺省只开放标准；这里声明可选能力，不存在自动开启 Fast 的默认字段。
  const serviceTiers = input.serviceTiers === undefined ? ["standard"] : input.serviceTiers;
  if (!Array.isArray(serviceTiers) || serviceTiers[0] !== "standard"
    || ![1, 2].includes(serviceTiers.length)
    || (serviceTiers.length === 2 && (serviceTiers[1] !== "fast" || protocol !== "codex"))) {
    return invalid("service_tiers");
  }
  return { efforts, ...(input.defaultEffort !== undefined ? { defaultEffort: input.defaultEffort as string } : {}),
    serviceTiers: [...serviceTiers] as ModelServiceTier[] };
}

/** 构建和启动共用严格校验；不接受未知字段，也不静默修正无效配置。 */
export function compileModelReasoningPolicy(value: unknown): ModelReasoningPolicyIndex {
  const input = record(value, ["schemaVersion", "fallback", "models"]);
  if (input.schemaVersion !== 1) return invalid("version");
  const fallback = rule(record(input.fallback, ["efforts", "defaultEffort", "serviceTiers"]));
  if (JSON.stringify(fallback.efforts) !== JSON.stringify(FALLBACK_EFFORTS)) return invalid("fallback");
  if (!Array.isArray(input.models) || input.models.length > MAX_RULES) return invalid("models");
  const rules = new Map<string, ModelReasoningPolicyEntry>();
  const models: ModelReasoningPolicyEntry[] = [];
  const entryFields = [
    "protocol", "providerConfigId", "model", "efforts", "defaultEffort", "serviceTiers",
    "displayName", "contextWindow", "maxTokens", "input", "cost", "source",
  ];
  for (const raw of input.models) {
    const item = record(raw, entryFields);
    if (typeof item.protocol !== "string" || !PROTOCOLS.has(item.protocol)) return invalid("protocol");
    const model = boundedId(item.model, 256, "model");
    const providerConfigId = item.providerConfigId !== undefined
      ? boundedId(item.providerConfigId, 128, "provider_config_id") : undefined;
    const key = modelPolicyEntryKey(item.protocol, model, providerConfigId);
    if (rules.has(key)) return invalid("duplicate");
    const entry: ModelReasoningPolicyEntry = {
      protocol: item.protocol as SessionProvider,
      ...(providerConfigId !== undefined ? { providerConfigId } : {}),
      model,
      ...rule(item, item.protocol as SessionProvider),
      ...parseMetadata(item),
    };
    rules.set(key, entry);
    models.push(entry);
  }
  models.sort((a, b) =>
    modelPolicyEntryKey(a.protocol, a.model, a.providerConfigId) < modelPolicyEntryKey(b.protocol, b.model, b.providerConfigId) ? -1 : 1);
  const document: ModelReasoningPolicyDocument = { schemaVersion: 1, fallback, models };
  if (Buffer.byteLength(JSON.stringify(document)) > MAX_MODEL_REASONING_POLICY_BYTES) return invalid("size");
  const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
  const revision = hash(document);
  const revisions = new Map([...PROTOCOLS].map((protocol) => [protocol,
    hash({ fallback, models: models.filter((item) => item.protocol === protocol) })]));

  const findExplicit = (protocol: SessionProvider, model: string, providerConfigId?: string): ResolvedModelCapabilityOverride | undefined => {
    const scopedId = providerConfigId?.trim();
    if (scopedId) {
      const providerEntry = rules.get(modelPolicyEntryKey(protocol, model, scopedId));
      if (providerEntry) return { entry: structuredClone(providerEntry), scope: "provider" };
    }
    const protocolEntry = rules.get(modelPolicyEntryKey(protocol, model));
    if (protocolEntry) return { entry: structuredClone(protocolEntry), scope: "protocol" };
    return undefined;
  };

  return {
    document: () => structuredClone(document),
    revision: (protocol) => protocol ? revisions.get(protocol)! : revision,
    findExplicit,
    resolveServiceTiers(protocol, model, providerConfigId) {
      const matched = findExplicit(protocol, model, providerConfigId)?.entry;
      return [...(matched?.serviceTiers ?? fallback.serviceTiers!)];
    },
    resolve(protocol, model, providerConfigId) {
      const matched = findExplicit(protocol, model, providerConfigId)?.entry;
      const selected = matched ?? fallback;
      return {
        status: selected.efforts.length ? "supported" : "unsupported",
        source: matched ? "model-policy" : "model-fallback",
        efforts: selected.efforts.map((id) => ({ id, label: id })),
        ...(selected.defaultEffort !== undefined ? { defaultEffort: selected.defaultEffort } : {}),
      };
    },
  };
}
