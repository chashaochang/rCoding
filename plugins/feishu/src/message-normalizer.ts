import type { NormalizedMessage } from "@larksuiteoapi/node-sdk";
import {
  MAX_INBOUND_TEXT_CHARS,
  type NormalizedInboundMessage,
} from "./protocol.js";

export function normalizeInboundMessage(
  channelId: string,
  message: NormalizedMessage,
): NormalizedInboundMessage | undefined {
  if (message.chatType === "group" && !message.mentionedBot) {
    return undefined;
  }
  const text = message.content.trim();
  if (text.length === 0) {
    return undefined;
  }
  if ([...text].length > MAX_INBOUND_TEXT_CHARS) {
    throw new Error("feishu_message_too_long");
  }
  const senderName = message.senderName?.trim();
  return {
    type: "inbound-message",
    channelId,
    messageId: message.messageId,
    chatId: message.chatId,
    chatType: message.chatType,
    senderOpenId: message.senderId,
    ...(senderName ? { senderName } : {}),
    mentionedBot: message.mentionedBot,
    text,
    receivedAt: new Date(message.createTime).toISOString(),
  };
}

