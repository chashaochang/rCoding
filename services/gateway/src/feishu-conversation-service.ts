import type {
  ContinueSessionRequest,
  StartSessionRequest,
} from "./codex-session-manager.js";
import {
  FeishuConversationStore,
  feishuConversationKey,
} from "./feishu-conversation-store.js";
import {
  FeishuInbox,
  type EnqueueFeishuInboxResult,
  type FeishuInboxEntry,
} from "./feishu-inbox.js";
import type { PluginInboundMessage } from "./channel-plugin-ipc.js";
import type { NotificationChannel } from "./notification.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import { finalAnswerFromSessionEvents } from "./session-final-answer.js";
import type { SessionTimelineEntry } from "./session-history.js";

const FEISHU_CONVERSATION_CONCURRENCY = 2;
const FEISHU_SESSION_TIMEOUT_MS = 60 * 60 * 1_000;
const FEISHU_IPC_TEXT_CHUNK_BYTES = 48 * 1024;

export interface FeishuConversationSessionManager {
  startSession(input: StartSessionRequest): Promise<RemoteSession>;
  continueSession(input: ContinueSessionRequest): Promise<RemoteSession | undefined>;
  getSessionById(sessionId: string): RemoteSession | undefined;
  waitForSessionTerminal(sessionId: string, timeoutMs: number): Promise<RemoteSession>;
  listRecentSessionEvents(
    sessionId: string,
    maxEntries: number,
  ): SessionTimelineEntry[];
  onSessionEvent(listener: (message: ServerMessage) => void): () => void;
}

export interface FeishuConversationSender {
  sendProcessing(channelId: string, chatId: string): Promise<void>;
  sendMessage(channelId: string, chatId: string, text: string): Promise<void>;
}

export interface FeishuConversationServiceOptions {
  sessions: FeishuConversationSessionManager;
  inbox: FeishuInbox;
  conversations: FeishuConversationStore;
  getChannel: (channelId: string) => NotificationChannel | undefined;
  sender: FeishuConversationSender;
  autoDrain?: boolean;
}

export type FeishuConversationAcceptResult =
  | EnqueueFeishuInboxResult
  | { status: "forbidden" | "channel_unavailable" | "mention_required" };

function isActiveOrWaiting(session: RemoteSession): boolean {
  return session.status === "starting"
    || session.status === "running"
    || session.status === "waiting-approval";
}

function isBusyError(error: unknown): boolean {
  const code = error instanceof Error ? error.message.toLowerCase() : "";
  return code.includes("session_busy")
    || code.includes("active_session")
    || code.includes("turn_lock");
}

function isNotResumableError(error: unknown): boolean {
  const code = error instanceof Error ? error.message.toLowerCase() : "";
  return code.includes("not_resumable")
    || code.includes("missing-thread")
    || code.includes("thread_not_found");
}

function sessionTitle(entry: FeishuInboxEntry): string {
  if (entry.chatType === "group") {
    return "飞书群聊";
  }
  const name = entry.senderName?.trim();
  return name ? `飞书 · ${name.slice(0, 40)}` : "飞书私聊";
}

export function splitFeishuReply(text: string): string[] {
  const normalized = text.trim();
  if (!normalized) return [];
  const chunks: string[] = [];
  let current = "";
  let currentBytes = 0;
  for (const character of normalized) {
    const bytes = Buffer.byteLength(character, "utf8");
    if (current && currentBytes + bytes > FEISHU_IPC_TEXT_CHUNK_BYTES) {
      chunks.push(current);
      current = "";
      currentBytes = 0;
    }
    current += character;
    currentBytes += bytes;
  }
  if (current) chunks.push(current);
  return chunks;
}

export class FeishuConversationService {
  private readonly sessions: FeishuConversationSessionManager;
  private readonly inbox: FeishuInbox;
  private readonly conversations: FeishuConversationStore;
  private readonly getChannel: (
    channelId: string,
  ) => NotificationChannel | undefined;
  private readonly sender: FeishuConversationSender;
  private readonly autoDrain: boolean;
  private readonly activeConversationKeys = new Set<string>();
  private readonly idleWaiters: Array<() => void> = [];
  private activeCount = 0;
  private drainScheduled = false;

