import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import type { TimelineItem } from "./agent-runtime-event.js";

export interface TimelineDiskPage { version: 2; id: number; items: TimelineItem[] }
export interface TimelineManifest { version: 2; sessionId: string; sequence: number; pages: number[] }

function locatorFile(directory: string, itemId: string): string {
  const digest = createHash("sha256").update(itemId).digest("hex");
  return path.join(directory, "locators", `${digest.slice(0, 3)}.jsonl`);
}

/** 轻量定位日志只在首次创建时追加；不会随同一条消息的流式更新反复增长。 */
export async function appendTimelineLocators(directory: string, items: TimelineItem[]): Promise<void> {
  const groups = new Map<string, string[]>();
  for (const item of items) {
    const file = locatorFile(directory, item.itemId);
    const lines = groups.get(file) ?? [];
    lines.push(JSON.stringify([item.itemId, item.firstSequence]));
    groups.set(file, lines);
  }
  if (!groups.size) return;
  await fsp.mkdir(path.join(directory, "locators"), { recursive: true });
  // 限制文件操作并发，不能用历史条目数放大线程池与打开文件数。
  const entries = [...groups];
  for (let offset = 0; offset < entries.length; offset += 4) {
    await Promise.all(entries.slice(offset, offset + 4).map(async ([file, lines]) => {
      await fsp.appendFile(file, `\n${lines.join("\n")}\n`, "utf8");
    }));
  }
}

export function findTimelineSequence(directory: string, itemId: string): number | undefined {
  const file = locatorFile(directory, itemId);
  let text: string;
  try {
    if (fs.statSync(file).size > 4 * 1024 * 1024) throw new Error("agent_timeline_locator_too_large");
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  let result: number | undefined;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line);
      if (Array.isArray(value) && value[0] === itemId && Number.isSafeInteger(value[1])) result = value[1];
    } catch { /* 中断追加的半行由 journal 重放补齐，忽略该半行。 */ }
  }
  return result;
}

export function timelinePageId(sequence: number): number {
  if (!Number.isSafeInteger(sequence) || sequence <= 0) throw new Error("agent_timeline_sequence_invalid");
  return Math.floor((sequence - 1) / 64);
}

/** 只读有大小上限的页，损坏文件不得静默替换为空历史。 */
export function readTimelineJson<T>(file: string, maxBytes: number): T | undefined {
  try {
    if (fs.statSync(file).size > maxBytes) throw new Error("agent_timeline_file_too_large");
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function atomicTimelineJson(file: string, value: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}-${randomUUID()}.tmp`;
  try {
    await fsp.writeFile(temporary, JSON.stringify(value), "utf8");
    await fsp.rename(temporary, file);
  } finally {
    await fsp.rm(temporary, { force: true });
  }
}
