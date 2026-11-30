import type { PiModelDefinition } from "./pi-agent-model-config.js";

export type PiModelPreset = Pick<PiModelDefinition, "name" | "reasoning" | "input" | "contextWindow" | "maxTokens" | "cost">;
export type PiCatalogMatchMethod = "provider" | "base-url" | "consensus" | "none";
export interface PiCatalogQuery { modelId: string; modelProvider: string; baseUrl?: string }
export interface PiCatalogEntry extends PiModelPreset {
  id: string; providerId: string; providerName: string; hostname?: string;
}
export interface PiCatalogRecommendation {
  exactMatches: number;
  metadataMethod: PiCatalogMatchMethod;
  matchedProviderName?: string;
  preset: PiModelPreset;
  price: {
    status: "reliable" | "unreliable";
    method?: Exclude<PiCatalogMatchMethod, "none">;
    providerName?: string;
    reason?: "no-exact-match" | "no-valid-price" | "insufficient-support" | "conflict";
    support: number; total: number;
  };
}

const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const text = (value: unknown, max: number): string | undefined => typeof value === "string"
  && value.trim() && value.length <= max && !/[\r\n\x00]/.test(value) ? value.trim() : undefined;
const amount = (value: unknown): number | undefined => typeof value === "number" && Number.isFinite(value)
  && value >= 0 && value <= 1_000_000 ? value : undefined;
const tokens = (value: unknown, max: number): number | undefined => typeof value === "number"
  && Number.isSafeInteger(value) && value > 0 && value <= max ? value : undefined;
