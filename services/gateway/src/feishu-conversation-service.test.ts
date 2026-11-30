import assert from "node:assert/strict";
import test from "node:test";
import type {
  ContinueSessionRequest,
  StartSessionRequest,
} from "./codex-session-manager.js";
import {
  FeishuConversationStore,
  feishuConversationKey,
} from "./feishu-conversation-store.js";
import {
  FeishuConversationService,
  type FeishuConversationSessionManager,
} from "./feishu-conversation-service.js";
import { FeishuInbox } from "./feishu-inbox.js";
import type { NotificationChannel } from "./notification.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";

const NOW = "2026-08-28T00:00:00.000Z";

function channel(): NotificationChannel {
  return {
    id: "channel-1",
    type: "feishu",
    name: "飞书",
    enabled: true,
    status: "connected",
    feishu: {
      appId: "cli-app",
      appSecret: "secret",
      domain: "feishu",
      admins: [{ openId: "ou-admin", chatId: "chat-admin" }],
      allowedUserOpenIds: ["ou-user", "ou-user-2", "ou-user-3"],
      allowedChatIds: ["chat-group"],
    },
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function remoteSession(id: string, status: RemoteSession["status"] = "completed"): RemoteSession {
  return {
    id,
    sessionType: "assistant",
    provider: "codex",
    providerSessionId: `thread-${id}`,
    title: "飞书对话",
    workspacePath: "",
    status,
    canResume: true,
    resumeStatus: "resumable",
    command: "codex app-server",
    args: [],
    prompt: "你好",
    createdAt: NOW,
    lastUpdatedAt: NOW,
  };
}

function finalAnswer(sessionId: string, text: string): SessionTimelineEntry {
  const message: ServerMessage = {
    type: "session-output",
    sessionId,
    timestamp: NOW,
    payload: {
      sessionId,
      stream: "event",
      eventType: "item/completed",
      jsonPayload: {
        item: { type: "agentMessage", phase: "final_answer", text },
      },
    },
  };
  return { message };
}

function inbound(overrides: Partial<{
  messageId: string;
  chatId: string;
  chatType: "p2p" | "group";
  senderOpenId: string;
  senderName: string;
  mentionedBot: boolean;
  text: string;
}> = {}) {
  return {
    type: "inbound-message" as const,
    channelId: "channel-1",
    messageId: "message-1",
    chatId: "chat-user",
    chatType: "p2p" as const,
    senderOpenId: "ou-user",
    senderName: "用户",
    mentionedBot: false,
    text: "你好",
    receivedAt: NOW,
    ...overrides,
  };
}

class FakeSessions implements FeishuConversationSessionManager {
  readonly sessions = new Map<string, RemoteSession>();
  readonly starts: StartSessionRequest[] = [];
  readonly continues: ContinueSessionRequest[] = [];
  readonly events = new Map<string, SessionTimelineEntry[]>();
  activeWaits = 0;
  maxActiveWaits = 0;
  private sequence = 0;
  private readonly waitResolvers: Array<() => void> = [];
  blockWaits = false;

  async startSession(input: StartSessionRequest): Promise<RemoteSession> {
    this.starts.push(input);
    const session = remoteSession(`session-${++this.sequence}`, "running");
    this.sessions.set(session.id, session);
    this.events.set(session.id, [finalAnswer(session.id, `回答 ${session.id}`)]);
    return session;
  }
  async continueSession(input: ContinueSessionRequest): Promise<RemoteSession | undefined> {
    this.continues.push(input);
    const session = this.sessions.get(input.sessionId);
    if (!session) return undefined;
    session.status = "running";
    this.events.set(session.id, [finalAnswer(session.id, `继续回答 ${session.id}`)]);
    return session;
  }
  getSessionById(sessionId: string): RemoteSession | undefined {
    return this.sessions.get(sessionId);
  }
  async waitForSessionTerminal(sessionId: string): Promise<RemoteSession> {
    this.activeWaits += 1;
    this.maxActiveWaits = Math.max(this.maxActiveWaits, this.activeWaits);
    if (this.blockWaits) {
      await new Promise<void>((resolve) => this.waitResolvers.push(resolve));
    }
    const session = this.sessions.get(sessionId)!;
    session.status = "completed";
    this.activeWaits -= 1;
    return session;
  }
  listRecentSessionEvents(sessionId: string): SessionTimelineEntry[] {
    return this.events.get(sessionId) ?? [];
  }
  onSessionEvent(): () => void { return () => undefined; }
  releaseOne(): void { this.waitResolvers.shift()?.(); }
}

test("同一飞书私聊固定复用日常助手会话并只回复正式结论", async () => {
  const sessions = new FakeSessions();
  const sent: string[] = [];
  const service = new FeishuConversationService({
    sessions,
    inbox: new FeishuInbox(),
    conversations: new FeishuConversationStore(),
    getChannel: () => channel(),
    sender: {
      sendProcessing: async () => undefined,
      sendMessage: async (_channelId, _chatId, text) => { sent.push(text); },
    },
  });

  assert.equal(service.accept(inbound()).status, "accepted");
  await service.waitForIdle();
  assert.equal(sessions.starts.length, 1);
  assert.equal(sessions.starts[0]?.sessionType, "assistant");
  assert.equal(sessions.starts[0]?.workspacePath, undefined);
  assert.deepEqual(sent, ["回答 session-1"]);

  assert.equal(service.accept(inbound({ messageId: "message-2", text: "继续" })).status, "accepted");
  await service.waitForIdle();
  assert.equal(sessions.continues.length, 1);
  assert.equal(sessions.continues[0]?.sessionId, "session-1");
  assert.deepEqual(sent, ["回答 session-1", "继续回答 session-1"]);
});

test("映射会话被删除后自动创建新的日常助手会话", async () => {
  const sessions = new FakeSessions();
  const conversations = new FeishuConversationStore();
  conversations.upsert({
    key: feishuConversationKey("channel-1", "p2p", "ou-user"),
    channelId: "channel-1",
    chatType: "p2p",
    sessionId: "deleted-session",
  });
  const service = new FeishuConversationService({
    sessions,
    inbox: new FeishuInbox(),
    conversations,
    getChannel: () => channel(),
    sender: { sendProcessing: async () => undefined, sendMessage: async () => undefined },
  });

  service.accept(inbound());
  await service.waitForIdle();
  assert.equal(sessions.starts.length, 1);
  assert.equal(conversations.get(feishuConversationKey("channel-1", "p2p", "ou-user"))?.sessionId, "session-1");
});

test("不同飞书会话全局最多并行两个，同一会话保持串行", async () => {
  const sessions = new FakeSessions();
  sessions.blockWaits = true;
  const service = new FeishuConversationService({
    sessions,
    inbox: new FeishuInbox(),
    conversations: new FeishuConversationStore(),
    getChannel: () => channel(),
    sender: { sendProcessing: async () => undefined, sendMessage: async () => undefined },
  });

  service.accept(inbound({ messageId: "m1", senderOpenId: "ou-user", chatId: "c1" }));
  service.accept(inbound({ messageId: "m2", senderOpenId: "ou-user-2", chatId: "c2" }));
  service.accept(inbound({ messageId: "m3", senderOpenId: "ou-user-3", chatId: "c3" }));
  service.accept(inbound({ messageId: "m4", senderOpenId: "ou-user", chatId: "c1", text: "第二条" }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sessions.starts.length, 2);
  assert.equal(sessions.maxActiveWaits, 2);

  sessions.releaseOne();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sessions.starts.length, 3);
  sessions.releaseOne();
  sessions.releaseOne();
  await new Promise((resolve) => setImmediate(resolve));
  sessions.releaseOne();
  await service.waitForIdle();
  assert.equal(sessions.maxActiveWaits, 2);
  assert.equal(sessions.continues.length, 1);
});

test("拒绝非白名单消息，队列满时返回明确繁忙回复", async () => {
  const sessions = new FakeSessions();
  const sent: string[] = [];
  const service = new FeishuConversationService({
    sessions,
    inbox: new FeishuInbox(),
    conversations: new FeishuConversationStore(),
    getChannel: () => channel(),
    sender: {
      sendProcessing: async () => undefined,
      sendMessage: async (_channelId, _chatId, text) => { sent.push(text); },
    },
    autoDrain: false,
  });
  assert.equal(service.accept(inbound({ senderOpenId: "ou-denied" })).status, "forbidden");
  for (let index = 0; index < 5; index += 1) {
    service.accept(inbound({ messageId: `queued-${index}` }));
  }
  assert.equal(service.accept(inbound({ messageId: "overflow" })).status, "conversation_full");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, ["当前会话消息较多，请稍后再试。"]);
});

