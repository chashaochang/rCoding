import type { CodexAppServerClient } from "./codex-app-server-client.js";
import {
  parseModelReasoningCapabilities,
} from "./model-reasoning-capabilities.js";
import { buildProviderModelsUrl, type StoredProviderConfig } from "./provider-config.js";
import type { RuntimeModelOption } from "./runtime-models.js";
import { SESSION_REASONING_EFFORTS } from "./session.js";
import { getCodexModelSupportedServiceTiers } from "./codex-model-catalog.js";

export const MAX_DISCOVERED_MODELS = 256;
const MAX_MODELS_RESPONSE_BYTES = 2 * 1024 * 1024;

export function modelOptionsFromMetadata(
  values: unknown,
  capabilitySource: string,
): RuntimeModelOption[] {
  if (!Array.isArray(values)) return [];
  const result: RuntimeModelOption[] = [];
  const seen = new Set<string>();
  const observedAt = new Date().toISOString();
  const isClaude = capabilitySource === "claude-sdk";
  for (const raw of values.slice(0, 2048)) {
    const entry = raw && typeof raw === "object"
      ? raw as Record<string, unknown> : {};
    // SDK 的 default/opus 等别名可能指向同一型号；只保留解析后的 ID，
    // 不能把别名的 Default (recommended) 名称复制到具体型号上。
    const id = isClaude && typeof entry.resolvedModel === "string"
      ? entry.resolvedModel.trim()
      : typeof raw === "string" ? raw : entry.id ?? entry.value;
    if (typeof id !== "string" || !id.trim() || id.length > 256 || seen.has(id)) continue;
    if (isClaude && id.trim().toLowerCase() === "default") continue;
    seen.add(id);
    const label = entry.displayName ?? entry.display_name ?? entry.name ?? entry.label;
    const reasoning = parseModelReasoningCapabilities(entry, capabilitySource, observedAt);
    result.push({
      id,
      label: isClaude ? id : typeof label === "string" ? label.slice(0, 160) : id,
      source: capabilitySource === "codex" ? "codex" : "config",
      supportedReasoningEfforts: reasoning.efforts.map((effort) => effort.id),
      reasoning,
      supportedServiceTiers: getCodexModelSupportedServiceTiers(entry),
    });
    if (result.length >= MAX_DISCOVERED_MODELS) break;
  }
  return result;
}

/** 按字节限制模型目录，避免先无界 response.json() 再裁剪导致内存峰值。 */
export async function readBoundedModelsJson(response: Response): Promise<unknown> {
  const declaredSize = Number(response.headers.get("content-length"));
  if (declaredSize > MAX_MODELS_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new Error("models_response_too_large");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("models_response_empty");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_MODELS_RESPONSE_BYTES) throw new Error("models_response_too_large");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks, size).toString("utf8")) as unknown;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function discoverHttpModelOptions(
  provider: StoredProviderConfig,
  signal: AbortSignal,
  fetchModels: typeof fetch = fetch,
): Promise<RuntimeModelOption[]> {
  if (!provider.baseUrl?.trim()) return [];
  const response = await fetchModels(buildProviderModelsUrl(provider.baseUrl), {
    headers: {
      Accept: "application/json",
      ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}),
    },
    signal,
    // 不携带凭据追随上游跨站重定向。
    redirect: "error",
  });
  if (!response.ok) throw new Error(`models_http_${response.status}`);
  const payload = await readBoundedModelsJson(response) as { data?: unknown };
  if (!Array.isArray(payload?.data)) throw new Error("models_response_invalid");
  const models = modelOptionsFromMetadata(payload?.data, "provider-api");
  // Compatible 由 Codex app-server 执行；协议枚举是运行时约束，不是型号支持表。
  const wireEfforts = new Set<string>(SESSION_REASONING_EFFORTS);
  for (const model of models) {
    const capability = model.reasoning!;
    const reported = structuredClone(capability);
    capability.efforts = capability.efforts.filter((effort) => wireEfforts.has(effort.id));
    if (capability.efforts.length !== reported.efforts.length) capability.reported = reported;
    if (!capability.efforts.length && capability.status === "supported") capability.status = "unsupported";
    if (capability.defaultEffort && !wireEfforts.has(capability.defaultEffort)) {
      delete capability.defaultEffort;
    }
    model.supportedReasoningEfforts = capability.efforts.map((effort) => effort.id);
  }
  return models;
}

export async function discoverCodexModelOptions(
  client: Pick<CodexAppServerClient, "request">,
  signal: AbortSignal,
  providerConfigId?: string,
): Promise<RuntimeModelOption[]> {
  const models: RuntimeModelOption[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  // 最多 8 页且总数最多 256；同一个游标不能循环请求。
  for (let page = 0; page < 8 && models.length < MAX_DISCOVERED_MODELS; page++) {
    signal.throwIfAborted();
    const response = await client.request<{ data?: unknown; nextCursor?: string | null }>(
      "model/list", { limit: 64, includeHidden: false, ...(cursor ? { cursor } : {}),
        ...(providerConfigId ? { providerConfigId } : {}) },
      { timeoutMs: 5000, signal },
    );
    signal.throwIfAborted();
    models.push(...modelOptionsFromMetadata(response.data, "codex"));
    cursor = response.nextCursor ?? undefined;
    if (!cursor || cursors.has(cursor)) break;
    cursors.add(cursor);
  }
  const unique = new Map(models.map((model) => [model.id, model]));
  return [...unique.values()].slice(0, MAX_DISCOVERED_MODELS);
}
