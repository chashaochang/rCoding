import assert from "node:assert/strict";
import test from "node:test";
import type { NormalizedMessage } from "@larksuiteoapi/node-sdk";
import { normalizeInboundMessage } from "./message-normalizer.js";

function message(overrides: Partial<NormalizedMessage> = {}): NormalizedMessage {
  return {
    messageId: "message-1",
    chatId: "chat-1",
    chatType: "p2p",
    senderId: "ou-user",
    senderName: "测试用户",
    content: " 你好 ",
    rawContentType: "text",
    resources: [],
    mentions: [],
    mentionAll: false,
    mentionedBot: false,
    createTime: Date.parse("2026-08-28T00:00:00.000Z"),
    ...overrides,
  };
}

test("归一化私聊文本且不携带 SDK 原始事件", () => {
  assert.deepEqual(normalizeInboundMessage("channel-1", message()), {
    type: "inbound-message",
    channelId: "channel-1",
    messageId: "message-1",
    chatId: "chat-1",
    chatType: "p2p",
    senderOpenId: "ou-user",
    senderName: "测试用户",
    mentionedBot: false,
    text: "你好",
    receivedAt: "2026-08-28T00:00:00.000Z",
  });
});

test("群聊未提及机器人时忽略，超长文本明确拒绝", () => {
  assert.equal(normalizeInboundMessage("channel-1", message({
    chatType: "group",
    mentionedBot: false,
  })), undefined);
  assert.throws(
    () => normalizeInboundMessage("channel-1", message({ content: "字".repeat(8_001) })),
    /feishu_message_too_long/,
  );
});

