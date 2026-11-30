import type {
  AgentRuntimeEvent,
  TimelineAppendField,
  TimelineItem,
  TimelineItemDraft,
  TimelineItemPatch,
} from "./agent-runtime-event.js";

const DEFAULT_SEEN_EVENT_LIMIT = 8192;

export interface TimelineProjectorCacheOptions {
  maxItems?: number;
  maxBytes?: number;
  loadItem?: (itemId: string) => TimelineItem | undefined;
}

export interface TimelineProjectionResult {
  accepted: boolean;
  duplicate: boolean;
  sequence: number;
  item?: TimelineItem;
  reason?:
    | "not_timeline_event"
    | "timeline_item_not_found"
    | "timeline_kind_mismatch"
    | "timeline_append_field_mismatch";
}

/**
 * 单个会话的内存物化投影。条目按首次 sequence 排序，后续更新只做 O(1) Map 查找。
 */
export class AgentTimelineProjector {
  private readonly items = new Map<string, TimelineItem>();
  private readonly orderedItemIds: string[] = [];
  private readonly seenEventIds = new Set<string>();
  private readonly seenEventOrder: string[] = [];
  private nextSequence = 0;
  private readonly sizes = new Map<string, number>();
  private retainedBytes = 0;

  constructor(private readonly seenEventLimit = DEFAULT_SEEN_EVENT_LIMIT,
    private readonly cacheOptions: TimelineProjectorCacheOptions = {}) {}

  stats() { return { items: this.items.size, retainedBytes: this.retainedBytes }; }

  get sequence(): number {
    return this.nextSequence;
  }

  hydrate(items: TimelineItem[], sequence = 0): boolean {
    if (this.items.size > 0 || this.nextSequence > 0) {
      return false;
    }
    const latestById = new Map<string, TimelineItem>();
    for (const item of items) {
      if (!item?.itemId || item.firstSequence <= 0 || item.lastSequence < item.firstSequence) {
        continue;
      }
      const existing = latestById.get(item.itemId);
      if (!existing || item.lastSequence > existing.lastSequence) {
        latestById.set(item.itemId, clone(item));
      }
    }
    const ordered = [...latestById.values()].sort(
      (left, right) => left.firstSequence - right.firstSequence,
    );
    for (const item of ordered) {
      this.items.set(item.itemId, item);
      this.orderedItemIds.push(item.itemId);
      this.account(item);
    }
    this.nextSequence = Math.max(
      Math.max(0, Math.trunc(sequence)),
      ordered.reduce((seq, item) => Math.max(seq, item.lastSequence), 0),
    );
    this.trim();
    return ordered.length > 0 || this.nextSequence > 0;
  }

  apply(event: AgentRuntimeEvent): TimelineProjectionResult {
    if (event.type !== "timeline") {
      return this.rejected("not_timeline_event");
    }
    if (this.seenEventIds.has(event.eventId)) {
      return {
        accepted: false,
        duplicate: true,
        sequence: this.nextSequence,
      };
    }

    const mutation = event.mutation;
    let existing = this.items.get(mutation.itemId);
    if (!existing && this.cacheOptions.loadItem) {
      existing = this.cacheOptions.loadItem(mutation.itemId);
      if (existing) {
        this.items.set(existing.itemId, existing);
        this.orderedItemIds.push(existing.itemId);
        this.orderedItemIds.sort((a, b) => this.items.get(a)!.firstSequence - this.items.get(b)!.firstSequence);
        this.account(existing);
      }
    }
    if (mutation.operation !== "create" && !existing) {
      return this.rejected("timeline_item_not_found");
    }
    if (
      mutation.operation === "create"
      && existing
      && existing.kind !== mutation.item.kind
    ) {
      return this.rejected("timeline_kind_mismatch");
    }
    if (
      mutation.operation === "append"
      && existing
      && !canAppendField(existing, mutation.field)
    ) {
      return this.rejected("timeline_append_field_mismatch");
    }

    const sequence = this.nextSequence + 1;
    let projected: TimelineItem;
    if (mutation.operation === "create") {
      projected = existing
        ? mergeCreatedItem(existing, mutation.item, sequence)
        : withSequence(mutation.item, sequence);
      if (!existing) {
        this.orderedItemIds.push(projected.itemId);
      }
    } else if (mutation.operation === "append") {
      projected = appendTimelineText(
        existing as TimelineItem,
        mutation.field,
        mutation.delta,
        sequence,
      );
    } else {
      if (existing?.kind !== mutation.patch.kind) {
        return this.rejected("timeline_kind_mismatch");
      }
      projected = patchTimelineItem(
        existing as TimelineItem,
        mutation.patch,
        sequence,
      );
    }

    this.nextSequence = sequence;
    this.items.set(projected.itemId, projected);
    this.account(projected);
    this.rememberEventId(event.eventId);
    return {
      accepted: true,
      duplicate: false,
      sequence,
      item: clone(projected),
    };
  }

  get(itemId: string): TimelineItem | undefined {
    const item = this.items.get(itemId);
    return item ? clone(item) : undefined;
  }

  replaceMaterializedItem(item: TimelineItem): boolean {
    const existing = this.items.get(item.itemId);
    if (
      !existing
      || existing.sessionId !== item.sessionId
      || existing.turnId !== item.turnId
      || existing.kind !== item.kind
      || existing.firstSequence !== item.firstSequence
      || existing.lastSequence !== item.lastSequence
    ) {
      return false;
    }
    this.items.set(item.itemId, clone(item));
    this.account(item);
    this.trim();
    return true;
  }

