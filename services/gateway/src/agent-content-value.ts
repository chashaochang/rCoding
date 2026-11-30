import type {
  AgentRuntimeEvent,
  TimelineContentReference,
  TimelineItem,
} from "./agent-runtime-event.js";
import { truncateUtf8Text } from "./agent-runtime-sanitize.js";
import type {
  ContentObjectState,
  ContentSessionState,
} from "./agent-content-persistence.js";

const INLINE_OMISSION_MARKER = "\n…[中间内容已省略，可展开继续加载]…\n";
const COMPACT_OMISSION_MARKER = "…";

export const AGENT_CONTENT_TEXT_FIELDS = [
  "text",
  "error",
  "detail.command",
  "detail.output",
  "detail.content",
  "detail.result",
  "detail.text",
  "detail.diff",
  "detail.before",
  "detail.after",
  "detail.task",
  "detail.progress",
] as const;

export function referenceFromContentObject(
  object: ContentObjectState,
): TimelineContentReference {
  return {
    contentRef: object.contentRef,
    totalBytes: object.logicalTotalBytes,
    retainedBytes: object.logicalRetainedBytes,
    omittedBytes: object.logicalOmittedBytes,
  };
}

export function attachContentReference(
  item: TimelineItem & Record<string, unknown>,
  field: string,
  reference: TimelineContentReference,
): void {
  item.contentRefs = { ...(item.contentRefs ?? {}), [field]: reference };
  if (field === "text" && (
    item.kind === "user-message"
    || item.kind === "assistant-message"
    || item.kind === "reasoning"
  )) {
    item.content = reference;
  }
  const detail = isRecord(item.detail) ? item.detail : undefined;
  if (!detail) {
    return;
  }
  if (field === "detail.output") {
    detail.outputContent = reference;
  } else if (field === "detail.content") {
    detail.contentRef = reference;
  } else if (field === "detail.result" && detail.type === "subagent") {
    detail.resultContent = reference;
  } else if (field === "detail.text" && detail.type === "plain-text") {
    detail.content = reference;
  }
}

export function refreshContentReferences(
  item: TimelineItem & Record<string, unknown>,
  session: ContentSessionState,
): void {
  for (const [field, reference] of Object.entries(item.contentRefs ?? {})) {
    const object = session.objects.get(reference.contentRef);
    if (object) {
      attachContentReference(item, field, referenceFromContentObject(object));
    }
  }
}

export function mutationStringAtPath(
  event: Extract<AgentRuntimeEvent, { type: "timeline" }>,
  field: string,
): string | undefined {
  if (
    event.mutation.operation !== "patch"
    && event.mutation.operation !== "complete"
    && event.mutation.operation !== "create"
  ) {
    return undefined;
  }
  const source = event.mutation.operation === "create"
    ? event.mutation.item
    : event.mutation.patch;
  return readStringPath(source as unknown as Record<string, unknown>, field);
}

export function readStringPath(value: unknown, field: string): string | undefined {
  let current: unknown = value;
  for (const segment of field.split(".")) {
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[segment];
  }
  return typeof current === "string" ? current : undefined;
}

export function setStringPath(
  value: Record<string, unknown>,
  field: string,
  text: string,
): void {
  const segments = field.split(".");
  let current = value;
  for (const segment of segments.slice(0, -1)) {
    if (!isRecord(current[segment])) {
      return;
    }
    current = current[segment] as Record<string, unknown>;
  }
  current[segments.at(-1) as string] = text;
}

export function previewParts(
  value: string,
  inlineBytes: number,
): { previewHead: string; previewTail: string } {
  const markerBytes = Buffer.byteLength(omissionMarker(inlineBytes), "utf8");
  const available = Math.max(0, inlineBytes - markerBytes);
  const headBudget = Math.floor(available / 2);
  const tailBudget = available - headBudget;
  return {
    previewHead: truncateUtf8Text(value, headBudget).text,
    previewTail: truncateUtf8Tail(value, tailBudget),
  };
}

export function ensurePreviewParts(
  object: ContentObjectState,
  previousPreview: string,
  inlineBytes: number,
): void {
  if (object.previewHead !== undefined && object.previewTail !== undefined) {
    return;
  }
  const markerIndex = previousPreview.indexOf(INLINE_OMISSION_MARKER);
  const compactMarkerIndex = previousPreview.indexOf(COMPACT_OMISSION_MARKER);
  const matchedMarker = markerIndex >= 0
    ? INLINE_OMISSION_MARKER
    : compactMarkerIndex >= 0
      ? COMPACT_OMISSION_MARKER
      : undefined;
  const matchedIndex = markerIndex >= 0 ? markerIndex : compactMarkerIndex;
  if (matchedMarker && matchedIndex >= 0) {
    object.previewHead = previousPreview.slice(0, matchedIndex);
    object.previewTail = previousPreview.slice(
      matchedIndex + matchedMarker.length,
    );
    return;
  }
  Object.assign(object, previewParts(previousPreview, inlineBytes));
}

