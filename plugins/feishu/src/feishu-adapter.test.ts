import assert from "node:assert/strict";
import test from "node:test";
import type {
  CardActionEvent,
  LarkChannelOptions,
  NormalizedMessage,
} from "@larksuiteoapi/node-sdk";
import {
  FeishuAdapter,
  type FeishuChannelLike,
} from "./feishu-adapter.js";
import type { PluginEvent } from "./protocol.js";

class FakeChannel implements FeishuChannelLike {
  botIdentity = { openId: "ou-bot", name: "rCoding" };
  connected = false;
  disconnected = false;
  readonly sent: Array<{ to: string; input: unknown }> = [];
  readonly updated: Array<{ messageId: string; card: object }> = [];
  private readonly handlers = new Map<string, Array<(event: never) => void | Promise<void>>>();

  async connect(): Promise<void> { this.connected = true; }
  async disconnect(): Promise<void> { this.disconnected = true; }
  on(name: string, handler: (event: never) => void | Promise<void>): () => void {
    const list = this.handlers.get(name) ?? [];
    list.push(handler);
    this.handlers.set(name, list);
    return () => this.handlers.set(name, list.filter((entry) => entry !== handler));
  }
  async emit(name: string, event?: unknown): Promise<void> {
    for (const handler of this.handlers.get(name) ?? []) {
      await handler(event as never);
    }
  }
  async send(to: string, input: { markdown: string } | { card: object }): Promise<{ messageId: string }> {
    this.sent.push({ to, input });
    return { messageId: `sent-${this.sent.length}` };
  }
  async updateCard(messageId: string, card: object): Promise<void> {
    this.updated.push({ messageId, card });
  }
}

function normalizedMessage(overrides: Partial<NormalizedMessage> = {}): NormalizedMessage {
  return {
    messageId: "message-1",
    chatId: "chat-1",
    chatType: "p2p",
    senderId: "ou-user",
    content: "你好",
    rawContentType: "text",
    resources: [],
    mentions: [],
    mentionAll: false,
    mentionedBot: false,
    createTime: Date.parse("2026-08-28T00:00:00.000Z"),
    ...overrides,
  };
}

test("连接后转发归一化消息和卡片动作", async () => {
  const channel = new FakeChannel();
  const events: PluginEvent[] = [];
  let options: LarkChannelOptions | undefined;
  const adapter = new FeishuAdapter({
    createChannel: (value) => { options = value; return channel; },
    emit: (event) => events.push(event),
  });

  const identity = await adapter.connect({
    channelId: "channel-1",
    appId: "cli-app",
    appSecret: "secret",
    domain: "feishu",
  });
  await channel.emit("message", normalizedMessage());
  await channel.emit("cardAction", {
    messageId: "card-1",
    chatId: "admin-chat",
    operator: { openId: "ou-admin" },
    action: { value: { token: "signed-token" }, tag: "button" },
  } satisfies CardActionEvent);

  assert.equal(channel.connected, true);
  assert.equal(options?.includeRawEvent, false);
  assert.deepEqual(identity, { botOpenId: "ou-bot", botName: "rCoding" });
  assert.ok(events.some((event) => event.type === "inbound-message"));
  assert.ok(events.some((event) => event.type === "card-action"));
  assert.equal(JSON.stringify(events).includes("secret"), false);
});

test("发送消息、通知和授权卡片复用单个渠道连接", async () => {
  const channel = new FakeChannel();
  const adapter = new FeishuAdapter({
    createChannel: () => channel,
    emit: () => undefined,
  });
  await adapter.connect({
    channelId: "channel-1",
    appId: "cli-app",
    appSecret: "secret",
    domain: "feishu",
  });

  assert.equal(await adapter.sendMessage("channel-1", "chat-1", "回答"), "sent-1");
  assert.equal(await adapter.sendNotification("channel-1", "chat-1", "新闻", "摘要"), "sent-2");
  assert.equal(await adapter.sendApprovalCard({
    channelId: "channel-1",
    chatId: "admin-chat",
    title: "需要授权",
    sessionName: "日常助手",
    summary: "执行命令",
    acceptToken: "accept-token",
    declineToken: "decline-token",
  }), "sent-3");
  await adapter.updateApprovalCard({
    channelId: "channel-1",
    chatId: "admin-chat",
    messageId: "sent-3",
    status: "accepted",
  });

  assert.equal(channel.sent.length, 3);
  assert.equal(channel.updated.length, 1);
  assert.equal(JSON.stringify(channel.sent[2]).includes("accept-token"), true);
});

