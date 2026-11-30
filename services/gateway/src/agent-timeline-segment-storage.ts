import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { TimelineItem } from "./agent-runtime-event.js";
import {
  applyTimelineSegmentRecord,
  isTimelineSegmentRecord,
  type TimelineSegmentRecord,
} from "./agent-timeline-segment-format.js";
import { atomicTimelineJson, readTimelineJson } from "./agent-timeline-page-storage.js";

export interface TimelineSegmentDescriptor {
  id: number;
  bytes: number;
  closed: boolean;
  firstSequence: number;
  lastSequence: number;
  createdMinSequence?: number;
  createdMaxSequence?: number;
}

export interface TimelineSegmentManifest {
  version: 3;
  sessionId: string;
  sequence: number;
  activeSegmentId: number;
  segments: TimelineSegmentDescriptor[];
}

export interface TimelineSegmentItemIndex {
  segmentId: number;
  itemId: string;
  firstSequence: number;
  lastSequence: number;
  originSegmentId: number;
  snapshotOffset: number;
  snapshotLength: number;
  mutationOffsets: Array<[offset: number, length: number]>;
  terminal: boolean;
}

export interface TimelineSegmentIndex extends TimelineSegmentDescriptor {
  version: 3;
  sessionId: string;
  items: TimelineSegmentItemIndex[];
}

export type TimelineAppendFile = (file: string, data: string, encoding: BufferEncoding) => Promise<void>;

const MAX_RECORD_BYTES = 8 * 1024 * 1024;
const MAX_INDEX_BYTES = 32 * 1024 * 1024;
const itemLookups = new WeakMap<TimelineSegmentIndex, Map<string, TimelineSegmentItemIndex>>();

export function timelineSegmentFile(directory: string, id: number): string {
  return path.join(directory, "segments", `${segmentName(id)}.jsonl`);
}

export function timelineSegmentIndexFile(directory: string, id: number): string {
  return path.join(directory, "segments", `${segmentName(id)}.idx.json`);
}

export async function appendTimelineSegmentBatch(
  directory: string,
  id: number,
  serializedRecords: string[],
  sync: boolean,
  appendFile: TimelineAppendFile = async (file, data, encoding) => await fsp.appendFile(file, data, encoding),
): Promise<number> {
  if (!serializedRecords.length) return 0;
  const file = timelineSegmentFile(directory, id);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const payload = `${serializedRecords.join("\n")}\n`;
  const bytes = Buffer.byteLength(payload, "utf8");
  await appendFile(file, payload, "utf8");
  if (sync) {
    const handle = await fsp.open(file, "r+");
    try { await handle.sync(); } finally { await handle.close(); }
  }
  return bytes;
}

export function createEmptyTimelineSegmentIndex(
  sessionId: string,
  id: number,
): TimelineSegmentIndex {
  return {
    version: 3,
    sessionId,
    id,
    bytes: 0,
    closed: false,
    firstSequence: 0,
    lastSequence: 0,
    items: [],
  };
}

