import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { workerData } from "node:worker_threads";
import { AgentTimelineStore, readLegacyTimelineManifest, resolveAgentTimelineSessionPaths } from "./agent-timeline-store.js";
import { atomicTimelineJson, readTimelineJson, type TimelineDiskPage } from "./agent-timeline-page-storage.js";
import type { TimelineItem } from "./agent-runtime-event.js";

/** 仅在迁移 worker 中执行。原 index/log 不修改、不删除，失败可重试。 */
export async function migrateLegacyTimeline(root: string, sessionId: string): Promise<void> {
  const paths = resolveAgentTimelineSessionPaths(root, sessionId);
  // 失败重试只清理未完成的 v3 输出；v1/v2 源文件始终保留。
  await fsp.rm(paths.manifestPath, { force: true });
  await fsp.rm(path.join(paths.directoryPath, "segments"), { recursive: true, force: true });
  await fsp.rm(paths.migratedPath, { force: true });
  const store = new AgentTimelineStore(root, { legacyImport: true, maxCacheBytes: 2 * 1024 * 1024 });
  let count = 0;
  let maxSequence = 0;
  const append = async (item: TimelineItem, assumeNew = false) => {
    if (item.sessionId !== sessionId) throw new Error("agent_timeline_migration_session_mismatch");
    maxSequence = Math.max(maxSequence, item.lastSequence);
    store.append({ sessionId, sequence: item.lastSequence, item }, { terminal: true, assumeNew });
    if (++count % 64 === 0 || store.stats().pendingBytes > 1024 * 1024) await store.flush();
  };

  const v2 = readLegacyTimelineManifest(paths.legacyManifestPath);
  if (v2) {
    if (v2.version !== 2 || v2.sessionId !== sessionId || !Array.isArray(v2.pages)) {
      throw new Error("agent_timeline_migration_v2_manifest_invalid");
    }
    const journal = readTimelineJson<{ page: TimelineDiskPage }>(paths.legacyJournalPath, 16 * 1024 * 1024);
    const pageIds = [...new Set([...v2.pages, ...(journal ? [journal.page.id] : [])])].sort((left, right) => left - right);
    for (const pageId of pageIds) {
      const disk = readTimelineJson<TimelineDiskPage>(path.join(paths.directoryPath, "pages", `${pageId}.json`), 16 * 1024 * 1024);
      if ((!disk && journal?.page.id !== pageId) || (disk && (disk.version !== 2 || disk.id !== pageId || !Array.isArray(disk.items)))) {
        throw new Error("agent_timeline_migration_v2_page_invalid");
      }
      const items = new Map((disk?.items ?? []).map((item) => [item.itemId, item]));
      if (journal?.page.id === pageId) {
        for (const item of journal.page.items) {
          const current = items.get(item.itemId);
          if (!current || current.lastSequence < item.lastSequence) items.set(item.itemId, item);
        }
      }
      for (const item of [...items.values()].sort((left, right) => left.firstSequence - right.firstSequence)) await append(item, true);
    }
  } else {
    if (fs.existsSync(paths.indexPath)) {
      for await (const item of legacyIndexItems(paths.indexPath)) await append(item, true);
    }
    if (fs.existsSync(paths.logPath)) {
      let pending = "";
      for await (const chunk of fs.createReadStream(paths.logPath, { encoding: "utf8", highWaterMark: 64 * 1024 })) {
        pending += chunk;
        if (pending.length > 8 * 1024 * 1024) throw new Error("agent_timeline_migration_record_too_large");
        let end: number;
        while ((end = pending.indexOf("\n")) >= 0) {
          const line = pending.slice(0, end).trim();
          pending = pending.slice(end + 1);
          if (!line) continue;
          const record = JSON.parse(line);
          if (record.sessionId !== sessionId || !record.item) throw new Error("agent_timeline_migration_log_invalid");
          await append(record.item);
        }
      }
      // v1 最后一条没有换行的半条记录不属于已提交日志，原文件仍保留以便人工恢复。
    }
  }
  await store.close();
  const verification = new AgentTimelineStore(root, { legacyImport: true });
  if (verification.sequence(sessionId) < maxSequence) throw new Error("agent_timeline_migration_verification_failed");
  await verification.close();
  await atomicTimelineJson(paths.migratedPath, { version: 3, sessionId, completedAt: new Date().toISOString() });
}

async function* legacyIndexItems(file: string): AsyncGenerator<TimelineItem> {
  let header = "", started = false, finished = false;
  let buffer = "", depth = 0, quoted = false, escaped = false;
  for await (let chunk of fs.createReadStream(file, { encoding: "utf8", highWaterMark: 64 * 1024 })) {
    if (!started) {
      header += chunk;
      const match = /"items"\s*:\s*\[/.exec(header);
      if (!match) {
        if (header.length > 64 * 1024) throw new Error("agent_timeline_migration_index_invalid");
        continue;
      }
      chunk = header.slice(match.index + match[0].length);
      header = "";
      started = true;
    }
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') quoted = false;
      } else if (ch === '"') quoted = true;
      else if (ch === "{" || ch === "[") depth++;
      else if (ch === "}" || (ch === "]" && depth > 0)) depth--;
      else if (depth === 0 && (ch === "," || ch === "]")) {
        buffer += chunk.slice(start, i);
        if (buffer.trim()) yield JSON.parse(buffer) as TimelineItem;
        buffer = "";
        start = i + 1;
        if (ch === "]") { finished = true; break; }
      }
    }
    if (finished) break;
    buffer += chunk.slice(start);
    if (buffer.length > 8 * 1024 * 1024) throw new Error("agent_timeline_migration_item_too_large");
  }
  if (!started || !finished) throw new Error("agent_timeline_migration_index_incomplete");
}

if (workerData?.root && workerData?.sessionId) await migrateLegacyTimeline(workerData.root, workerData.sessionId);
