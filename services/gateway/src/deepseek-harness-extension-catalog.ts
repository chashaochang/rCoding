import type { GatewayExtensionList } from "./codex-extension-service.js";
import type { DeepSeekHarnessAgentPresetCatalog } from "./deepseek-harness-agent-preset.js";
import type { GatewayRuntimeExtensionItem } from "./extension-center-types.js";
import type { DeepSeekHarnessProviderConfig } from "./provider-config.js";
import { DeepSeekHarnessAuth } from "./deepseek-harness-auth.js";

const HTTP_TIMEOUT_MS = 5_000;
const MAX_BOOT_HTML_BYTES = 2 * 1024 * 1024;
const MAX_PLUGINS = 200;
const MAX_SKILLS = 500;
const MAX_ID_CHARS = 240;
const MAX_REVISION_CHARS = 160;
const MAX_NAME_CHARS = 240;
const MAX_DESCRIPTION_CHARS = 800;
const DSH_BOOT_MARKER = 'globalThis["__DSH_BOOT__"]';

export interface DeepSeekHarnessExtensionRuntime {
  listAgentPresets(
    providerConfig: DeepSeekHarnessProviderConfig,
    forceRefresh?: boolean,
  ): Promise<DeepSeekHarnessAgentPresetCatalog>;
  listSkills(
    providerConfig: DeepSeekHarnessProviderConfig,
    sessionId: string,
  ): Promise<unknown>;
}

export interface DeepSeekHarnessExtensionCatalogOptions {
  fetch?: typeof fetch;
  requestTimeoutMs?: number;
}

export class DeepSeekHarnessExtensionCatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeepSeekHarnessExtensionCatalogError";
  }
}

/**
 * DeepSeek Harness 扩展目录只读取已经公开给 Web Console 的安全元数据。
 * 插件页面、RPC 响应和文本字段均设置上限，避免远端异常内容放大内存或泄露实现细节。
 */
export class DeepSeekHarnessExtensionCatalog {
  private readonly auth: DeepSeekHarnessAuth;
  constructor(
    private readonly runtime: DeepSeekHarnessExtensionRuntime,
    private readonly options: DeepSeekHarnessExtensionCatalogOptions = {},
  ) { this.auth = new DeepSeekHarnessAuth(options); }

