import { randomUUID } from "node:crypto";
import type { MemoryEntryInput, MemoryResource, MemorySource } from "./gateway-memory-types.js";

export class MemoryValidationError extends Error {
  constructor(message: string, readonly code = "memory_invalid", readonly status = 400) { super(message); }
}
export function memoryRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new MemoryValidationError("请求格式不正确");
  return value as Record<string, unknown>;
}
export function memoryString(value: unknown, max: number, required = true): string {
  if (typeof value !== "string" || value.length > max || (required && !value.trim()) || value.includes("\0")) {
    throw new MemoryValidationError("文本为空或超过允许长度");
  }
  return value.trim();
}
export function memoryInteger(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new MemoryValidationError(`数值应在 ${min} 至 ${max} 之间`);
  }
  return value;
}
/** 采用 UTF-8 字节数作保守估算；与 Provider 实际 usage 分开统计。 */
export function estimateMemoryTokens(text: string): number { return Buffer.byteLength(text, "utf8"); }
export function limitMemoryText(text: string, budget: number): string {
  if (estimateMemoryTokens(text) <= budget) return text;
  let result = "", size = 0;
  for (const character of text) {
    size += Buffer.byteLength(character, "utf8");
    if (size > budget) break;
    result += character;
  }
  return result;
}
/** 输入模型前先去掉常见凭据；引用变量名和本地凭据位置可保留。 */
export function redactMemorySecrets(text: string): string {
  return text
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/gi, "[已隐藏私钥]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{16,}|AKIA[A-Z0-9]{16})\b/g, "[已隐藏凭据]")
    .replace(/([a-z][a-z0-9+.-]{1,30}:\/\/)[^\s/:@]+:[^\s/@]+@/gi, "$1[已隐藏凭据]@")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [已隐藏凭据]")
    .replace(/\bsshpass\s+-p\s*(?:"[^"]*"|'[^']*'|[^\s]+)/gi, "sshpass -p [已隐藏凭据]")
    // “BUILD_PASSWORD 中。”是变量位置引用；方位词以标点结束时不当作凭据值。
    .replace(/((?:password|token|密码|口令|令牌|密钥)[ \t]+)(?!(?:见|位于|在|保存|存放|引用|(?:中|里)(?:[。；，,.!?\s]|$)|\bin\b|\bat\b|\bfrom\b))["']?[^\s\n,;，；"']+["']?/gi, "$1[已隐藏凭据]")
    .replace(/((?:[A-Z0-9_]*(?:PASSWORD|TOKEN|SECRET|API_KEY|PRIVATE_KEY)|api[_ -]?key|password|token|密码|口令|令牌|密钥)\s*(?:[:=：]|\bis\b|是|为)\s*)["']?[^\s\n,;，；"']+["']?/gi, "$1[已隐藏凭据]");
}
export function assertNoMemorySecrets(text: string): void {
  if (redactMemorySecrets(text) !== text) throw new MemoryValidationError("请移除密码、令牌或密钥正文，只保留凭据位置引用");
}
/** 未明确全局适用的项目事实不能因尚未绑定工作区而变成个人规则。 */
export function hasProjectSpecificMemory(text: string): boolean {
  return /项目|仓库|代码库|工作区|\b(?:project|repo(?:sitory)?|workspace)\b/iu.test(text)
    && !/(?:所有|全部|任何).{0,3}(?:项目|仓库)|\b(?:all|every)\s+(?:projects?|repositories)\b/iu.test(text);
}
export function manualMemorySource(role: MemorySource["role"], excerpt: string): MemorySource {
  return { eventId: randomUUID(), role, excerpt: limitMemoryText(excerpt, 1000), observedAt: new Date().toISOString() };
}
function dateOrNull(value: unknown): string | null {
  if (value == null || value === "") return null;
  const text = memoryString(value, 64);
  if (!Number.isFinite(Date.parse(text))) throw new MemoryValidationError("日期格式不正确");
  return new Date(text).toISOString();
}
export function validateMemoryEntry(value: unknown, source?: MemorySource): MemoryEntryInput {
  const row = memoryRecord(value);
  if (!["preference", "resource", "decision", "experience", "temporary"].includes(String(row.kind))) throw new MemoryValidationError("请选择记忆类型");
  if (row.scope !== "personal" && row.scope !== "project") throw new MemoryValidationError("请选择适用范围");
  const projectId = row.scope === "project" ? memoryString(row.projectId, 128) : null;
  const text = memoryString(row.text, 2000), subject = memoryString(row.subject, 160);
  if (Buffer.byteLength(text) > 4096) throw new MemoryValidationError("单条记忆过长，请拆成独立事实");
  if (row.aliases !== undefined && !Array.isArray(row.aliases)) throw new MemoryValidationError("别名应为列表");
  const aliases = (row.aliases ?? []) as unknown[];
  if (aliases.length > 12) throw new MemoryValidationError("别名最多 12 个");
  let resource: MemoryResource | undefined;
  if (row.resource != null) {
    const r = memoryRecord(row.resource);
    if (row.kind !== "resource" || !["server", "service"].includes(String(r.type))) throw new MemoryValidationError("资源类型不正确");
    resource = { type: r.type as MemoryResource["type"], name: memoryString(r.name, 120) };
    for (const key of ["address", "username", "directory", "credentialRef", "environment", "relatedResourceId"] as const) {
      if (r[key] != null && r[key] !== "") resource[key] = memoryString(r[key], key === "directory" ? 1024 : 256);
    }
  }
  const result: MemoryEntryInput = {
    kind: row.kind as MemoryEntryInput["kind"], scope: row.scope, projectId,
    text, subject, aliases: [...new Set(aliases.map(v => memoryString(v, 100)))],
    source: source ?? manualMemorySource("manual", text),
    ...(resource ? { resource } : {}), expiresAt: dateOrNull(row.expiresAt),
    // 自动提取不能仅因模型声称验证过就设置 verifiedAt。
    verifiedAt: source && source.role !== "manual" ? null : dateOrNull(row.verifiedAt),
  };
  assertNoMemorySecrets(JSON.stringify(result));
  return result;
}
