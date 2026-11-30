import path from "node:path";
import { claudeCompletedTool } from "./claude-code-session-projection.js";
import type { SessionTimelineEntry } from "./session-history.js";
import {
  extractSessionChangeUpdates,
  type SessionChangedFile,
  type SessionChangesSummary,
  type SessionChangeUpdate,
} from "./session-changes.js";

const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 200;
const DEFAULT_PREVIEW_LIMIT = 5;
const MAX_TRACKED_TURNS = 128;
const MAX_TRACKED_TURN_PATHS = 8_192;
export const MAX_TURN_FILE_CHANGE_PREVIEW = 32;

export type SessionChangeIndexCompleteness =
  | "complete"
  | "bounded-recovery"
  | "partial";

export interface SessionIndexedChange extends SessionChangedFile {
  diffContentRef?: string;
  diffTruncated?: boolean;
  previousPath?: string;
  language: string;
  module: string;
}

export interface SessionChangeIndexSnapshot {
  version: 1;
  sessionId: string;
  files: Record<string, SessionIndexedChange>;
  turns?: Record<string, string[] | null>;
  turnFiles?: Record<string, SessionTurnFileChange[] | null>;
  updatedAt?: string;
  completeness: SessionChangeIndexCompleteness;
}

export interface SessionTurnFileChange {
  path: string;
  status: SessionChangedFile["status"];
  insertions: number;
  deletions: number;
  updatedAt: string;
}

export interface SessionTurnFileChanges {
  files: SessionTurnFileChange[];
  totalCount: number;
  truncated: boolean;
}

export interface SessionChangeListQuery {
  cursor?: string;
  limit?: number;
  status?: SessionChangedFile["status"];
  query?: string;
}

export interface SessionChangeListPage {
  files: SessionIndexedChange[];
  totalCount: number;
  cursor: string;
  nextCursor?: string;
  limit: number;
  completeness: SessionChangeIndexCompleteness;
}

export interface SessionChangeBreakdownItem {
  label: string;
  files: number;
  insertions: number;
  deletions: number;
}

export interface SessionChangeSummary extends SessionChangesSummary {
  completeness: SessionChangeIndexCompleteness;
  languages: SessionChangeBreakdownItem[];
  modules: SessionChangeBreakdownItem[];
}

interface SessionChangeState {
  files: Map<string, SessionIndexedChange>;
  turns: Map<string, Map<string, SessionTurnFileChange> | null>;
  turnPathTotal: number;
  diffs: Map<string, string>;
  insertions: number;
  deletions: number;
  updatedAt?: string;
  completeness: SessionChangeIndexCompleteness;
  seenClaudeTools: Set<string>;
}

function emptyState(): SessionChangeState {
  return {
    files: new Map(),
    turns: new Map(),
    turnPathTotal: 0,
    diffs: new Map(),
    insertions: 0,
    deletions: 0,
    completeness: "complete",
    seenClaudeTools: new Set(),
  };
}

function normalizeLimit(value: number | undefined): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_PAGE_LIMIT;
  }
  return Math.min(MAX_PAGE_LIMIT, Math.max(1, Math.floor(value ?? 0)));
}