  async listPlugins(
    providerConfig: DeepSeekHarnessProviderConfig,
    _forceRefresh = false,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>> {
    const baseUrl = normalizeHttpBaseUrl(providerConfig.baseUrl);
    if (!baseUrl) {
      throw new DeepSeekHarnessExtensionCatalogError(
        "DeepSeek Harness 插件目录只支持 HTTP 或 HTTPS 地址。",
      );
    }
    let response: Response;
    try {
      response = await this.auth.fetch(providerConfig, "/", {
        method: "GET",
        headers: { Accept: "text/html" },
        signal: AbortSignal.timeout(
          this.options.requestTimeoutMs ?? HTTP_TIMEOUT_MS,
        ),
      });
    } catch {
      throw new DeepSeekHarnessExtensionCatalogError(
        "无法读取 DeepSeek Harness 插件清单。",
      );
    }
    if (!response.ok) {
      throw new DeepSeekHarnessExtensionCatalogError(
        `DeepSeek Harness 插件清单请求失败（HTTP ${response.status}）。`,
      );
    }

    const html = await readBoundedText(response, MAX_BOOT_HTML_BYTES);
    const boot = parseBootPayload(html);
    const entries = Array.isArray(boot.entries) ? boot.entries : [];
    const items: GatewayRuntimeExtensionItem[] = [];
    for (const value of entries) {
      if (items.length >= MAX_PLUGINS) break;
      const entry = asRecord(value);
      const id = boundedString(entry?.id, MAX_ID_CHARS);
      if (!id || id.includes("\0")) continue;
      const revision = safeRevision(entry?.rev);
      items.push({
        kind: "deepseek-plugin",
        id,
        name: id,
        enabled: true,
        ...(revision ? { revision } : {}),
        scope: "deployment",
      });
    }
    return {
      items,
      truncated: entries.length > MAX_PLUGINS,
      errors: [],
    };
  }

  async listAgentPresets(
    providerConfig: DeepSeekHarnessProviderConfig,
    forceRefresh = false,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>> {
    let catalog: DeepSeekHarnessAgentPresetCatalog;
    try {
      catalog = await this.runtime.listAgentPresets(
        providerConfig,
        forceRefresh,
      );
    } catch {
      throw new DeepSeekHarnessExtensionCatalogError(
        "无法读取 DeepSeek Harness Agent 模式。",
      );
    }
    const items = catalog.presets.slice(0, MAX_PLUGINS).map((preset) => ({
      kind: "deepseek-agent-preset" as const,
      id: preset.id,
      name: preset.name,
      ...(preset.description ? { description: preset.description } : {}),
      isDefault: preset.isDefault,
      authorable: catalog.authorable,
    }));
    return {
      items,
      truncated: catalog.presets.length > MAX_PLUGINS,
      errors: [],
    };
  }

  async listSkills(
    providerConfig: DeepSeekHarnessProviderConfig,
    sessionId: string,
  ): Promise<GatewayExtensionList<GatewayRuntimeExtensionItem>> {
    let value: unknown;
    try {
      value = await this.runtime.listSkills(providerConfig, sessionId);
    } catch {
      throw new DeepSeekHarnessExtensionCatalogError(
        "无法读取 DeepSeek Harness Skills。",
      );
    }
    const record = asRecord(value);
    const skills = Array.isArray(record?.skills) ? record.skills : [];
    const items: GatewayRuntimeExtensionItem[] = [];
    for (const value of skills) {
      if (items.length >= MAX_SKILLS) break;
      const skill = asRecord(value);
      const name = boundedString(skill?.name, MAX_NAME_CHARS);
      if (!name || name.includes("\0")) continue;
      const description = boundedString(
        skill?.description,
        MAX_DESCRIPTION_CHARS,
      );
      items.push({
        kind: "deepseek-skill",
        id: name,
        name,
        ...(description ? { description } : {}),
        modelInvocable: skill?.modelInvocable === true,
      });
    }
    return {
      items,
      truncated: skills.length > MAX_SKILLS,
      errors: [],
    };
  }
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new DeepSeekHarnessExtensionCatalogError(
      "DeepSeek Harness 页面超过读取上限。",
    );
  }
  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw new DeepSeekHarnessExtensionCatalogError(
        "DeepSeek Harness 页面超过读取上限。",
      );
    }
    return new TextDecoder().decode(buffer);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw new DeepSeekHarnessExtensionCatalogError(
        "DeepSeek Harness 页面超过读取上限。",
      );
    }
    chunks.push(value);
  }
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

function parseBootPayload(html: string): Record<string, unknown> {
  const markerIndex = html.indexOf(DSH_BOOT_MARKER);
  if (markerIndex < 0) {
    throw new DeepSeekHarnessExtensionCatalogError(
      "DeepSeek Harness 页面未包含插件清单。",
    );
  }
  const assignmentIndex = html.indexOf("=", markerIndex + DSH_BOOT_MARKER.length);
  const objectStart = assignmentIndex >= 0 ? html.indexOf("{", assignmentIndex + 1) : -1;
  if (assignmentIndex < 0 || objectStart < 0) {
    throw new DeepSeekHarnessExtensionCatalogError(
      "DeepSeek Harness 插件清单格式无效。",
    );
  }
  const objectEnd = findJsonObjectEnd(html, objectStart);
  if (objectEnd < 0) {
    throw new DeepSeekHarnessExtensionCatalogError(
      "DeepSeek Harness 插件清单格式无效。",
    );
  }
  try {
    const parsed = JSON.parse(html.slice(objectStart, objectEnd + 1));
    const record = asRecord(parsed);
    if (!record) throw new Error("invalid_boot_payload");
    return record;
  } catch {
    throw new DeepSeekHarnessExtensionCatalogError(
      "DeepSeek Harness 插件清单格式无效。",
    );
  }
}

function findJsonObjectEnd(value: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < value.length; index += 1) {
    const char = value[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function normalizeHttpBaseUrl(value: string | undefined): string | undefined {
  try {
    const url = new URL(value?.trim() ?? "");
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    url.hash = "";
    url.search = "";
    return url.toString().replace(/\/+$/, "");
  } catch {
    return undefined;
  }
}

function safeRevision(value: unknown): string | undefined {
  const revision = boundedString(value, MAX_REVISION_CHARS);
  return revision && /^[a-zA-Z0-9._-]+$/.test(revision)
    ? revision
    : undefined;
}

function boundedString(value: unknown, maxChars: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized && normalized.length <= maxChars ? normalized : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}