const normalizeId = (value: string) => value.trim().toLowerCase().replace(/^models\//, "");
const normalizeProvider = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
function hostname(value?: string): string | undefined {
  try { const url = new URL(value ?? ""); return /^https?:$/.test(url.protocol) ? url.hostname.toLowerCase().replace(/\.$/, "") : undefined; }
  catch { return undefined; }
}

/** 目录只接受可填写的资料；未知单价保持未知，工具/协议能力不能从目录推断。 */
export function indexPiModelCatalog(value: unknown): Map<string, PiCatalogEntry[]> {
  const providers = object(value);
  if (!providers || Object.keys(providers).length > 512) throw new Error("invalid_model_catalog");
  const index = new Map<string, PiCatalogEntry[]>();
  let visited = 0;
  for (const [providerId, rawProvider] of Object.entries(providers)) {
    const provider = object(rawProvider), models = object(provider?.models);
    if (!text(providerId, 120) || !provider || !models) continue;
    for (const [key, rawModel] of Object.entries(models)) {
      if (++visited > 50_000) throw new Error("model_catalog_limit");
      const model = object(rawModel);
      const id = text(model?.id ?? key, 256);
      if (!model || !id) continue;
      const entry: PiCatalogEntry = { id, providerId, providerName: text(provider.name, 160) ?? providerId };
      const host = hostname(typeof provider.api === "string" ? provider.api : undefined);
      if (host) entry.hostname = host;
      const name = text(model.name, 160);
      if (name) entry.name = name;
      if (typeof model.reasoning === "boolean") entry.reasoning = model.reasoning;
      const input = object(model.modalities)?.input;
      if (Array.isArray(input)) {
        const supported = ["text", "image"].filter(type => input.includes(type)) as Array<"text" | "image">;
        if (supported.length) entry.input = supported;
      }
      const limits = object(model.limit);
      const context = tokens(limits?.context, 10_000_000), output = tokens(limits?.output, 1_000_000);
      if (context !== undefined) entry.contextWindow = context;
      if (output !== undefined && (context === undefined || output <= context)) entry.maxTokens = output;
      const prices = object(model.cost);
      if (prices) {
        entry.cost = {};
        for (const [field, upstream] of [["input", "input"], ["output", "output"], ["cacheRead", "cache_read"], ["cacheWrite", "cache_write"]] as const) {
          const price = amount(prices[upstream]);
          if (price !== undefined) entry.cost[field] = price;
        }
      }
      // 同一来源同一 ID 只计一票，防止别名重复提高共识权重。
      for (const lookup of new Set([normalizeId(id), `${providerId.toLowerCase()}/${normalizeId(id)}`])) {
        const entries = index.get(lookup) ?? [];
        if (!entries.some(item => item.providerId === providerId)) entries.push(entry);
        index.set(lookup, entries);
      }
    }
  }
  if (!index.size) throw new Error("empty_model_catalog");
  return index;
}

function consensus<T>(values: T[], total: number): T | undefined {
  const groups = new Map<string, { value: T; count: number }>();
  for (const value of values) {
    const key = JSON.stringify(value), group = groups.get(key);
    if (group) group.count++; else groups.set(key, { value, count: 1 });
  }
  const ranked = [...groups.values()].sort((a, b) => b.count - a.count);
  const first = ranked[0];
  return first && first.count / total >= .6 && first.count !== ranked[1]?.count ? first.value : undefined;
}

function preset(entry: PiCatalogEntry): PiModelPreset {
  const { name, reasoning, input, contextWindow, maxTokens } = entry;
  return Object.fromEntries(Object.entries({ name, reasoning, input, contextWindow, maxTokens }).filter(([, v]) => v !== undefined));
}

export function recommendPiModel(index: Map<string, PiCatalogEntry[]>, query: PiCatalogQuery): PiCatalogRecommendation {
  const entries = index.get(normalizeId(query.modelId)) ?? [];
  const unknown: PiCatalogRecommendation["price"] = { status: "unreliable", reason: "no-exact-match", support: 0, total: 0 };
  if (!entries.length) return { exactMatches: 0, metadataMethod: "none", preset: {}, price: unknown };
  const provider = normalizeProvider(query.modelProvider), host = hostname(query.baseUrl);
  const byProvider = entries.filter(e => provider && (normalizeProvider(e.providerId) === provider || normalizeProvider(e.providerName) === provider));
  const byHost = entries.filter(e => host && e.hostname && (host === e.hostname || host.endsWith(`.${e.hostname}`)));
  const selected = byProvider[0] ?? byHost[0];
  const method = byProvider.length ? "provider" : byHost.length ? "base-url" : "consensus";
  const result: PiCatalogRecommendation = {
    exactMatches: entries.length, metadataMethod: method,
    ...(selected ? { matchedProviderName: selected.providerName } : {}),
    preset: selected ? preset(selected) : {}, price: { ...unknown, reason: "no-valid-price" },
  };
  if (!selected) {
    for (const key of ["name", "reasoning", "input", "contextWindow", "maxTokens"] as const) {
      const values = entries.map(e => e[key]).filter(v => v !== undefined);
      const value = consensus(values, entries.length);
      if (value !== undefined) Object.assign(result.preset, { [key]: value });
    }
  }
  const priced = entries.filter(e => e.cost?.input !== undefined && e.cost.output !== undefined);
  const matched = byProvider.find(e => priced.includes(e)) ?? byHost.find(e => priced.includes(e));
  if (matched) {
    result.preset.cost = structuredClone(matched.cost);
    result.price = { status: "reliable", method: byProvider.includes(matched) ? "provider" : "base-url",
      providerName: matched.providerName, support: 1, total: 1 };
  } else if (priced.length < 2) {
    result.price = { status: "unreliable", reason: priced.length ? "insufficient-support" : "no-valid-price", support: priced.length, total: priced.length };
  } else {
    const groups = new Map<string, PiCatalogEntry[]>();
    for (const entry of priced) {
      const key = JSON.stringify([entry.cost!.input, entry.cost!.output]);
      const group = groups.get(key) ?? []; group.push(entry); groups.set(key, group);
    }
    const ranked = [...groups.values()].sort((a, b) => b.length - a.length), winner = ranked[0]!;
    if ((winner.length / priced.length >= .6 || winner.length >= 5) && winner.length !== ranked[1]?.length) {
      result.preset.cost = { input: winner[0]!.cost!.input, output: winner[0]!.cost!.output };
      for (const key of ["cacheRead", "cacheWrite"] as const) {
        const value = consensus(winner.map(e => e.cost![key]).filter(v => v !== undefined), winner.length);
        if (value !== undefined) result.preset.cost[key] = value;
      }
      result.price = { status: "reliable", method: "consensus", support: winner.length, total: priced.length };
    } else result.price = { status: "unreliable", reason: "conflict", support: winner.length, total: priced.length };
  }
  return structuredClone(result);
}
