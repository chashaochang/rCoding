import fs from "node:fs/promises";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { AssistantSessionRuntime } from "./assistant-session-runtime.js";

export interface SearchEvidence {
  topic: string;
  query: string;
  searchedAt: string;
  sources: string[];
  excerpt: string;
}
const MAX_BYTES = 128 * 1024;
const MAX_AGE = 24 * 60 * 60 * 1000;
export const EVIDENCE_FRESH_MS = 30 * 60 * 1000;

export function searchEvidence(query: string, result: unknown, topic: string, now = new Date()): SearchEvidence | undefined {
  if (!result || typeof result !== "object") return undefined;
  const value = result as Record<string, any>;
  if (value.isError || value.error) return undefined;
  const excerpt = (Array.isArray(value.content) ? value.content.filter((part: any) => part?.type === "text")
    .map((part: any) => String(part.text ?? "")).join("\n") : "").slice(0, 128_000);
  const sources: string[] = [];
  for (const match of excerpt.matchAll(/https?:\/\/[^\s<>"')\]}]+/g)) {
    try {
      const url = new URL(match[0]);
      if (!url.username && !url.password && url.href.length <= 2048 && !sources.includes(url.href)) sources.push(url.href);
    } catch { /* 非完整链接不作为来源。 */ }
    if (sources.length >= 8) break;
  }
  if (!sources.length) return undefined;
  return { topic, query: query.slice(0, 2000), searchedAt: now.toISOString(), sources, excerpt: excerpt.slice(0, 6000) };
}

/** 每个私有会话保存有限证据，不把大段工具正文塞进全局 sessions.json。 */
export class AssistantSearchEvidenceStore {
  constructor(private readonly files: AssistantSessionRuntime) {}

  async read(sessionId: string, providerId: string): Promise<SearchEvidence[]> {
    let handle: fs.FileHandle | undefined;
    try {
      const file = path.join(this.files.workspacePath(sessionId), "search-evidence.json");
      handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > MAX_BYTES) return [];
      // 即使检查大小后文件被替换或增长，读取内存也不能突破单文件预算。
      const buffer = Buffer.alloc(MAX_BYTES + 1);
      let size = 0;
      while (size < buffer.length) {
        const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size > MAX_BYTES) return [];
      const value = JSON.parse(buffer.toString("utf8", 0, size));
      // 分支复制的文件不能携带分支点之后或其他 Provider 的检索结果。
      if (value.sessionId !== sessionId || value.providerId !== providerId || !Array.isArray(value.entries)) return [];
      return value.entries.slice(-8).filter((entry: SearchEvidence) => entry && typeof entry.topic === "string"
        && entry.topic.length <= 128 && typeof entry.query === "string" && entry.query.length <= 2000
        && typeof entry.excerpt === "string" && entry.excerpt.length <= 6000
        && Array.isArray(entry.sources) && entry.sources.length > 0 && entry.sources.length <= 8 && entry.sources.every((url) => typeof url === "string" && url.length <= 2048 && /^https?:\/\//.test(url))
        && Number.isFinite(Date.parse(entry.searchedAt)) && Date.now() - Date.parse(entry.searchedAt) >= 0
        && Date.now() - Date.parse(entry.searchedAt) <= MAX_AGE);
    } catch { return []; }
    finally { await handle?.close(); }
  }

  async save(sessionId: string, providerId: string, entries: SearchEvidence[]): Promise<void> {
    const directory = await this.files.ensureWorkspace(sessionId);
    const saved = entries.slice(-8);
    const encode = () => JSON.stringify({ sessionId, providerId, entries: saved });
    while (saved.length && Buffer.byteLength(encode()) > MAX_BYTES) saved.shift();
    const temporary = path.join(directory, `.search-evidence-${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, encode(), { mode: 0o600, flag: "wx" });
      await fs.rename(temporary, path.join(directory, "search-evidence.json"));
    } finally { await fs.rm(temporary, { force: true }); }
  }
}
