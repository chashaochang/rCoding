import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { createHash } from "node:crypto";
import { parse } from "smol-toml";
import { normalizeBaseUrl, normalizeDisplayName, normalizeProviderName, type ProviderConfigInput,
  type ProviderConfigSummary } from "./provider-config.js";
import type { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

export const IMPORT_BYTES = 256 * 1024;
type Existing = Pick<Extract<ProviderConfigSummary, { type: "openai-compatible" }>, "providerName" | "baseUrl">;
type ImportOptions = { configPath: string; existing: () => Existing[]; environment?: NodeJS.ProcessEnv };
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
async function localText(file: string) {
  // 不跟随终端符号链接，不阻塞在 FIFO；文件增长也不能越过读取上限。
  const fd = await open(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0))
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw new Error("无法读取 Gateway 主机上的 Codex 配置。");
    });
  if (!fd) return "";
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.size > IMPORT_BYTES) throw new Error("Codex 配置不是普通文件或超过 256 KiB。");
    const data = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await fd.read(data, offset, data.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error("配置已变化，请重新预览。");
    return data.toString("utf8", 0, offset);
  } finally { await fd.close(); }
}

export async function readCodexImport(body: unknown, options: ImportOptions) {
  if (!object(body) || (body.toml !== undefined && typeof body.toml !== "string")) throw new Error("无效的导入请求。");
  const local = body.toml === undefined;
  const text = typeof body.toml === "string" ? body.toml : await localText(options.configPath);
  if (Buffer.byteLength(text) > IMPORT_BYTES) throw new Error("Codex 配置超过 256 KiB。");
  let doc: Record<string, unknown>;
  try { doc = parse(text); } catch { throw new Error("无法解析 TOML，请检查配置格式。"); }
  const profile = typeof doc.profile === "string" && object(doc.profiles) ? doc.profiles[doc.profile] : undefined;
  const settings = object(profile) ? { ...doc, ...profile } : doc;
  const entries = Object.entries(object(doc.model_providers) ? doc.model_providers : {});
  if (entries.length > 65) throw new Error("每次最多识别 65 个 Provider。");
  const existing = options.existing();
  const candidates = entries.map(([key, value]) => {
    const cfg = object(value) ? value : {};
    let baseUrl = "", reason = "";
    try { baseUrl = normalizeBaseUrl(cfg.base_url); } catch { reason = "缺少有效的服务地址，或地址包含凭据。"; }
    if ((cfg.wire_api !== undefined && cfg.wire_api !== "responses") || cfg.requires_openai_auth === true
      || ["auth", "http_headers", "env_http_headers", "query_params", "aws"].some(k => Object.hasOwn(cfg, k))) {
      reason = "此协议或认证方式不支持自动导入。";
    }
    if (["openai", "ollama", "lmstudio", "amazon-bedrock"].includes(key)) reason = "内置 Provider 不作为自定义服务导入。";
    // 粘贴内容不可信，绝不允许它指定读取 Gateway 的某个环境变量。
    const env = options.environment ?? process.env;
    const apiKey = local ? (typeof cfg.experimental_bearer_token === "string" ? cfg.experimental_bearer_token :
      typeof cfg.env_key === "string" && Object.hasOwn(env, cfg.env_key) ? env[cfg.env_key] : undefined) : undefined;
    const active = settings.model_provider === key;
    const model = active && typeof settings.model === "string" ? settings.model.trim().slice(0, 128) : "";
    const displayName = normalizeDisplayName(cfg.name, key);
    const name = /^[a-zA-Z0-9_-]{1,48}$/.test(key) ? key : normalizeProviderName(key);
    const unavailable = (n: string) => ["openai", "ollama", "lmstudio", "amazon-bedrock"].includes(n)
      || existing.some(p => p.providerName.toLowerCase() === n.toLowerCase());
    const alias = (n: number) => {
      const suffix = `_${n}`;
      return `${name.slice(0, 48 - suffix.length)}${suffix}`;
    };
    let target = name;
    for (let n = 2; unavailable(target); n++) target = alias(n);
    // 同名另存后再次扫描也应识别副本，而不是不断创建 _3、_4。
    if (existing.some(p => p.baseUrl.replace(/\/+$/, "") === baseUrl &&
      (p.providerName.toLowerCase() === name.toLowerCase() || (/_(\d+)$/.test(p.providerName)
        && p.providerName.toLowerCase() === alias(Number(p.providerName.split("_").at(-1))).toLowerCase())))) reason = "已导入";
    const hasKey = Boolean(apiKey?.trim());
    const info = { key, displayName, baseUrl, model, active, target, hasKey, reason };
    const revision = createHash("sha256").update(JSON.stringify(info)).digest("hex");
    return { info: { ...info, revision }, apiKey };
  });
  return {
    candidates: candidates.map(v => v.info).sort((a, b) => Number(b.active) - Number(a.active)),
    selected(key = body.key, revision = body.revision): ProviderConfigInput {
      const item = candidates.find(v => v.info.key === key);
      if (!item || item.info.revision !== revision) throw new Error("配置已变化，请重新预览。");
      if (item.info.reason) throw new Error(item.info.reason);
      const { displayName, baseUrl, target, model } = item.info;
      return { type: "openai-compatible", providerName: target, displayName, baseUrl, apiKey: item.apiKey,
        models: model ? [model] : [], defaultModel: model, enabled: true };
    },
  };
}

/** 首启只继承当前项。在已有安装上不得因重启而重新添加、切换服务或改变会话绑定。 */
export async function inheritInitialCodexProvider(firstInstall: boolean, configPath: string, service: UnifiedProviderConfigService) {
  if (!firstInstall) return;
  const source = await readCodexImport({}, { configPath, existing: () => [] });
  const row = source.candidates.find(candidate => candidate.active);
  if (!row || row.reason) return;
  return service.create(source.selected(row.key, row.revision), { archiveName: row.key, initial: true });
}
