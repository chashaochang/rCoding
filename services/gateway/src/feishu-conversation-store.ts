import { createHash } from "node:crypto";

export const FEISHU_CONVERSATION_MAPPING_LIMIT = 1_000;
const FEISHU_CONVERSATION_EVICTION_AGE_MS = 90 * 24 * 60 * 60 * 1_000;

export interface FeishuConversationMapping {
  key: string;
  channelId: string;
  chatType: "p2p" | "group";
  sessionId: string;
  createdAt: string;
  lastUsedAt: string;
}

export interface FeishuConversationStoreOptions {
  now?: () => number;
  maxMappings?: number;
  canEvict?: (mapping: FeishuConversationMapping) => boolean;
  onChange?: (mappings: FeishuConversationMapping[]) => void;
}

export interface UpsertFeishuConversationMapping {
  key: string;
  channelId: string;
  chatType: "p2p" | "group";
  sessionId: string;
  createdAt?: string;
  lastUsedAt?: string;
}

function isMapping(value: unknown): value is FeishuConversationMapping {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return typeof entry.key === "string"
    && typeof entry.channelId === "string"
    && (entry.chatType === "p2p" || entry.chatType === "group")
    && typeof entry.sessionId === "string"
    && typeof entry.createdAt === "string"
    && Number.isFinite(Date.parse(entry.createdAt))
    && typeof entry.lastUsedAt === "string"
    && Number.isFinite(Date.parse(entry.lastUsedAt));
}

export function normalizeFeishuConversationMappings(
  value: unknown,
): FeishuConversationMapping[] {
  if (!Array.isArray(value)) return [];
  const mappings = new Map<string, FeishuConversationMapping>();
  for (const entry of value) {
    if (!isMapping(entry) || mappings.has(entry.key)) continue;
    mappings.set(entry.key, { ...entry });
    if (mappings.size >= FEISHU_CONVERSATION_MAPPING_LIMIT) break;
  }
  return [...mappings.values()];
}

export function feishuConversationKey(
  channelId: string,
  chatType: "p2p" | "group",
  externalId: string,
): string {
  const digest = createHash("sha256")
    .update(`${channelId}:${chatType}:${externalId}`)
    .digest("hex");
  return `${channelId}:${chatType}:${digest}`;
}

export class FeishuConversationStore {
  private readonly now: () => number;
  private readonly maxMappings: number;
  private readonly canEvict: (mapping: FeishuConversationMapping) => boolean;
  private readonly onChange?: (mappings: FeishuConversationMapping[]) => void;
  private readonly mappings = new Map<string, FeishuConversationMapping>();

  constructor(
    snapshot: unknown = [],
    options: FeishuConversationStoreOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.maxMappings = Math.max(
      1,
      Math.min(
        FEISHU_CONVERSATION_MAPPING_LIMIT,
        options.maxMappings ?? FEISHU_CONVERSATION_MAPPING_LIMIT,
      ),
    );
    this.canEvict = options.canEvict ?? (() => false);
    this.onChange = options.onChange;
    for (const mapping of normalizeFeishuConversationMappings(snapshot).slice(0, this.maxMappings)) {
      this.mappings.set(mapping.key, mapping);
    }
  }

  get size(): number {
    return this.mappings.size;
  }

  get(key: string): FeishuConversationMapping | undefined {
    const mapping = this.mappings.get(key);
    return mapping ? { ...mapping } : undefined;
  }

  list(): FeishuConversationMapping[] {
    return [...this.mappings.values()].map((mapping) => ({ ...mapping }));
  }

  upsert(input: UpsertFeishuConversationMapping): FeishuConversationMapping {
    const existing = this.mappings.get(input.key);
    const nowIso = new Date(this.now()).toISOString();
    if (!existing && this.mappings.size >= this.maxMappings) {
      this.evictOne();
    }
    const mapping: FeishuConversationMapping = {
      key: input.key,
      channelId: input.channelId,
      chatType: input.chatType,
      sessionId: input.sessionId,
      createdAt: existing?.createdAt ?? input.createdAt ?? nowIso,
      lastUsedAt: input.lastUsedAt ?? nowIso,
    };
    this.mappings.set(mapping.key, mapping);
    this.persist();
    return { ...mapping };
  }

  touch(key: string): FeishuConversationMapping | undefined {
    const mapping = this.mappings.get(key);
    if (!mapping) return undefined;
    const updated = {
      ...mapping,
      lastUsedAt: new Date(this.now()).toISOString(),
    };
    this.mappings.set(key, updated);
    this.persist();
    return { ...updated };
  }

  delete(key: string): boolean {
    const deleted = this.mappings.delete(key);
    if (deleted) this.persist();
    return deleted;
  }

  deleteBySession(sessionId: string): number {
    let deleted = 0;
    for (const [key, mapping] of this.mappings) {
      if (mapping.sessionId !== sessionId) continue;
      this.mappings.delete(key);
      deleted += 1;
    }
    if (deleted > 0) this.persist();
    return deleted;
  }

  private evictOne(): void {
    const cutoff = this.now() - FEISHU_CONVERSATION_EVICTION_AGE_MS;
    const candidate = [...this.mappings.values()]
      .filter((mapping) =>
        Date.parse(mapping.lastUsedAt) < cutoff && this.canEvict(mapping)
      )
      .sort((left, right) =>
        Date.parse(left.lastUsedAt) - Date.parse(right.lastUsedAt)
      )[0];
    if (!candidate) {
      throw new Error("feishu_conversation_mapping_limit_reached");
    }
    this.mappings.delete(candidate.key);
  }

  private persist(): void {
    this.onChange?.(this.list());
  }
}