  constructor(options: FeishuConversationServiceOptions) {
    this.sessions = options.sessions;
    this.inbox = options.inbox;
    this.conversations = options.conversations;
    this.getChannel = options.getChannel;
    this.sender = options.sender;
    this.autoDrain = options.autoDrain !== false;
    if (this.autoDrain && this.inbox.size > 0) {
      this.scheduleDrain();
    }
  }

  accept(message: PluginInboundMessage): FeishuConversationAcceptResult {
    const channel = this.getChannel(message.channelId);
    if (
      !channel
      || channel.type !== "feishu"
      || !channel.enabled
      || !channel.feishu
    ) {
      return { status: "channel_unavailable" };
    }
    const config = channel.feishu;
    if (message.chatType === "group") {
      if (!message.mentionedBot) {
        return { status: "mention_required" };
      }
      if (!config.allowedChatIds.includes(message.chatId)) {
        return { status: "forbidden" };
      }
    } else {
      const isAdmin = config.admins.some(
        (admin) => admin.openId === message.senderOpenId,
      );
      if (!isAdmin && !config.allowedUserOpenIds.includes(message.senderOpenId)) {
        return { status: "forbidden" };
      }
    }
    const conversationKey = feishuConversationKey(
      message.channelId,
      message.chatType,
      message.chatType === "group" ? message.chatId : message.senderOpenId,
    );
    const result = this.inbox.enqueue({
      channelId: message.channelId,
      messageId: message.messageId,
      conversationKey,
      chatId: message.chatId,
      chatType: message.chatType,
      senderOpenId: message.senderOpenId,
      senderName: message.senderName,
      text: message.text,
      receivedAt: message.receivedAt,
    });
    if (result.status === "accepted") {
      if (this.autoDrain) this.scheduleDrain();
    } else if (
      result.status === "conversation_full"
      || result.status === "global_full"
    ) {
      void this.sender.sendMessage(
        message.channelId,
        message.chatId,
        result.status === "conversation_full"
          ? "当前会话消息较多，请稍后再试。"
          : "当前处理任务较多，请稍后再试。",
      ).catch(() => undefined);
    }
    return result;
  }

  async waitForIdle(): Promise<void> {
    if (this.activeCount === 0 && this.inbox.size === 0) {
      return;
    }
    await new Promise<void>((resolve) => this.idleWaiters.push(resolve));
  }

  private scheduleDrain(): void {
    if (this.drainScheduled) return;
    this.drainScheduled = true;
    queueMicrotask(() => {
      this.drainScheduled = false;
      this.drain();
    });
  }

  private drain(): void {
    while (this.activeCount < FEISHU_CONVERSATION_CONCURRENCY) {
      const entry = this.inbox.list().find(
        (candidate) => !this.activeConversationKeys.has(candidate.conversationKey),
      );
      if (!entry) break;
      this.activeCount += 1;
      this.activeConversationKeys.add(entry.conversationKey);
      void this.processEntry(entry).finally(() => {
        this.activeCount -= 1;
        this.activeConversationKeys.delete(entry.conversationKey);
        this.scheduleDrain();
        this.resolveIdleWaiters();
      });
    }
    this.resolveIdleWaiters();
  }

  private async processEntry(entry: FeishuInboxEntry): Promise<void> {
    await this.sender.sendProcessing(entry.channelId, entry.chatId)
      .catch(() => undefined);
    try {
      const session = await this.startOrContinue(entry);
      this.inbox.markHandedOff(entry.id);
      const terminal = await this.waitUntilCompleted(session.id);
      const answer = finalAnswerFromSessionEvents(
        this.sessions.listRecentSessionEvents(terminal.id, 500),
      );
      const response = answer ?? this.fallbackResponse(terminal);
      for (const chunk of splitFeishuReply(response)) {
        await this.sender.sendMessage(entry.channelId, entry.chatId, chunk);
      }
    } catch (error) {
      // 无法交给 SessionManager 的消息也只失败一次，避免坏消息阻塞后续队列。
      this.inbox.markHandedOff(entry.id);
      const message = error instanceof Error && error.message === "session_terminal_wait_timeout"
        ? "任务仍在执行，请在 rCoding 中查看最新进度。"
        : "任务暂时无法执行，请稍后再试。";
      await this.sender.sendMessage(entry.channelId, entry.chatId, message)
        .catch(() => undefined);
    }
  }

