import { indexPiModelCatalog, recommendPiModel, type PiCatalogEntry, type PiCatalogQuery, type PiCatalogRecommendation } from "./pi-agent-model-catalog-match.js";

export const PI_MODEL_CATALOG_URL = "https://models.dev/api.json";
export const PI_MODEL_CATALOG_MAX_BYTES = 16 * 1024 * 1024;
const TTL_MS = 60 * 60 * 1000, STALE_MS = 24 * TTL_MS, BACKOFF_MS = 60_000;
const MAX_SEARCH_LIMIT = 50;
const MAX_BATCH_MATCH_MODELS = 256;

export interface ModelsDevProviderSummary {
  id: string;
  name: string;
  count: number;
}

interface CatalogSnapshot {
  index: Map<string, PiCatalogEntry[]>;
  entries: PiCatalogEntry[];
  providers: ModelsDevProviderSummary[];
  fetchedAt: number;
}

export interface PiModelCatalogResult {
  source: "models.dev"; fetchedAt: string; stale: boolean; recommendation: PiCatalogRecommendation;
}

export interface ModelsDevSearchResult {
  source: "models.dev";
  fetchedAt: string;
  stale: boolean;
  total: number;
  limit: number;
  offset: number;
  items: PiCatalogEntry[];
  providers: ModelsDevProviderSummary[];
}

export interface ModelsDevBatchMatchResult {
  source: "models.dev";
  fetchedAt: string;
  stale: boolean;
  matches: Array<{ modelId: string; recommendation: PiCatalogRecommendation }>;
}