export function indexTimelineSegmentRecord(
  index: TimelineSegmentIndex,
  record: TimelineSegmentRecord,
  offset: number,
  length: number,
): void {
  if (length <= 0 || length > MAX_RECORD_BYTES) throw new Error("agent_timeline_record_too_large");
  const lookup = timelineSegmentItemLookup(index);
  let entry = lookup.get(recordItemId(record));
  if (record.type === "snapshot") {
    if (record.item.sessionId !== index.sessionId) throw new Error("agent_timeline_segment_session_mismatch");
    entry ??= {
      segmentId: index.id,
      itemId: record.item.itemId,
      firstSequence: record.item.firstSequence,
      lastSequence: record.sequence,
      originSegmentId: record.originSegmentId,
      snapshotOffset: offset,
      snapshotLength: length,
      mutationOffsets: [],
      terminal: record.terminal,
    };
    entry.firstSequence = record.item.firstSequence;
    entry.lastSequence = record.sequence;
    entry.originSegmentId = record.originSegmentId;
    entry.snapshotOffset = offset;
    entry.snapshotLength = length;
    entry.mutationOffsets = [];
    entry.terminal = record.terminal;
    if (!lookup.has(entry.itemId)) {
      index.items.push(entry);
      lookup.set(entry.itemId, entry);
    }
  } else {
    if (!entry) throw new Error("agent_timeline_mutation_base_missing");
    if (entry.firstSequence !== record.firstSequence || entry.originSegmentId !== record.originSegmentId) {
      throw new Error("agent_timeline_mutation_identity_mismatch");
    }
    entry.lastSequence = record.sequence;
    entry.mutationOffsets.push([offset, length]);
  }
  index.firstSequence = index.firstSequence === 0
    ? record.sequence
    : Math.min(index.firstSequence, record.sequence);
  index.lastSequence = Math.max(index.lastSequence, record.sequence);
  if (record.originSegmentId === index.id) {
    const firstSequence = record.type === "snapshot" ? record.item.firstSequence : record.firstSequence;
    index.createdMinSequence = index.createdMinSequence === undefined
      ? firstSequence : Math.min(index.createdMinSequence, firstSequence);
    index.createdMaxSequence = index.createdMaxSequence === undefined
      ? firstSequence : Math.max(index.createdMaxSequence, firstSequence);
  }
  index.bytes = Math.max(index.bytes, offset + length + 1);
}

export function findTimelineSegmentItemIndex(
  index: TimelineSegmentIndex,
  itemId: string,
): TimelineSegmentItemIndex | undefined {
  return timelineSegmentItemLookup(index).get(itemId);
}

/** 异常退出只扫描最后一个活跃分段；没有换行的尾部记录不视为已提交。 */
export function scanTimelineSegment(
  directory: string,
  sessionId: string,
  id: number,
): TimelineSegmentIndex {
  const file = timelineSegmentFile(directory, id);
  const index = createEmptyTimelineSegmentIndex(sessionId, id);
  let content: Buffer;
  try {
    const stat = fs.statSync(file);
    if (stat.size > 64 * 1024 * 1024) throw new Error("agent_timeline_segment_too_large");
    content = fs.readFileSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return index;
    throw error;
  }
  let offset = 0;
  while (offset < content.length) {
    const newline = content.indexOf(0x0a, offset);
    if (newline < 0) break;
    const length = newline - offset;
    if (length > MAX_RECORD_BYTES) throw new Error("agent_timeline_record_too_large");
    if (length > 0) {
      const record = parseTimelineRecord(content.subarray(offset, newline).toString("utf8"));
      indexTimelineSegmentRecord(index, record, offset, length);
    }
    offset = newline + 1;
  }
  index.bytes = offset;
  return index;
}

export function materializeTimelineSegmentItem(
  directory: string,
  entry: TimelineSegmentItemIndex,
): { item?: TimelineItem; readBytes: number } {
  let item: TimelineItem | undefined;
  let readBytes = 0;
  const offsets: Array<[number, number]> = [
    [entry.snapshotOffset, entry.snapshotLength],
    ...entry.mutationOffsets,
  ];
  const file = timelineSegmentFile(directory, entry.segmentId);
  const fd = fs.openSync(file, "r");
  try {
    for (const [offset, length] of offsets) {
      if (length <= 0 || length > MAX_RECORD_BYTES) throw new Error("agent_timeline_record_too_large");
      const buffer = Buffer.allocUnsafe(length);
      const bytes = fs.readSync(fd, buffer, 0, length, offset);
      if (bytes !== length) throw new Error("agent_timeline_record_incomplete");
      const record = parseTimelineRecord(buffer.toString("utf8"));
      item = applyTimelineSegmentRecord(item, record);
      readBytes += length;
    }
  } finally {
    fs.closeSync(fd);
  }
  return { item, readBytes };
}

