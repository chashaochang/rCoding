import assert from "node:assert/strict";
import test from "node:test";
import {
  CHANNEL_PLUGIN_MAX_IPC_BYTES,
  parsePluginToGatewayMessage,
  validateGatewayToPluginMessage,
} from "./channel-plugin-ipc.js";

test("接受封闭的初始化、入站消息和响应 Schema", () => {
  assert.deepEqual(validateGatewayToPluginMessage({
    type: "initialize",
    requestId: "req-1",
    apiVersion: 1,
  }), {
    type: "initialize",
    requestId: "req-1",
    apiVersion: 1,
  });

  assert.deepEqual(parsePluginToGatewayMessage({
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
  }), {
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

test("拒绝未知类型、多余字段、原始事件和超长用户文本", () => {
  assert.throws(
    () => parsePluginToGatewayMessage({ type: "raw-event", payload: {} }),
    /channel_plugin_message_type_invalid/,
  );
  assert.throws(
    () => parsePluginToGatewayMessage({
      type: "ready",
      requestId: "req-1",
      pluginId: "feishu",
      apiVersion: 1,
      appSecret: "secret",
    }),
    /channel_plugin_message_fields_invalid/,
  );
  assert.throws(
    () => parsePluginToGatewayMessage({
      type: "inbound-message",
      channelId: "channel-1",
      messageId: "message-1",
      chatId: "chat-1",
      chatType: "p2p",
      senderOpenId: "ou-user",
      mentionedBot: false,
      text: "字".repeat(8_001),
      receivedAt: "2026-08-28T00:00:00.000Z",
    }),
    /channel_plugin_text_too_long/,
  );
});

test("IPC 单条消息严格限制为 64KB", () => {
  const oversized = {
    type: "log",
    level: "info",
    message: "x".repeat(CHANNEL_PLUGIN_MAX_IPC_BYTES),
  };
  assert.throws(
    () => parsePluginToGatewayMessage(oversized),
    /channel_plugin_message_too_large/,
  );
});

