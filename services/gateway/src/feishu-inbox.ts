import { createHash, randomUUID } from "node:crypto";

export const FEISHU_INBOX_LIMIT = 100;
export const FEISHU_INBOX_CONVERSATION_LIMIT = 5;
export const FEISHU_RECEIPT_LIMIT = 5_000;
const FEISHU_RECEIPT_TTL_MS = 24 * 60 * 60 * 1_000;
const FEISHU_INBOUND_TEXT_LIMIT = 8_000;

export interface FeishuInboxEntry {
  id: string;
  messageKey: string;
  channelId: string;
  conversationKey: string;
  chatId: string;
  chatType: "p2p" | "group";
  senderOpenId: string;
  senderName?: string;
  text: string;
  receivedAt: string;
  queuedAt: string;
}

export interface FeishuMessageReceipt {
  messageKey: string;
  expiresAt: string;
}

export interface FeishuInboxSnapshot {
  entries: FeishuInboxEntry[];
  receipts: FeishuMessageReceipt[];
}

export interface EnqueueFeishuInboxInput {
  channelId: string;
  messageId: string;
  conversationKey: string;
  chatId: string;
  chatType: "p2p" | "group";
  senderOpenId: string;
  senderName?: string;
  text: string;
  receivedAt: string;
}

export type EnqueueFeishuInboxResult =
  | { status: "accepted"; entry: FeishuInboxEntry }
  | { status: "duplicate" | "conversation_full" | "global_full" };

export interface FeishuInboxOptions {
  now?: () => number;
  createId?: () => string;
  onChange?: (snapshot: FeishuInboxSnapshot) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInboxEntry(value: unknown): value is FeishuInboxEntry {
  if (!isRecord(value)) return false;
  return typeof value.id === "string"
    && typeof value.messageKey === "string"
    && typeof value.channelId === "string"
    && typeof value.conversationKey === "string"
    && typeof value.chatId === "string"
    && (value.chatType === "p2p" || value.chatType === "group")
    && typeof value.senderOpenId === "string"
    && (value.senderName === undefined || typeof value.senderName === "string")
    && typeof value.text === "string"
    && [...value.text].length <= FEISHU_INBOUND_TEXT_LIMIT
    && typeof value.receivedAt === "string"
    && Number.isFinite(Date.parse(value.receivedAt))
    && typeof value.queuedAt === "string"
    && Number.isFinite(Date.parse(value.queuedAt));
}

function isReceipt(value: unknown): value is FeishuMessageReceipt {
  if (!isRecord(value)) return false;
  return typeof value.messageKey === "string"
    && typeof value.expiresAt === "string"
    && Number.isFinite(Date.parse(value.expiresAt));
}

export function normalizeFeishuInboxSnapshot(
  value: unknown,
): FeishuInboxSnapshot {
  if (!isRecord(value)) return { entries: [], receipts: [] };
  const entries: FeishuInboxEntry[] = [];
  const entryIds = new Set<string>();
  const perConversation = new Map<string, number>();
  if (Array.isArray(value.entries)) {
    for (const entry of value.entries) {
      if (!isInboxEntry(entry) || entryIds.has(entry.id)) continue;
      const count = perConversation.get(entry.conversationKey) ?? 0;
      if (
        entries.length >= FEISHU_INBOX_LIMIT
        || count >= FEISHU_INBOX_CONVERSATION_LIMIT
      ) {
        continue;
      }
      entryIds.add(entry.id);
      perConversation.set(entry.conversationKey, count + 1);
      entries.push({ ...entry });
    }
  }
  const receipts: FeishuMessageReceipt[] = [];
  const receiptKeys = new Set<string>();
  if (Array.isArray(value.receipts)) {
    for (const receipt of value.receipts) {
      if (!isReceipt(receipt) || receiptKeys.has(receipt.messageKey)) continue;
      receiptKeys.add(receipt.messageKey);
      receipts.push({ ...receipt });
      if (receipts.length >= FEISHU_RECEIPT_LIMIT) break;
    }
  }
  return { entries, receipts };
}

function messageKey(channelId: string, messageId: string): string {
  return createHash("sha256")
    .update(`${channelId}:${messageId}`)
    .digest("hex");
}

export class FeishuInbox {
  private readonly now: () => number;
  private readonly createId: () => string;
  private readonly onChange?: (snapshot: FeishuInboxSnapshot) => void;
  private readonly entries = new Map<string, FeishuInboxEntry>();
  private readonly conversationCounts = new Map<string, number>();
  private readonly receipts = new Map<string, FeishuMessageReceipt>();