export function readTimelineSegmentIndex(
  directory: string,
  sessionId: string,
  id: number,
): TimelineSegmentIndex | undefined {
  const index = readTimelineJson<TimelineSegmentIndex>(timelineSegmentIndexFile(directory, id), MAX_INDEX_BYTES);
  if (!index) return undefined;
  validateTimelineSegmentIndex(index, sessionId, id);
  return index;
}

export async function writeTimelineSegmentIndex(
  directory: string,
  index: TimelineSegmentIndex,
  writeJson: typeof atomicTimelineJson = atomicTimelineJson,
): Promise<void> {
  const disk = structuredClone(index);
  disk.closed = true;
  await writeJson(timelineSegmentIndexFile(directory, index.id), disk);
}

export function readTimelineSegmentManifest(
  file: string,
  sessionId: string,
): TimelineSegmentManifest | undefined {
  const manifest = readTimelineJson<TimelineSegmentManifest>(file, 4 * 1024 * 1024);
  if (!manifest) return undefined;
  if (manifest.version !== 3 || manifest.sessionId !== sessionId
    || !Number.isSafeInteger(manifest.sequence) || manifest.sequence < 0
    || !Number.isSafeInteger(manifest.activeSegmentId) || manifest.activeSegmentId <= 0
    || !Array.isArray(manifest.segments)) throw new Error("agent_timeline_manifest_invalid");
  let prior = 0;
  for (const segment of manifest.segments) {
    if (!Number.isSafeInteger(segment.id) || segment.id <= prior || segment.id > manifest.activeSegmentId
      || !Number.isSafeInteger(segment.bytes) || segment.bytes < 0
      || !Number.isSafeInteger(segment.firstSequence) || segment.firstSequence < 0
      || !Number.isSafeInteger(segment.lastSequence) || segment.lastSequence < segment.firstSequence) {
      throw new Error("agent_timeline_manifest_invalid");
    }
    prior = segment.id;
  }
  return manifest;
}

export function discoverTimelineSegmentIds(directory: string): number[] {
  try {
    return fs.readdirSync(path.join(directory, "segments"), { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^\d{8}\.jsonl$/u.test(entry.name))
      .map((entry) => Number.parseInt(entry.name.slice(0, 8), 10))
      .filter((id) => Number.isSafeInteger(id) && id > 0)
      .sort((left, right) => left - right);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function validateTimelineSegmentIndex(index: TimelineSegmentIndex, sessionId: string, id: number): void {
  if (index.version !== 3 || index.sessionId !== sessionId || index.id !== id || !Array.isArray(index.items)
    || !Number.isSafeInteger(index.bytes) || index.bytes < 0) throw new Error("agent_timeline_segment_index_invalid");
  for (const item of index.items) {
    if (item.segmentId !== id || typeof item.itemId !== "string" || !item.itemId || !Number.isSafeInteger(item.firstSequence)
      || !Number.isSafeInteger(item.lastSequence) || !Number.isSafeInteger(item.originSegmentId)
      || !Number.isSafeInteger(item.snapshotOffset) || !Number.isSafeInteger(item.snapshotLength)
      || !Array.isArray(item.mutationOffsets)) throw new Error("agent_timeline_segment_index_invalid");
  }
}

function parseTimelineRecord(text: string): TimelineSegmentRecord {
  const value: unknown = JSON.parse(text);
  if (!isTimelineSegmentRecord(value)) throw new Error("agent_timeline_record_invalid");
  return value;
}

function recordItemId(record: TimelineSegmentRecord): string {
  return record.type === "snapshot" ? record.item.itemId : record.itemId;
}

function timelineSegmentItemLookup(index: TimelineSegmentIndex): Map<string, TimelineSegmentItemIndex> {
  const cached = itemLookups.get(index);
  if (cached) return cached;
  const lookup = new Map(index.items.map((entry) => [entry.itemId, entry]));
  itemLookups.set(index, lookup);
  return lookup;
}

function segmentName(id: number): string {
  if (!Number.isSafeInteger(id) || id <= 0 || id > 99_999_999) throw new Error("agent_timeline_segment_id_invalid");
  return String(id).padStart(8, "0");
}