  private async startOrContinue(entry: FeishuInboxEntry): Promise<RemoteSession> {
    let mapping = this.conversations.get(entry.conversationKey);
    let session = mapping
      ? this.sessions.getSessionById(mapping.sessionId)
      : undefined;
    if (mapping && !session) {
      this.conversations.delete(entry.conversationKey);
      mapping = undefined;
    }
    if (session) {
      await this.waitUntilTurnAvailable(session.id);
      try {
        const continued = await this.sessions.continueSession({
          sessionId: session.id,
          prompt: entry.text,
        });
        if (continued) {
          this.conversations.touch(entry.conversationKey);
          return continued;
        }
      } catch (error) {
        if (isBusyError(error)) {
          await this.waitUntilTurnAvailable(session.id);
          const continued = await this.sessions.continueSession({
            sessionId: session.id,
            prompt: entry.text,
          });
          if (continued) {
            this.conversations.touch(entry.conversationKey);
            return continued;
          }
        } else if (!isNotResumableError(error)) {
          throw error;
        }
      }
      this.conversations.delete(entry.conversationKey);
    }

    const created = await this.sessions.startSession({
      sessionType: "assistant",
      prompt: entry.text,
      title: sessionTitle(entry),
      provider: "codex",
    });
    this.conversations.upsert({
      key: entry.conversationKey,
      channelId: entry.channelId,
      chatType: entry.chatType,
      sessionId: created.id,
    });
    return created;
  }

  private async waitUntilCompleted(sessionId: string): Promise<RemoteSession> {
    while (true) {
      const session = await this.sessions.waitForSessionTerminal(
        sessionId,
        FEISHU_SESSION_TIMEOUT_MS,
      );
      if (session.status !== "waiting-approval") {
        return session;
      }
      await this.waitForStatusChange(sessionId);
    }
  }

  private async waitUntilTurnAvailable(sessionId: string): Promise<void> {
    while (true) {
      const session = this.sessions.getSessionById(sessionId);
      if (!session || !isActiveOrWaiting(session)) {
        return;
      }
      if (session.status === "starting" || session.status === "running") {
        const terminal = await this.sessions.waitForSessionTerminal(
          sessionId,
          FEISHU_SESSION_TIMEOUT_MS,
        );
        if (terminal.status !== "waiting-approval") {
          return;
        }
      }
      await this.waitForStatusChange(sessionId);
    }
  }

  private async waitForStatusChange(sessionId: string): Promise<void> {
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        unsubscribe();
        resolve();
      };
      const unsubscribe = this.sessions.onSessionEvent((message) => {
        if (message.sessionId !== sessionId) return;
        if (message.type === "session-status" || message.type === "session-finished") {
          const current = this.sessions.getSessionById(sessionId);
          if (!current || current.status !== "waiting-approval") finish();
        }
      });
      const current = this.sessions.getSessionById(sessionId);
      if (!current || current.status !== "waiting-approval") finish();
    });
  }

  private fallbackResponse(session: RemoteSession): string {
    if (session.status === "completed") {
      return "任务已完成，请在 rCoding 中查看完整结果。";
    }
    if (session.status === "cancelled") {
      return "任务已取消。";
    }
    return "任务执行失败，请在 rCoding 中查看详情。";
  }

  private resolveIdleWaiters(): void {
    if (this.activeCount !== 0 || this.inbox.size !== 0) return;
    for (const resolve of this.idleWaiters.splice(0)) resolve();
  }
}