  constructor(snapshot: unknown = undefined, options: FeishuInboxOptions = {}) {
    this.now = options.now ?? Date.now;
    this.createId = options.createId ?? randomUUID;
    this.onChange = options.onChange;
    const normalized = normalizeFeishuInboxSnapshot(snapshot);
    for (const entry of normalized.entries) {
      this.entries.set(entry.id, entry);
      this.conversationCounts.set(
        entry.conversationKey,
        (this.conversationCounts.get(entry.conversationKey) ?? 0) + 1,
      );
    }
    for (const receipt of normalized.receipts) {
      this.receipts.set(receipt.messageKey, receipt);
    }
    this.pruneReceipts(false);
  }

  get size(): number {
    return this.entries.size;
  }

  enqueue(input: EnqueueFeishuInboxInput): EnqueueFeishuInboxResult {
    this.pruneReceipts(false);
    const key = messageKey(input.channelId, input.messageId);
    if (this.receipts.has(key)) {
      return { status: "duplicate" };
    }
    const conversationCount = this.conversationCounts.get(input.conversationKey) ?? 0;
    if (conversationCount >= FEISHU_INBOX_CONVERSATION_LIMIT) {
      return { status: "conversation_full" };
    }
    if (this.entries.size >= FEISHU_INBOX_LIMIT) {
      return { status: "global_full" };
    }
    const text = input.text.trim();
    if (text.length === 0) {
      throw new Error("feishu_message_empty");
    }
    if ([...text].length > FEISHU_INBOUND_TEXT_LIMIT) {
      throw new Error("feishu_message_too_long");
    }
    const now = this.now();
    const senderName = input.senderName?.trim();
    const entry: FeishuInboxEntry = {
      id: this.createId(),
      messageKey: key,
      channelId: input.channelId,
      conversationKey: input.conversationKey,
      chatId: input.chatId,
      chatType: input.chatType,
      senderOpenId: input.senderOpenId,
      ...(senderName ? { senderName } : {}),
      text,
      receivedAt: input.receivedAt,
      queuedAt: new Date(now).toISOString(),
    };
    this.entries.set(entry.id, entry);
    this.conversationCounts.set(input.conversationKey, conversationCount + 1);
    this.receipts.set(key, {
      messageKey: key,
      expiresAt: new Date(now + FEISHU_RECEIPT_TTL_MS).toISOString(),
    });
    this.trimReceipts();
    this.persist();
    return { status: "accepted", entry: { ...entry } };
  }

  peekNext(): FeishuInboxEntry | undefined {
    const entry = this.entries.values().next().value as FeishuInboxEntry | undefined;
    return entry ? { ...entry } : undefined;
  }

  list(): FeishuInboxEntry[] {
    return [...this.entries.values()].map((entry) => ({ ...entry }));
  }

  markHandedOff(entryId: string): boolean {
    const entry = this.entries.get(entryId);
    if (!entry) return false;
    this.entries.delete(entryId);
    const nextCount = (this.conversationCounts.get(entry.conversationKey) ?? 1) - 1;
    if (nextCount <= 0) {
      this.conversationCounts.delete(entry.conversationKey);
    } else {
      this.conversationCounts.set(entry.conversationKey, nextCount);
    }
    this.persist();
    return true;
  }

  snapshot(): FeishuInboxSnapshot {
    return {
      entries: this.list(),
      receipts: [...this.receipts.values()].map((receipt) => ({ ...receipt })),
    };
  }

  private pruneReceipts(persist: boolean): void {
    const now = this.now();
    let changed = false;
    for (const [key, receipt] of this.receipts) {
      if (Date.parse(receipt.expiresAt) <= now) {
        this.receipts.delete(key);
        changed = true;
      }
    }
    if (changed && persist) this.persist();
  }

  private trimReceipts(): void {
    while (this.receipts.size > FEISHU_RECEIPT_LIMIT) {
      const oldest = this.receipts.keys().next().value as string | undefined;
      if (!oldest) break;
      this.receipts.delete(oldest);
    }
  }

  private persist(): void {
    this.onChange?.(this.snapshot());
  }
}

