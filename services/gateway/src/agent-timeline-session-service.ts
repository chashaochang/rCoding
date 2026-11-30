import type { AgentRuntimeEvent, TimelineItem } from "./agent-runtime-event.js";
import {
  AgentTimelineProjector,
  type TimelineProjectionResult,
} from "./agent-timeline-projector.js";
import {
  AgentTimelineStreamCoalescer,
  type AgentTimelineStreamOptions,
  type AgentTimelineUpdate,
} from "./agent-timeline-stream.js";

export type AgentTimelineItemTransform = (
  event: Extract<AgentRuntimeEvent, { type: "timeline" }>,
  item: TimelineItem,
) => TimelineItem;

export interface AgentTimelineCacheOptions {
  loadItem(sessionId: string, itemId: string): TimelineItem | undefined;
  loadSnapshot(sessionId: string): { items: TimelineItem[]; sequence: number };
  maxSessions?: number;
}

export class AgentTimelineSessionService {
  private readonly projectors = new Map<string, AgentTimelineProjector>();
  private readonly stream: AgentTimelineStreamCoalescer;

  constructor(
    onUpdates: (updates: AgentTimelineUpdate[]) => void,
    streamOptions: AgentTimelineStreamOptions = {},
    private readonly transformItem?: AgentTimelineItemTransform,
    private readonly cacheOptions?: AgentTimelineCacheOptions,
  ) {
    this.stream = new AgentTimelineStreamCoalescer(onUpdates, streamOptions);
  }

  accept(event: AgentRuntimeEvent): TimelineProjectionResult {
    if (event.type !== "timeline") {
      return {
        accepted: false,
        duplicate: false,
        sequence: this.projectors.get(event.sessionId)?.sequence ?? 0,
        reason: "not_timeline_event",
      };
    }
    const projector = this.projector(event.sessionId);
    const result = projector.apply(event);
    if (result.accepted && result.item) {
      const transformed = this.transformItem
        ? this.transformItem(event, result.item)
        : result.item;
      projector.replaceMaterializedItem(transformed);
      result.item = transformed;
      this.stream.push({
        sessionId: event.sessionId,
        sequence: result.sequence,
        item: transformed,
      });
    }
    return result;
  }

  latest(sessionId: string, limit: number): TimelineItem[] {
    return this.projectors.get(sessionId)?.latest(limit) ?? [];
  }

  find(sessionId: string, itemId: string): TimelineItem | undefined {
    const inMemory = this.projectors.get(sessionId)?.get(itemId);
    if (inMemory) {
      return inMemory;
    }
    return this.cacheOptions?.loadItem(sessionId, itemId);
  }

  hydrate(sessionId: string, items: TimelineItem[], sequence = 0): boolean {
    return this.projector(sessionId).hydrate(items, sequence);
  }

  sequence(sessionId: string): number {
    return this.projectors.get(sessionId)?.sequence ?? 0;
  }

  flush(sessionId?: string): void {
    this.stream.flush(sessionId);
  }

  delete(sessionId: string): void {
    this.stream.delete(sessionId);
    this.projectors.delete(sessionId);
  }

  dispose(): void {
    this.stream.dispose();
    this.projectors.clear();
  }

  stats() {
    const snapshots = [...this.projectors.values()].map((projector) => projector.stats());
    return { cachedSessions: snapshots.length, cachedItems: snapshots.reduce((sum, state) => sum + state.items, 0),
      retainedBytes: snapshots.reduce((sum, state) => sum + state.retainedBytes, 0) };
  }

  private projector(sessionId: string): AgentTimelineProjector {
    const existing = this.projectors.get(sessionId);
    if (existing) {
      this.projectors.delete(sessionId);
      this.projectors.set(sessionId, existing);
      return existing;
    }
    const cache = this.cacheOptions;
    const projector = new AgentTimelineProjector(2048, cache ? {
      maxItems: 200,
      maxBytes: 2 * 1024 * 1024,
      loadItem: (itemId) => cache.loadItem(sessionId, itemId),
    } : {});
    if (cache) {
      const snapshot = cache.loadSnapshot(sessionId);
      projector.hydrate(snapshot.items, snapshot.sequence);
    }
    this.projectors.set(sessionId, projector);
    if (cache) {
      while (this.projectors.size > (cache.maxSessions ?? 8)) {
        const oldest = this.projectors.keys().next().value!;
        this.delete(oldest);
      }
    }
    return projector;
  }
}