function buildFlatCatalog(index: Map<string, PiCatalogEntry[]>): {
  entries: PiCatalogEntry[];
  providers: ModelsDevProviderSummary[];
} {
  const seen = new Set<string>();
  const entries: PiCatalogEntry[] = [];
  const providerCounts = new Map<string, ModelsDevProviderSummary>();
  for (const list of index.values()) {
    for (const entry of list) {
      const dedupeKey = `${entry.providerId}\0${entry.id}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      entries.push(entry);
      const summary = providerCounts.get(entry.providerId);
      if (summary) summary.count += 1;
      else providerCounts.set(entry.providerId, { id: entry.providerId, name: entry.providerName, count: 1 });
    }
  }
  entries.sort((a, b) => a.providerId.localeCompare(b.providerId) || a.id.localeCompare(b.id));
  const providers = [...providerCounts.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 256);
  return { entries, providers };
}

/** 单个 Gateway 共享有界目录；只有用户主动查库或导入时下载，绝不进入会话执行关键路径。 */
export class PiModelCatalogService {
  private snapshot?: CatalogSnapshot;
  private pending?: Promise<CatalogSnapshot>;
  private retryAt = 0;
  constructor(private readonly options: { fetcher?: typeof fetch; now?: () => number; timeoutMs?: number } = {}) {}
  private now() { return this.options.now?.() ?? Date.now(); }

  private async ensureSnapshot(): Promise<CatalogSnapshot> {
    let snapshot = this.snapshot;
    if (!snapshot || this.now() - snapshot.fetchedAt >= TTL_MS) {
      try {
        if (this.now() < this.retryAt) throw new Error("catalog_backoff");
        if (!this.pending) {
          const pending = this.download().then(value => {
            this.snapshot = value; this.retryAt = 0; return value;
          }).catch(() => {
            this.retryAt = this.now() + BACKOFF_MS;
            throw new Error("model_catalog_unavailable");
          }).finally(() => { if (this.pending === pending) this.pending = undefined; });
          this.pending = pending;
        }
        snapshot = await this.pending;
      } catch {
        snapshot = this.snapshot;
        if (!snapshot || this.now() - snapshot.fetchedAt > STALE_MS) throw new Error("model_catalog_unavailable");
      }
    }
    return snapshot;
  }

  async lookup(query: PiCatalogQuery): Promise<PiModelCatalogResult> {
    const snapshot = await this.ensureSnapshot();
    return { source: "models.dev", fetchedAt: new Date(snapshot.fetchedAt).toISOString(),
      stale: this.now() - snapshot.fetchedAt >= TTL_MS, recommendation: recommendPiModel(snapshot.index, query) };
  }

  async search(options: { query?: string; providerId?: string; limit?: number; offset?: number } = {}): Promise<ModelsDevSearchResult> {
    const snapshot = await this.ensureSnapshot();
    const limit = Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.floor(Number(options.limit) || 30)));
    const offset = Math.max(0, Math.floor(Number(options.offset) || 0));
    const providerId = String(options.providerId || "").trim().toLowerCase();
    const query = String(options.query || "").trim().slice(0, 128).toLowerCase();
    const filtered = snapshot.entries.filter((entry) => {
      if (providerId && entry.providerId.toLowerCase() !== providerId) return false;
      if (!query) return true;
      return entry.id.toLowerCase().includes(query)
        || (entry.name?.toLowerCase().includes(query) ?? false)
        || entry.providerId.toLowerCase().includes(query)
        || entry.providerName.toLowerCase().includes(query);
    });
    return {
      source: "models.dev",
      fetchedAt: new Date(snapshot.fetchedAt).toISOString(),
      stale: this.now() - snapshot.fetchedAt >= TTL_MS,
      total: filtered.length,
      limit,
      offset,
      items: structuredClone(filtered.slice(offset, offset + limit)),
      providers: structuredClone(snapshot.providers),
    };
  }

  async matchModels(input: { models: string[]; modelProvider?: string; baseUrl?: string }): Promise<ModelsDevBatchMatchResult> {
    const snapshot = await this.ensureSnapshot();
    const uniqueModels = [...new Set(input.models.map((item) => item.trim()).filter(Boolean))].slice(0, MAX_BATCH_MATCH_MODELS);
    const modelProvider = input.modelProvider?.trim() ?? "";
    const baseUrl = input.baseUrl?.trim() || undefined;
    const matches = uniqueModels.map((modelId) => ({
      modelId,
      recommendation: recommendPiModel(snapshot.index, { modelId, modelProvider, baseUrl }),
    }));
    return {
      source: "models.dev",
      fetchedAt: new Date(snapshot.fetchedAt).toISOString(),
      stale: this.now() - snapshot.fetchedAt >= TTL_MS,
      matches,
    };
  }

  private async download(): Promise<CatalogSnapshot> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const work = (async () => {
      // 请求固定公开目录；查询中的 Provider、Base URL 和密钥均不会发送到外部。
      const response = await (this.options.fetcher ?? fetch)(PI_MODEL_CATALOG_URL, {
        headers: { Accept: "application/json" }, redirect: "error", signal: controller.signal,
      });
      const reader = response.body?.getReader();
      if (!reader) throw new Error("empty_model_catalog");
      // 连自定义流也在超时时释放 reader，避免失败后仍有挂起下载占用内存。
      const cancel = () => { void reader.cancel().catch(() => undefined); };
      controller.signal.addEventListener("abort", cancel, { once: true });
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        if (!response.ok || Number(response.headers.get("content-length") ?? 0) > PI_MODEL_CATALOG_MAX_BYTES) throw new Error("invalid_model_catalog_response");
        while (true) {
          controller.signal.throwIfAborted();
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > PI_MODEL_CATALOG_MAX_BYTES) throw new Error("model_catalog_too_large");
          chunks.push(value);
        }
      } catch (error) {
        void reader.cancel().catch(() => undefined);
        throw error;
      } finally { controller.signal.removeEventListener("abort", cancel); reader.releaseLock(); }
      controller.signal.throwIfAborted();
      const index = indexPiModelCatalog(JSON.parse(Buffer.concat(chunks, bytes).toString("utf8")));
      controller.signal.throwIfAborted();
      const { entries, providers } = buildFlatCatalog(index);
      return { index, entries, providers, fetchedAt: this.now() };
    })();
    try {
      return await Promise.race([work, new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error("model_catalog_timeout")); }, this.options.timeoutMs ?? 10_000);
      })]);
    } finally { clearTimeout(timer); }
  }
}