  private account(item: TimelineItem): void {
    const size = Buffer.byteLength(JSON.stringify(item), "utf8") * 2;
    this.retainedBytes += size - (this.sizes.get(item.itemId) ?? 0);
    this.sizes.set(item.itemId, size);
  }

  private trim(): void {
    // 仅生产持久化投影开启淘汰；无落盘的独立 projector 保持原有完整语义。
    const maxItems = this.cacheOptions.maxItems ?? Infinity;
    const maxBytes = this.cacheOptions.maxBytes ?? Infinity;
    while (this.orderedItemIds.length > 1 && (this.items.size > maxItems || this.retainedBytes > maxBytes)) {
      const id = this.orderedItemIds.shift()!;
      this.retainedBytes -= this.sizes.get(id) ?? 0;
      this.sizes.delete(id);
      this.items.delete(id);
    }
  }

  latest(limit: number): TimelineItem[] {
    const safeLimit = normalizeLimit(limit);
    if (safeLimit === 0) {
      return [];
    }
    return this.orderedItemIds
      .slice(-safeLimit)
      .map((itemId) => clone(this.items.get(itemId) as TimelineItem));
  }

  before(beforeSequence: number, limit: number): TimelineItem[] {
    const safeLimit = normalizeLimit(limit);
    if (safeLimit === 0) {
      return [];
    }
    const matched: TimelineItem[] = [];
    for (let index = this.orderedItemIds.length - 1; index >= 0; index -= 1) {
      const item = this.items.get(this.orderedItemIds[index] ?? "");
      if (!item || item.firstSequence >= beforeSequence) {
        continue;
      }
      matched.push(clone(item));
      if (matched.length >= safeLimit) {
        break;
      }
    }
    return matched.reverse();
  }

  snapshot(): TimelineItem[] {
    return this.orderedItemIds.map(
      (itemId) => clone(this.items.get(itemId) as TimelineItem),
    );
  }

  private rememberEventId(eventId: string): void {
    this.seenEventIds.add(eventId);
    this.seenEventOrder.push(eventId);
    const limit = Math.max(1, Math.trunc(this.seenEventLimit));
    while (this.seenEventOrder.length > limit) {
      const removed = this.seenEventOrder.shift();
      if (removed) {
        this.seenEventIds.delete(removed);
      }
    }
  }

  private rejected(
    reason: TimelineProjectionResult["reason"],
  ): TimelineProjectionResult {
    return {
      accepted: false,
      duplicate: false,
      sequence: this.nextSequence,
      reason,
    };
  }
}

function withSequence(item: TimelineItemDraft, sequence: number): TimelineItem {
  return {
    ...clone(item),
    firstSequence: sequence,
    lastSequence: sequence,
  } as TimelineItem;
}

function mergeCreatedItem(
  existing: TimelineItem,
  incoming: TimelineItemDraft,
  sequence: number,
): TimelineItem {
  if (existing.kind !== incoming.kind) {
    return existing;
  }
  return {
    ...clone(existing),
    ...clone(incoming),
    firstSequence: existing.firstSequence,
    lastSequence: sequence,
  } as TimelineItem;
}

function patchTimelineItem(
  existing: TimelineItem,
  patch: TimelineItemPatch,
  sequence: number,
): TimelineItem {
  const current = clone(existing) as TimelineItem & Record<string, unknown>;
  const nextPatch = clone(patch) as TimelineItemPatch & Record<string, unknown>;
  const currentDetail = isRecord(current.detail) ? current.detail : undefined;
  const patchDetail = isRecord(nextPatch.detail) ? nextPatch.detail : undefined;
  const merged = {
    ...current,
    ...nextPatch,
    ...(currentDetail && patchDetail && currentDetail.type === patchDetail.type
      ? { detail: { ...currentDetail, ...patchDetail } }
      : {}),
    itemId: existing.itemId,
    sessionId: existing.sessionId,
    turnId: existing.turnId,
    kind: existing.kind,
    createdAt: existing.createdAt,
    firstSequence: existing.firstSequence,
    lastSequence: sequence,
  };
  return merged as TimelineItem;
}

function appendTimelineText(
  existing: TimelineItem,
  field: TimelineAppendField,
  delta: string,
  sequence: number,
): TimelineItem {
  const next = clone(existing) as TimelineItem & Record<string, unknown>;
  const segments = field.split(".");
  let target: Record<string, unknown> = next;
  for (const segment of segments.slice(0, -1)) {
    const current = target[segment];
    if (!isRecord(current)) {
      target[segment] = {};
    }
    target = target[segment] as Record<string, unknown>;
  }
  const leaf = segments.at(-1) as string;
  target[leaf] = `${typeof target[leaf] === "string" ? target[leaf] : ""}${delta}`;
  next.lastSequence = sequence;
  return next;
}

function canAppendField(
  item: TimelineItem,
  field: TimelineAppendField,
): boolean {
  if (field === "text") {
    return (
      item.kind === "user-message"
      || item.kind === "assistant-message"
      || item.kind === "reasoning"
    );
  }
  return item.kind === "tool-call";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeLimit(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}