export function renderContentPreview(
  object: ContentObjectState,
  inlineBytes: number,
): string {
  if (object.logicalTotalBytes <= inlineBytes && object.previewHead !== undefined) {
    return `${object.previewHead}${object.previewTail ?? ""}`;
  }
  return `${object.previewHead ?? ""}${omissionMarker(inlineBytes)}${object.previewTail ?? ""}`;
}

export function appendContentPreviewTail(
  object: ContentObjectState,
  delta: string,
  inlineBytes: number,
): void {
  const markerBytes = Buffer.byteLength(omissionMarker(inlineBytes), "utf8");
  const available = Math.max(0, inlineBytes - markerBytes);
  const tailBudget = available - Math.floor(available / 2);
  object.previewTail = truncateUtf8Tail(
    `${object.previewTail ?? ""}${delta}`,
    tailBudget,
  );
}

export function retainUtf8Buffer(
  value: Buffer,
  maxBytes: number,
  headBytes: number,
): { buffer: Buffer; headBytes: number } {
  if (value.length <= maxBytes) {
    return { buffer: value, headBytes: Math.min(value.length, headBytes) };
  }
  const safeHead = safeUtf8Head(value, Math.min(headBytes, maxBytes));
  const safeTail = safeUtf8Tail(value, Math.max(0, maxBytes - safeHead.length));
  return {
    buffer: Buffer.concat([safeHead, safeTail]),
    headBytes: safeHead.length,
  };
}

export function safeUtf8Page(
  value: Buffer,
  requestedStart: number,
  maxBytes: number,
): { buffer: Buffer; start: number; end: number } {
  let start = requestedStart;
  while (start < value.length && isContinuationByte(value[start] ?? 0)) {
    start += 1;
  }
  let end = Math.min(value.length, start + maxBytes);
  while (end > start && end < value.length && isContinuationByte(value[end] ?? 0)) {
    end -= 1;
  }
  if (end === start && start < value.length) {
    end = Math.min(value.length, start + 4);
    while (end < value.length && isContinuationByte(value[end] ?? 0)) {
      end += 1;
    }
  }
  return { buffer: value.subarray(start, end), start, end };
}

export function contentOmittedRange(
  object: ContentObjectState,
  retainedBytes: number,
): { omittedRange?: { startByte: number; endByte: number } } {
  const omittedBytes = Math.max(0, object.logicalTotalBytes - retainedBytes);
  if (omittedBytes === 0) {
    return {};
  }
  const tailBytes = Math.max(0, retainedBytes - object.logicalHeadBytes);
  return {
    omittedRange: {
      startByte: object.logicalHeadBytes,
      endByte: Math.max(object.logicalHeadBytes, object.logicalTotalBytes - tailBytes),
    },
  };
}

export function isCompletedTimelineItem(item: TimelineItem): boolean {
  if (item.kind === "assistant-message" || item.kind === "reasoning") {
    return item.status !== "streaming";
  }
  if (item.kind === "tool-call") {
    return item.status !== "running";
  }
  return true;
}

export function cloneValue<T>(value: T): T {
  return structuredClone(value);
}

function truncateUtf8Tail(value: string, maxBytes: number): string {
  if (maxBytes <= 0) {
    return "";
  }
  let bytes = 0;
  const characters: string[] = [];
  for (const character of Array.from(value).reverse()) {
    const characterBytes = Buffer.byteLength(character, "utf8");
    if (bytes + characterBytes > maxBytes) {
      break;
    }
    characters.push(character);
    bytes += characterBytes;
  }
  return characters.reverse().join("");
}

function omissionMarker(inlineBytes: number): string {
  return inlineBytes >= Buffer.byteLength(INLINE_OMISSION_MARKER, "utf8")
    ? INLINE_OMISSION_MARKER
    : truncateUtf8Text(COMPACT_OMISSION_MARKER, inlineBytes).text;
}

function safeUtf8Head(value: Buffer, maxBytes: number): Buffer {
  let end = Math.min(value.length, Math.max(0, maxBytes));
  while (end > 0 && isContinuationByte(value[end] ?? 0)) {
    end -= 1;
  }
  return value.subarray(0, end);
}

function safeUtf8Tail(value: Buffer, maxBytes: number): Buffer {
  let start = Math.max(0, value.length - Math.max(0, maxBytes));
  while (start < value.length && isContinuationByte(value[start] ?? 0)) {
    start += 1;
  }
  return value.subarray(start);
}

function isContinuationByte(value: number): boolean {
  return (value & 0xc0) === 0x80;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
