import type { TimelineItem } from "./agent-runtime-event.js";

export interface TimelineSegmentSnapshotRecord {
  version: 3;
  type: "snapshot";
  sequence: number;
  originSegmentId: number;
  terminal: boolean;
  item: TimelineItem;
}

export interface TimelineSegmentMutationRecord {
  version: 3;
  type: "mutation";
  sequence: number;
  originSegmentId: number;
  itemId: string;
  firstSequence: number;
  appends?: Record<string, string>;
  slides?: Record<string, { prefixLength: number; removeCount: number; append: string }>;
  sets?: Record<string, unknown>;
  unsets?: string[];
}

export type TimelineSegmentRecord =
  | TimelineSegmentSnapshotRecord
  | TimelineSegmentMutationRecord;

const APPENDABLE_POINTERS = new Set([
  "/text",
  "/error",
  "/detail/output",
  "/detail/content",
  "/detail/result",
  "/detail/text",
]);

/**
 * Store 接收的是完整物化条目。这里把安全的字符串后缀还原为增量，
 * 避免流式正文每次更新都把此前内容重新写入磁盘。
 */
export function createTimelineSegmentRecord(
  previous: TimelineItem | undefined,
  next: TimelineItem,
  sequence: number,
  originSegmentId: number,
  terminal: boolean,
): TimelineSegmentRecord {
  if (previous && (previous.itemId !== next.itemId || previous.sessionId !== next.sessionId
    || previous.firstSequence !== next.firstSequence || previous.kind !== next.kind)) {
    throw new Error("agent_timeline_item_identity_mismatch");
  }
  if (!previous || terminal) {
    return {
      version: 3,
      type: "snapshot",
      sequence,
      originSegmentId,
      terminal,
      // 调用方传入的是 Store 已隔离的副本，避免终态再复制一次大预览。
      item: next,
    };
  }

  const appends: Record<string, string> = {};
  const slides: Record<string, { prefixLength: number; removeCount: number; append: string }> = {};
  const sets: Record<string, unknown> = {};
  const unsets: string[] = [];
  diffValue(previous, next, "", appends, slides, sets, unsets);
  return {
    version: 3,
    type: "mutation",
    sequence,
    originSegmentId,
    itemId: next.itemId,
    firstSequence: next.firstSequence,
    ...(Object.keys(appends).length ? { appends } : {}),
    ...(Object.keys(slides).length ? { slides } : {}),
    ...(Object.keys(sets).length ? { sets } : {}),
    ...(unsets.length ? { unsets } : {}),
  };
}

export function applyTimelineSegmentRecord(
  current: TimelineItem | undefined,
  record: TimelineSegmentRecord,
): TimelineItem | undefined {
  if (current && current.lastSequence >= record.sequence) return current;
  if (record.type === "snapshot") {
    const item = structuredClone(record.item);
    item.lastSequence = record.sequence;
    return item;
  }
  if (!current || current.itemId !== record.itemId || current.firstSequence !== record.firstSequence) {
    throw new Error("agent_timeline_mutation_base_missing");
  }
  const next = structuredClone(current) as unknown as Record<string, unknown>;
  for (const [pointer, slide] of Object.entries(record.slides ?? {})) {
    const prior = getPointer(next, pointer);
    if (typeof prior !== "string" || slide.prefixLength < 0 || slide.removeCount < 0
      || slide.prefixLength + slide.removeCount > prior.length) {
      throw new Error("agent_timeline_slide_target_invalid");
    }
    setPointer(next, pointer, `${prior.slice(0, slide.prefixLength)}${prior.slice(slide.prefixLength + slide.removeCount)}${slide.append}`);
  }
  for (const [pointer, delta] of Object.entries(record.appends ?? {})) {
    const prior = getPointer(next, pointer);
    if (typeof prior !== "string") throw new Error("agent_timeline_append_target_invalid");
    setPointer(next, pointer, prior + delta);
  }
  for (const [pointer, value] of Object.entries(record.sets ?? {})) {
    setPointer(next, pointer, structuredClone(value));
  }
  for (const pointer of record.unsets ?? []) deletePointer(next, pointer);
  next.lastSequence = record.sequence;
  return next as unknown as TimelineItem;
}

export function isTimelineSegmentRecord(value: unknown): value is TimelineSegmentRecord {
  if (!isObject(value) || value.version !== 3 || !Number.isSafeInteger(value.sequence) || (value.sequence as number) <= 0
    || !Number.isSafeInteger(value.originSegmentId) || (value.originSegmentId as number) <= 0) return false;
  if (value.type === "snapshot") {
    return typeof value.terminal === "boolean" && isObject(value.item)
      && typeof value.item.itemId === "string" && typeof value.item.sessionId === "string"
      && Number.isSafeInteger(value.item.firstSequence) && Number.isSafeInteger(value.item.lastSequence);
  }
  return value.type === "mutation" && typeof value.itemId === "string"
    && Number.isSafeInteger(value.firstSequence)
      && (value.appends === undefined || isStringRecord(value.appends))
    && (value.slides === undefined || isSlideRecord(value.slides))
    && (value.sets === undefined || isObject(value.sets))
    && (value.unsets === undefined || (Array.isArray(value.unsets) && value.unsets.every((entry) => typeof entry === "string")));
}

