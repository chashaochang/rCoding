import type { PiModelCatalogService } from "./pi-agent-model-catalog.js";
import { getBuiltinModelReasoningPolicy } from "./model-reasoning-policy.js";
import { compileModelReasoningPolicy, type ModelReasoningPolicyIndex } from "./model-reasoning-policy-schema.js";
import type { SessionProvider } from "./session.js";

const VALID_PROTOCOLS = new Set<string>(["codex", "claude-code", "pi-agent", "deepseek-harness", "antigravity", "deveco-code"]);

export interface DerivedReasoningDefaults {
  efforts: string[];
  defaultEffort?: string;
  serviceTiers: Array<"standard" | "fast">;
}

/** 根据 models.dev 的 reasoning 布尔能力推导各协议合理的默认推理档位。 */
export function deriveReasoningDefaults(protocol: SessionProvider, reasoning?: boolean): DerivedReasoningDefaults {
  if (reasoning === false) return { efforts: [], serviceTiers: ["standard"] };
  if (protocol === "codex") return { efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "medium", serviceTiers: ["standard"] };
  if (protocol === "claude-code") return { efforts: ["low", "medium", "high", "max"], defaultEffort: "high", serviceTiers: ["standard"] };
  return { efforts: ["low", "medium", "high"], defaultEffort: "medium", serviceTiers: ["standard"] };
}

function validText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || /[\x00-\x1f\x7f]/.test(trimmed)) return undefined;
  return trimmed;
}

export async function handleModelCapabilitiesModelsDevRoute(input: {
  method: string;
  pathname: string;
  searchParams?: URLSearchParams;
  authorized: boolean;
  readBody: () => Promise<unknown>;
}, service: PiModelCatalogService, policyIndex?: ModelReasoningPolicyIndex) {
  const isSearch = input.pathname === "/model-capabilities/models-dev";
  const isMatch = input.pathname === "/model-capabilities/models-dev/match";
  if (!isSearch && !isMatch) return undefined;
  if (!input.authorized) return { statusCode: 401, body: { error: "unauthorized" } };

  if (isSearch) {
    if (input.method !== "GET") return { statusCode: 405, body: { error: "method_not_allowed" } };
    const params = input.searchParams ?? new URLSearchParams();
    try {
      const result = await service.search({
        query: params.get("q") ?? "",
        providerId: params.get("provider") ?? "",
        limit: Number(params.get("limit") ?? 30),
        offset: Number(params.get("offset") ?? 0),
      });
      return { statusCode: 200, body: result };
    } catch {
      return { statusCode: 503, body: { error: "model_catalog_unavailable", message: "暂时无法读取 models.dev 目录，请稍后重试。" } };
    }
  }

  if (input.method !== "POST") return { statusCode: 405, body: { error: "method_not_allowed" } };
  let body: unknown;
  try {
    body = await input.readBody();
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const statusCode = code === "request_body_too_large" ? 413 : 400;
    return { statusCode, body: { error: code || "invalid_json_body", message: "请求参数无效。" } };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { statusCode: 400, body: { error: "invalid_request", message: "请求体必须是对象。" } };
  }
  const payload = body as Record<string, unknown>;
  const protocol = typeof payload.protocol === "string" && VALID_PROTOCOLS.has(payload.protocol)
    ? (payload.protocol as SessionProvider) : undefined;
  if (!protocol) {
    return { statusCode: 400, body: { error: "invalid_protocol", message: "运行方式无效。" } };
  }
  if (!Array.isArray(payload.models) || payload.models.length === 0 || payload.models.length > 256) {
    return { statusCode: 400, body: { error: "invalid_models", message: "请提供 1 到 256 个模型名称。" } };
  }
  const models: string[] = [];
  for (const raw of payload.models) {
    const id = validText(raw, 256);
    if (!id) return { statusCode: 400, body: { error: "invalid_model_id", message: "模型名称无效。" } };
    models.push(id);
  }
  const providerConfigId = validText(payload.providerConfigId, 128);
  const modelProvider = validText(payload.modelProvider, 160) ?? "";
  const baseUrl = validText(payload.baseUrl, 512);
  const resolvedPolicyIndex = policyIndex ?? compileModelReasoningPolicy(getBuiltinModelReasoningPolicy());
  try {
    const batch = await service.matchModels({ models, modelProvider, baseUrl });
    const items = batch.matches.map(({ modelId, recommendation }) => {
      const existing = resolvedPolicyIndex.findExplicit(protocol, modelId, providerConfigId)?.entry;
      // models.dev 只提供 reasoning 布尔标识，不含 max/ultra/fast 等精细档位；已有显式规则时保留其档位与速度配置。
      const defaults: DerivedReasoningDefaults = existing
        ? {
            efforts: [...existing.efforts],
            ...(existing.defaultEffort !== undefined ? { defaultEffort: existing.defaultEffort } : {}),
            serviceTiers: existing.serviceTiers?.length ? [...existing.serviceTiers] : ["standard"],
          }
        : deriveReasoningDefaults(protocol, recommendation.preset.reasoning);
      return {
        modelId,
        matched: recommendation.exactMatches > 0,
        exactMatches: recommendation.exactMatches,
        matchedProviderName: recommendation.matchedProviderName,
        preset: recommendation.preset,
        price: recommendation.price,
        suggested: {
          ...defaults,
          ...(recommendation.preset.name ? { displayName: recommendation.preset.name } : {}),
          ...(recommendation.preset.contextWindow !== undefined ? { contextWindow: recommendation.preset.contextWindow } : {}),
          ...(recommendation.preset.maxTokens !== undefined ? { maxTokens: recommendation.preset.maxTokens } : {}),
          ...(recommendation.preset.input !== undefined ? { input: recommendation.preset.input } : {}),
          ...(recommendation.preset.cost !== undefined && recommendation.price.status === "reliable"
            ? { cost: recommendation.preset.cost } : {}),
          source: "models.dev" as const,
        },
      };
    });
    return { statusCode: 200, body: { source: batch.source, fetchedAt: batch.fetchedAt, stale: batch.stale, items } };
  } catch {
    return { statusCode: 503, body: { error: "model_catalog_unavailable", message: "暂时无法读取 models.dev 目录，请稍后重试。" } };
  }
}
