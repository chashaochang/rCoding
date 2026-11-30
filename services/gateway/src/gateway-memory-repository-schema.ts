import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { DEFAULT_MEMORY_SETTINGS } from "./gateway-memory-types.js";
import { initializeMemoryAccounting, initializeMemoryUseAccounting } from "./gateway-memory-repository-accounting.js";

export function initializeMemorySchema(db: DatabaseSync): void {
  const previousVersion = Number(db.prepare("PRAGMA user_version").get()!.user_version);
  if (previousVersion > 5) throw new Error("memory_schema_newer");
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, kind TEXT NOT NULL, scope TEXT NOT NULL, project_id TEXT, version INTEGER NOT NULL, updated_at TEXT NOT NULL, json TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS entries_scope ON entries(scope,project_id,kind,updated_at DESC);
    CREATE TABLE IF NOT EXISTS aliases (alias TEXT NOT NULL, entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE, PRIMARY KEY(alias,entry_id));
    CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(entry_id UNINDEXED,tokens, tokenize='unicode61');
    CREATE TABLE IF NOT EXISTS tombstones (key TEXT PRIMARY KEY, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS uses (session_id TEXT NOT NULL,turn_id TEXT NOT NULL,entry_id TEXT NOT NULL,version INTEGER NOT NULL,provider_id TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(session_id,turn_id,entry_id,version));
    CREATE INDEX IF NOT EXISTS uses_entry ON uses(entry_id);
    CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY,json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS project_paths (path TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id));
    CREATE TABLE IF NOT EXISTS bindings (session_id TEXT PRIMARY KEY,project_id TEXT REFERENCES projects(id));
    CREATE TABLE IF NOT EXISTS context_states (session_id TEXT PRIMARY KEY,json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY,dedupe_key TEXT NOT NULL UNIQUE,state TEXT NOT NULL,source_id TEXT NOT NULL,started_at TEXT,created_at TEXT NOT NULL,json TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS jobs_state ON jobs(state,created_at);
    CREATE INDEX IF NOT EXISTS jobs_source ON jobs(source_id);
    CREATE INDEX IF NOT EXISTS jobs_month ON jobs(started_at);
    CREATE TABLE IF NOT EXISTS job_sources (dedupe_key TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,source_id TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS job_sources_source ON job_sources(source_id,job_id);
    CREATE INDEX IF NOT EXISTS job_sources_job ON job_sources(job_id);
    CREATE INDEX IF NOT EXISTS entries_text_identity ON entries(scope,coalesce(project_id,''),json_extract(json,'$.text'));`);
  db.prepare("INSERT OR IGNORE INTO settings(id,json) VALUES(1,?)").run(JSON.stringify(DEFAULT_MEMORY_SETTINGS));
  db.exec("BEGIN IMMEDIATE");
  try {
    initializeMemoryAccounting(db,previousVersion); initializeMemoryUseAccounting(db,previousVersion);
    if (previousVersion < 4) {
      // 记忆属于 Gateway 所有者；旧候选的 Provider 白名单不再作为分域边界。
      const settings = JSON.parse(db.prepare("SELECT json FROM settings WHERE id=1").get()!.json as string);
      if (Object.hasOwn(settings, "allowedProviderIds")) {
        delete settings.allowedProviderIds; settings.revision++;
        db.prepare("UPDATE settings SET json=? WHERE id=1").run(JSON.stringify(settings));
      }
      if (!db.prepare("PRAGMA table_info(entries)").all().some(column => column.name === "expires_at")) db.exec("ALTER TABLE entries ADD COLUMN expires_at TEXT");
      db.exec("UPDATE entries SET expires_at=json_extract(json,'$.expiresAt'); CREATE INDEX IF NOT EXISTS entries_expiry ON entries(expires_at,kind,updated_at)");
    }
    if (previousVersion < 5) {
      // 逐来源账本让合并后的非首轮也能幂等和遗忘；旧单条任务保持原处理时机。
      db.exec("INSERT OR IGNORE INTO job_sources(dedupe_key,job_id,source_id) SELECT dedupe_key,id,source_id FROM jobs");
    }
    db.exec("PRAGMA user_version=5; COMMIT");
  }
  catch (error) { db.exec("ROLLBACK"); throw error; }
}

/** 中文单字与双字片段补齐 unicode61 的短词边界，英文、数字与路径片段共用索引。 */
export function memoryTokens(text: string): string[] {
  const normalized = text.normalize("NFKC").toLowerCase();
  const result = new Set<string>();
  for (const match of normalized.matchAll(/[\p{Script=Han}]+|[\p{L}\p{N}_]+/gu)) {
    const term = match[0];
    if (/\p{Script=Han}/u.test(term)) {
      const chars = [...term];
      for (let i = 0; i < chars.length; i++) {
        result.add(chars[i]);
        if (i + 1 < chars.length) result.add(chars[i] + chars[i + 1]);
      }
    } else result.add(term);
  }
  return [...result];
}

export function memoryMatch(text: string, mode: "AND" | "OR" = "OR"): string {
  // 不接受用户提供 FTS 运算符；管理搜索取词交集，运行时召回保留并集。
  // 最多 32 个查询词限制解析和候选成本。
  return memoryTokens(text).filter((term) => [...term].length > 1 || !/\p{Script=Han}/u.test(term)).slice(0, 32).map((term) => `"${term.replaceAll('"', '""')}"`).join(` ${mode} `) ||
    memoryTokens(text).slice(0, 8).map((term) => `"${term}"`).join(` ${mode} `);
}

export function memoryFingerprint(input: { scope: string; projectId: string | null; subject: string; text: string }): string {
  return `content:${createHash("sha256").update(JSON.stringify([input.scope,input.projectId,input.subject.trim(),input.text.trim()])).digest("hex")}`;
}

export function pageBounds(query?: { limit?: number; offset?: number }): { limit: number; offset: number } {
  return { limit: Math.max(1, Math.min(100, Math.trunc(query?.limit ?? 20) || 20)), offset: Math.max(0, Math.min(1_000_000, Math.trunc(query?.offset ?? 0) || 0)) };
}