function diffValue(
  previous: unknown,
  next: unknown,
  pointer: string,
  appends: Record<string, string>,
  slides: Record<string, { prefixLength: number; removeCount: number; append: string }>,
  sets: Record<string, unknown>,
  unsets: string[],
): void {
  if (Object.is(previous, next)) return;
  if (next === undefined) {
    if (pointer) unsets.push(pointer);
    return;
  }
  if (typeof previous === "string" && typeof next === "string" && APPENDABLE_POINTERS.has(pointer)
    && next.startsWith(previous)) {
    const delta = next.slice(previous.length);
    if (delta) appends[pointer] = delta;
    return;
  }
  if (typeof previous === "string" && typeof next === "string" && APPENDABLE_POINTERS.has(pointer)) {
    const slide = compactSlidingString(previous, next);
    if (slide) {
      slides[pointer] = slide;
      return;
    }
  }
  if (isObject(previous) && isObject(next)) {
    const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
    for (const key of keys) {
      // lastSequence 已由记录 sequence 表达，不重复占用每条 mutation。
      if (!pointer && key === "lastSequence") continue;
      const childPointer = `${pointer}/${escapePointer(key)}`;
      if (!(key in next)) unsets.push(childPointer);
      else if (!(key in previous)) sets[childPointer] = structuredClone(next[key]);
      else diffValue(previous[key], next[key], childPointer, appends, slides, sets, unsets);
    }
    return;
  }
  if (Array.isArray(previous) && Array.isArray(next) && JSON.stringify(previous) === JSON.stringify(next)) return;
  sets[pointer] = structuredClone(next);
}

function getPointer(root: Record<string, unknown>, pointer: string): unknown {
  let current: unknown = root;
  for (const part of pointerParts(pointer)) {
    if (!isObject(current)) return undefined;
    current = current[part];
  }
  return current;
}

function setPointer(root: Record<string, unknown>, pointer: string, value: unknown): void {
  const parts = pointerParts(pointer);
  if (!parts.length) throw new Error("agent_timeline_pointer_invalid");
  let current = root;
  for (const part of parts.slice(0, -1)) {
    const child = current[part];
    if (!isObject(child)) current[part] = {};
    current = current[part] as Record<string, unknown>;
  }
  current[parts.at(-1)!] = value;
}

function deletePointer(root: Record<string, unknown>, pointer: string): void {
  const parts = pointerParts(pointer);
  if (!parts.length) throw new Error("agent_timeline_pointer_invalid");
  let current: unknown = root;
  for (const part of parts.slice(0, -1)) {
    if (!isObject(current)) return;
    current = current[part];
  }
  if (isObject(current)) delete current[parts.at(-1)!];
}

function pointerParts(pointer: string): string[] {
  if (!pointer.startsWith("/")) throw new Error("agent_timeline_pointer_invalid");
  return pointer.slice(1).split("/").map((part) => part.replace(/~1/gu, "/").replace(/~0/gu, "~"));
}

function escapePointer(value: string): string {
  return value.replace(/~/gu, "~0").replace(/\//gu, "~1");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isObject(value) && Object.values(value).every((entry) => typeof entry === "string");
}

function isSlideRecord(value: unknown): boolean {
  return isObject(value) && Object.values(value).every((entry) => isObject(entry)
    && Number.isSafeInteger(entry.prefixLength) && (entry.prefixLength as number) >= 0
    && Number.isSafeInteger(entry.removeCount) && (entry.removeCount as number) >= 0
    && typeof entry.append === "string");
}

function compactSlidingString(
  previous: string,
  next: string,
): { prefixLength: number; removeCount: number; append: string } | undefined {
  const prefixLength = commonPrefixLength(previous, next);
  const previousTail = previous.slice(prefixLength);
  const nextTail = next.slice(prefixLength);
  if (previousTail.length < 1_024 || nextTail.length < 1_024) return undefined;
  const overlap = suffixPrefixOverlap(previousTail, nextTail);
  if (overlap < 1_024) return undefined;
  const append = nextTail.slice(overlap);
  const removeCount = previousTail.length - overlap;
  // 只有明显小于完整替换时才采用滑窗记录，避免为普通改写增加复杂度。
  if (append.length + 96 >= next.length / 2) return undefined;
  return { prefixLength, removeCount, append };
}

function commonPrefixLength(left: string, right: string): number {
  const limit = Math.min(left.length, right.length);
  let index = 0;
  while (index < limit && left.charCodeAt(index) === right.charCodeAt(index)) index++;
  return index;
}

/** KMP 在 O(n) 内寻找 left 后缀与 right 前缀的最长重叠。 */
function suffixPrefixOverlap(left: string, right: string): number {
  const pattern = right;
  const prefix = new Uint32Array(pattern.length);
  for (let index = 1, matched = 0; index < pattern.length; index++) {
    while (matched > 0 && pattern.charCodeAt(index) !== pattern.charCodeAt(matched)) matched = prefix[matched - 1]!;
    if (pattern.charCodeAt(index) === pattern.charCodeAt(matched)) matched++;
    prefix[index] = matched;
  }
  let matched = 0;
  for (let index = 0; index < left.length; index++) {
    while (matched > 0 && left.charCodeAt(index) !== pattern.charCodeAt(matched)) matched = prefix[matched - 1]!;
    if (left.charCodeAt(index) === pattern.charCodeAt(matched)) matched++;
    if (matched === pattern.length && index < left.length - 1) matched = prefix[matched - 1]!;
  }
  return matched;
}
