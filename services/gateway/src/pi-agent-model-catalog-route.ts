import type { PiModelCatalogService } from "./pi-agent-model-catalog.js";
import type { PiCatalogQuery } from "./pi-agent-model-catalog-match.js";

export function parsePiModelCatalogQuery(value: unknown): PiCatalogQuery {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("模型资料查询参数无效。");
  const source = value as Record<string, unknown>;
  if (Object.keys(source).some(k => !["modelId", "modelProvider", "baseUrl"].includes(k))) throw new Error("模型资料查询参数无效。");
  const modelId = typeof source.modelId === "string" ? source.modelId.trim() : "";
  const modelProvider = typeof source.modelProvider === "string" ? source.modelProvider.trim() : "";
  if (!modelId || modelId.length > 256 || /[\r\n\x00]/.test(modelId) || modelProvider.length > 48 || /[\r\n\x00]/.test(modelProvider)) throw new Error("请输入有效的模型 ID 和提供方。");
  const baseUrl = source.baseUrl;
  if (baseUrl !== undefined && (typeof baseUrl !== "string" || baseUrl.length > 2048)) throw new Error("模型接口地址无效。");
  if (typeof baseUrl === "string" && baseUrl.trim()) {
    let parsed: URL;
    try { parsed = new URL(baseUrl); } catch { throw new Error("模型接口地址无效。"); }
    if (!/^https?:$/.test(parsed.protocol)) throw new Error("模型接口地址无效。");
    // 只保留域名匹配所需的 origin，不转发路径、查询串或 URL 中的认证信息。
    return { modelId, modelProvider, baseUrl: parsed.origin };
  }
  return { modelId, modelProvider };
}

export async function handlePiModelCatalogRoute(request: {
  method: string; pathname: string; authorized: boolean; readBody: () => Promise<unknown>;
}, service: Pick<PiModelCatalogService, "lookup">): Promise<{ status: number; body: unknown } | undefined> {
  if (request.pathname !== "/providers/pi-agent/model-metadata") return undefined;
  if (!request.authorized) return { status: 401, body: { error: "unauthorized" } };
  if (request.method !== "POST") return { status: 405, body: { error: "method_not_allowed" } };
  let query: PiCatalogQuery;
  try { query = parsePiModelCatalogQuery(await request.readBody()); }
  catch { return { status: 400, body: { error: "invalid_model_metadata_query", message: "请输入有效的模型 ID、提供方和接口地址。" } }; }
  try { return { status: 200, body: await service.lookup(query) }; }
  catch { return { status: 502, body: { error: "model_catalog_unavailable", message: "模型资料暂不可用，请稍后重试或手动填写。" } }; }
}