function normalizeCursor(value: string | undefined): number {
  const parsed = Number.parseInt(value ?? "0", 10);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

function languageFromPath(filePath: string): string {
  const fileName = path.posix.basename(filePath).toLowerCase();
  if (fileName === "dockerfile") return "Dockerfile";
  if (fileName === "makefile") return "Makefile";
  const extension = path.posix.extname(fileName).slice(1);
  const labels: Record<string, string> = {
    c: "C",
    cc: "C++",
    cpp: "C++",
    cs: "C#",
    css: "CSS",
    dart: "Dart",
    go: "Go",
    h: "C/C++",
    html: "HTML",
    java: "Java",
    js: "JavaScript",
    json: "JSON",
    jsx: "JavaScript",
    kt: "Kotlin",
    kts: "Kotlin",
    md: "Markdown",
    php: "PHP",
    ps1: "PowerShell",
    py: "Python",
    rb: "Ruby",
    rs: "Rust",
    sh: "Shell",
    sql: "SQL",
    swift: "Swift",
    toml: "TOML",
    ts: "TypeScript",
    tsx: "TypeScript",
    vue: "Vue",
    xml: "XML",
    yaml: "YAML",
    yml: "YAML",
  };
  return labels[extension] ?? (extension ? extension.toUpperCase() : "其他");
}

function moduleFromPath(filePath: string): string {
  const [first = filePath] = filePath.split("/").filter(Boolean);
  return first || "根目录";
}

function sortFiles(files: Iterable<SessionIndexedChange>): SessionIndexedChange[] {
  return [...files].sort(
    (left, right) =>
      Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
      || left.path.localeCompare(right.path),
  );
}

function buildBreakdown(
  files: Iterable<SessionIndexedChange>,
  select: (file: SessionIndexedChange) => string,
): SessionChangeBreakdownItem[] {
  const items = new Map<string, SessionChangeBreakdownItem>();
  for (const file of files) {
    const label = select(file) || "其他";
    const item = items.get(label) ?? {
      label,
      files: 0,
      insertions: 0,
      deletions: 0,
    };
    item.files += 1;
    item.insertions += file.insertions;
    item.deletions += file.deletions;
    items.set(label, item);
  }
  return [...items.values()]
    .sort((left, right) =>
      right.files - left.files
      || right.insertions + right.deletions - left.insertions - left.deletions
      || left.label.localeCompare(right.label),
    )
    .slice(0, 6);
}

function mergeStatus(
  previous: Pick<SessionChangedFile, "status"> | undefined,
  update: SessionChangeUpdate,
): SessionChangedFile["status"] | "removed" {
  if (!previous) {
    return update.status;
  }
  if (previous.status === "added" && update.status === "modified") {
    return "added";
  }
  if (previous.status === "added" && update.status === "deleted") {
    return "removed";
  }
  if (previous.status === "deleted" && update.status === "added") {
    return "modified";
  }
  return update.status === "unknown" ? previous.status : update.status;
}

function turnFileChangeFromUpdate(
  update: SessionChangeUpdate,
  status: SessionChangedFile["status"],
  previous?: SessionTurnFileChange,
): SessionTurnFileChange {
  return {
    path: update.path,
    status,
    insertions: update.replaceDiff ? update.insertions : update.insertions || previous?.insertions || 0,
    deletions: update.replaceDiff ? update.deletions : update.deletions || previous?.deletions || 0,
    updatedAt: update.updatedAt || previous?.updatedAt || "",
  };
}

function sortTurnFileChanges(
  files: Iterable<SessionTurnFileChange>,
): SessionTurnFileChange[] {
  return [...files].sort(
    (left, right) =>
      Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
      || left.path.localeCompare(right.path),
  );
}

function isLargeDiff(diff: string): boolean {
  return diff.split("\n").length > 800 || Buffer.byteLength(diff, "utf8") > 40_000;
}

export class SessionChangeIndexStore {
  private readonly sessions = new Map<string, SessionChangeState>();

  record(sessionId: string, entry: SessionTimelineEntry): SessionChangeUpdate[] {
    const updates = extractSessionChangeUpdates(entry);
    const payload = entry.message.type === "session-output" ? entry.message.payload : null;
    const turnId = typeof payload?.jsonPayload?.turnId === "string"
      ? payload.jsonPayload.turnId.trim()
      : "";
    const tracksTurn = turnId && (
      updates.length > 0
      || payload?.eventType === "turn/started"
      || payload?.eventType === "turn/completed"
    );
    if (updates.length === 0 && !tracksTurn) {
      return [];
    }
    const state = this.sessions.get(sessionId) ?? emptyState();
    const claudeTool = claudeCompletedTool(entry.message);
    if (claudeTool) {
      if (state.seenClaudeTools.has(claudeTool.id)) return [];
      state.seenClaudeTools.add(claudeTool.id);
      // 重放保护只缓存身份，不保留正文；超出窗口后仍由 runtime 投影负责幂等。
      if (state.seenClaudeTools.size > 8192) state.seenClaudeTools.delete(state.seenClaudeTools.values().next().value!);
    }
    if (tracksTurn) {
      if (!state.turns.has(turnId)) {
        state.turns.set(turnId, new Map());
      }
      const files = state.turns.get(turnId);
      if (files) {
        const previousSize = files.size;
        for (const update of updates) {
          const renamed = update.previousPath && update.previousPath !== update.path
            ? files.get(update.previousPath)
            : undefined;
          if (update.previousPath && update.previousPath !== update.path) {
            files.delete(update.previousPath);
          }
          const previous = files.get(update.path) || renamed;
          const status = mergeStatus(previous, update);
          if (status === "removed") {
            files.delete(update.path);
          } else {
            files.set(
              update.path,
              turnFileChangeFromUpdate(update, status, previous),
            );
          }
        }
        state.turnPathTotal += files.size - previousSize;
        // 索引达到预算后将本轮标为未知，绝不显示截断后的错误计数。
        if (files.size > MAX_TRACKED_TURN_PATHS) {
          state.turnPathTotal -= files.size;
          state.turns.set(turnId, null);
        }
      }
      while (state.turns.size > MAX_TRACKED_TURNS
        || state.turnPathTotal > MAX_TRACKED_TURN_PATHS) {
        const oldest = state.turns.keys().next().value!;
        state.turnPathTotal -= state.turns.get(oldest)?.size || 0;
        state.turns.delete(oldest);
      }
    }
    for (const update of updates) {
      this.applyUpdate(state, update);
    }
    this.sessions.set(sessionId, state);
    return updates;
  }

  turnFileCounts(sessionId: string, turnIds: Iterable<string>): Record<string, number> {
    const turns = this.sessions.get(sessionId)?.turns;
    const counts: Record<string, number> = Object.create(null);
    if (!turns) return counts;
    for (const turnId of turnIds) {
      const files = turns.get(turnId);
      if (files) counts[turnId] = files.size;
    }
    return counts;
  }

  turnFileChanges(
    sessionId: string,
    turnIds: Iterable<string>,
    requestedLimit = MAX_TURN_FILE_CHANGE_PREVIEW,
  ): Record<string, SessionTurnFileChanges> {
    const turns = this.sessions.get(sessionId)?.turns;
    const summaries: Record<string, SessionTurnFileChanges> = {};
    if (!turns) return summaries;
    const limit = Math.min(
      MAX_TURN_FILE_CHANGE_PREVIEW,
      Math.max(1, Math.floor(requestedLimit || MAX_TURN_FILE_CHANGE_PREVIEW)),
    );
    for (const turnId of turnIds) {
      const files = turns.get(turnId);
      if (!files) continue;
      const sorted = sortTurnFileChanges(files.values());
      summaries[turnId] = {
        files: sorted.slice(0, limit).map((file) => ({ ...file })),
        totalCount: sorted.length,
        truncated: sorted.length > limit,
      };
    }
    return summaries;
  }

  getSummary(
    sessionId: string,
    previewLimit = DEFAULT_PREVIEW_LIMIT,
  ): SessionChangeSummary {
    const state = this.sessions.get(sessionId) ?? emptyState();
    const limit = Math.max(0, Math.floor(previewLimit));
    const files = sortFiles(state.files.values()).slice(0, limit);
    return {
      files,
      changedFilesCount: state.files.size,
      insertions: state.insertions,
      deletions: state.deletions,
      hasLargeDiff: [...state.files.values()].some((file) => file.hasLargeDiff),
      updatedAt: state.updatedAt,
      completeness: state.completeness,
      languages: buildBreakdown(state.files.values(), (file) => file.language),
      modules: buildBreakdown(state.files.values(), (file) => file.module),
    };
  }

  list(sessionId: string, query: SessionChangeListQuery = {}): SessionChangeListPage {
    const state = this.sessions.get(sessionId) ?? emptyState();
    const normalizedQuery = query.query?.trim().toLocaleLowerCase() ?? "";
    const filtered = sortFiles(state.files.values()).filter((file) => {
      if (query.status && file.status !== query.status) {
        return false;
      }
      return !normalizedQuery
        || file.path.toLocaleLowerCase().includes(normalizedQuery)
        || file.previousPath?.toLocaleLowerCase().includes(normalizedQuery);
    });
    const cursor = normalizeCursor(query.cursor);
    const limit = normalizeLimit(query.limit);
    const end = Math.min(filtered.length, cursor + limit);
    return {
      files: filtered.slice(cursor, end),
      totalCount: filtered.length,
      cursor: String(cursor),
      nextCursor: end < filtered.length ? String(end) : undefined,
      limit,
      completeness: state.completeness,
    };
  }

  getDiffSource(sessionId: string, filePath: string) {
    const file = this.sessions.get(sessionId)?.files.get(filePath);
    return { contentRef: file?.diffContentRef, truncated: file?.diffTruncated === true };
  }

  getDiff(sessionId: string, filePath: string): string | undefined {
    return this.sessions.get(sessionId)?.diffs.get(filePath);
  }

  setDiff(sessionId: string, filePath: string, diff: string): void {
    if (!diff) {
      return;
    }
    const state = this.sessions.get(sessionId) ?? emptyState();
    state.diffs.set(filePath, diff);
    this.sessions.set(sessionId, state);
  }

  seed(snapshot: SessionChangeIndexSnapshot): void {
    const state = emptyState();
    state.completeness = snapshot.completeness;
    state.updatedAt = snapshot.updatedAt;
    const snapshotTurnIds = [
      ...new Set([
        ...Object.keys(snapshot.turns || {}),
        ...Object.keys(snapshot.turnFiles || {}),
      ]),
    ].slice(-MAX_TRACKED_TURNS);
    for (const turnId of snapshotTurnIds) {
      const paths = snapshot.turns?.[turnId];
      const fileSummaries = snapshot.turnFiles?.[turnId];
      let restored: Map<string, SessionTurnFileChange> | null;
      if (paths === null || fileSummaries === null) {
        restored = null;
      } else if (Array.isArray(fileSummaries)) {
        restored = new Map(
          fileSummaries
            .filter((file) => file && typeof file.path === "string" && file.path.trim())
            .slice(0, MAX_TRACKED_TURN_PATHS)
            .map((file) => [file.path, {
              path: file.path,
              status: file.status || "unknown",
              insertions: Number(file.insertions) || 0,
              deletions: Number(file.deletions) || 0,
              updatedAt: file.updatedAt || "",
            }]),
        );
      } else if (Array.isArray(paths) && paths.length <= MAX_TRACKED_TURN_PATHS) {
        restored = new Map(paths.map((filePath) => [filePath, {
          path: filePath,
          status: "unknown" as const,
          insertions: 0,
          deletions: 0,
          updatedAt: "",
        }]));
      } else {
        restored = null;
      }
      state.turns.set(turnId, restored);
      state.turnPathTotal += restored?.size || 0;
      while (state.turnPathTotal > MAX_TRACKED_TURN_PATHS) {
        const oldest = state.turns.keys().next().value!;
        state.turnPathTotal -= state.turns.get(oldest)?.size || 0;
        state.turns.delete(oldest);
      }
    }
    for (const file of Object.values(snapshot.files)) {
      state.files.set(file.path, { ...file });
      state.insertions += file.insertions;
      state.deletions += file.deletions;
    }
    this.sessions.set(snapshot.sessionId, state);
  }

  snapshot(sessionId: string): SessionChangeIndexSnapshot | undefined {
    const state = this.sessions.get(sessionId);
    if (!state) {
      return undefined;
    }
    return {
      version: 1,
      sessionId,
      files: Object.fromEntries(
        [...state.files.entries()]
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([filePath, file]) => [filePath, { ...file }]),
      ),
      turns: Object.fromEntries(
        [...state.turns.entries()].map(([turnId, files]) => [turnId, files ? [...files.keys()] : null]),
      ),
      turnFiles: Object.fromEntries(
        [...state.turns.entries()].map(([turnId, files]) => [
          turnId,
          files ? sortTurnFileChanges(files.values()).map((file) => ({ ...file })) : null,
        ]),
      ),
      updatedAt: state.updatedAt,
      completeness: state.completeness,
    };
  }

  markCompleteness(
    sessionId: string,
    completeness: SessionChangeIndexCompleteness,
  ): void {
    const state = this.sessions.get(sessionId) ?? emptyState();
    state.completeness = completeness;
    this.sessions.set(sessionId, state);
  }

  has(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  delete(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  private applyUpdate(state: SessionChangeState, update: SessionChangeUpdate): void {
    if (update.previousPath && update.previousPath !== update.path) {
      const renamed = state.files.get(update.previousPath);
      if (renamed) {
        state.insertions -= renamed.insertions;
        state.deletions -= renamed.deletions;
        state.files.delete(update.previousPath);
        state.diffs.delete(update.previousPath);
      }
    }

    const previous = state.files.get(update.path);
    const status = mergeStatus(previous, update);
    if (status === "removed") {
      if (previous) {
        state.insertions -= previous.insertions;
        state.deletions -= previous.deletions;
      }
      state.files.delete(update.path);
      state.diffs.delete(update.path);
      state.updatedAt = update.updatedAt || state.updatedAt;
      return;
    }

    if (previous) {
      state.insertions -= previous.insertions;
      state.deletions -= previous.deletions;
    }
    const diff = update.replaceDiff ? update.diff : update.diff || state.diffs.get(update.path) || "";
    const insertions = update.diff || update.replaceDiff ? update.insertions : (update.insertions || previous?.insertions || 0);
    const deletions = update.diff || update.replaceDiff ? update.deletions : (update.deletions || previous?.deletions || 0);
    const next: SessionIndexedChange = {
      path: update.path,
      previousPath: update.previousPath ?? previous?.previousPath,
      status,
      insertions,
      deletions,
      hasLargeDiff: update.diffTruncated === true || (diff ? isLargeDiff(diff) : update.replaceDiff ? false : previous?.hasLargeDiff ?? false),
      ...(update.diffContentRef ? { diffContentRef: update.diffContentRef } : {}),
      ...(update.diffTruncated ? { diffTruncated: true } : {}),
      summary: `${insertions} 增 / ${deletions} 删`,
      updatedAt: update.updatedAt || previous?.updatedAt || "",
      language: languageFromPath(update.path),
      module: moduleFromPath(update.path),
    };
    state.files.set(update.path, next);
    if (update.diff || update.replaceDiff) state.diffs.set(update.path, update.diff);
    state.insertions += next.insertions;
    state.deletions += next.deletions;
    state.updatedAt = next.updatedAt || state.updatedAt;
  }
}
