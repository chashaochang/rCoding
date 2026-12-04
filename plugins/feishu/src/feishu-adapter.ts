import {
  createLarkChannel,
  Domain,
  LarkChannelError,
  LoggerLevel,
  type CardActionEvent,
  type LarkChannel,
  type LarkChannelOptions,
  type NormalizedMessage,
} from "@larksuiteoapi/node-sdk";
import { normalizeInboundMessage } from "./message-normalizer.js";
import type {
  ApprovalCardPayload,
  ApprovalCardUpdatePayload,
  PluginChannelConfig,
  PluginEvent,
} from "./protocol.js";

export interface FeishuChannelLike {
  botIdentity?: { openId: string; name: string };
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  on(name: "message", handler: (message: NormalizedMessage) => void | Promise<void>): () => void;
  on(name: "cardAction", handler: (event: CardActionEvent) => void | Promise<void>): () => void;
  on(name: "error", handler: (error: LarkChannelError) => void): () => void;
  on(name: "reconnecting", handler: () => void): () => void;
  on(name: "reconnected", handler: () => void): () => void;
  send(to: string, input: { markdown: string } | { card: object }): Promise<{ messageId: string }>;
  updateCard(messageId: string, card: object): Promise<void>;
}

export interface FeishuAdapterOptions {
  createChannel?: (options: LarkChannelOptions) => FeishuChannelLike;
  emit: (event: PluginEvent) => void;
}

interface ManagedChannel {
  channel: FeishuChannelLike;
  unsubscribers: Array<() => void>;
}

function mapError(error: unknown): { errorCode: string; retryable: boolean } {
  if (error instanceof LarkChannelError) {
    return {
      errorCode: `feishu_${error.code}`,
      retryable: ["rate_limited", "send_timeout", "not_connected", "unknown"].includes(error.code),
    };
  }
  const message = error instanceof Error ? error.message : "unknown";
  if (message === "feishu_message_too_long") {
    return { errorCode: message, retryable: false };
  }
  return { errorCode: "feishu_unknown", retryable: true };
}

function approvalCard(payload: ApprovalCardPayload): object {
  const details = [
    `**会话：** ${payload.sessionName}`,
    payload.projectName ? `**项目：** ${payload.projectName}` : undefined,
    `**操作：** ${payload.summary}`,
    payload.commandPreview ? `\n\`\`\`\n${payload.commandPreview}\n\`\`\`` : undefined,
    payload.fallbackText ? `\n${payload.fallbackText}` : undefined,
  ].filter(Boolean).join("\n");
  return {
    schema: "2.0",
    config: { wide_screen_mode: true },
    header: {
      template: "blue",
      title: { tag: "plain_text", content: payload.title },
    },
    body: {
      elements: [
        { tag: "markdown", content: details },
        {
          tag: "column_set",
          flex_mode: "none",
          horizontal_spacing: "8px",
          columns: [
            {
              tag: "column",
              width: "auto",
              elements: [{
                tag: "button",
                type: "primary",
                text: { tag: "plain_text", content: "允许本次" },
                value: { token: payload.acceptToken },
              }],
            },
            {
              tag: "column",
              width: "auto",
              elements: [{
                tag: "button",
                type: "danger",
                text: { tag: "plain_text", content: "拒绝" },
                value: { token: payload.declineToken },
              }],
            },
            ...(payload.openUrl ? [{
              tag: "column",
              width: "auto",
              elements: [{
                tag: "button",
                type: "default",
                text: { tag: "plain_text", content: "在 rCoding 中查看" },
                multi_url: { url: payload.openUrl },
              }],
            }] : []),
          ],
        },
      ],
    },
  };
}

function approvalResultCard(payload: ApprovalCardUpdatePayload): object {
  const labels = {
    accepted: "已允许本次操作",
    declined: "已拒绝本次操作",
    expired: "授权请求已过期",
    resolved: "授权请求已在 rCoding 中处理",
  } as const;
  return {
    schema: "2.0",
    config: { wide_screen_mode: true },
    header: {
      template: payload.status === "accepted" ? "green" : "grey",
      title: { tag: "plain_text", content: "rCoding 授权" },
    },
    body: { elements: [{ tag: "markdown", content: labels[payload.status] }] },
  };
}

function actionToken(event: CardActionEvent): string | undefined {
  if (
    typeof event.action.value !== "object"
    || event.action.value === null
    || Array.isArray(event.action.value)
  ) {
    return undefined;
  }
  const token = (event.action.value as Record<string, unknown>).token;
  return typeof token === "string" && token.length > 0 ? token : undefined;
}

export class FeishuAdapter {
  private readonly createChannel: (options: LarkChannelOptions) => FeishuChannelLike;
  private readonly emit: (event: PluginEvent) => void;
  private readonly channels = new Map<string, ManagedChannel>();

  constructor(options: FeishuAdapterOptions) {
    this.createChannel = options.createChannel
      ?? ((channelOptions) => createLarkChannel(channelOptions) as LarkChannel);
    this.emit = options.emit;
  }

  async connect(config: PluginChannelConfig): Promise<{
    botOpenId?: string;
    botName?: string;
  }> {
    if (this.channels.size >= 5 && !this.channels.has(config.channelId)) {
      throw new Error("feishu_channel_limit_reached");
    }
    await this.disconnect(config.channelId);
    this.emit({ type: "status", channelId: config.channelId, status: "connecting" });
    const channel = this.createChannel({
      appId: config.appId,
      appSecret: config.appSecret,
      domain: config.domain === "lark" ? Domain.Lark : Domain.Feishu,
      transport: "websocket",
      includeRawEvent: false,
      loggerLevel: LoggerLevel.error,
      logger: {
        error: () => undefined,
        warn: () => undefined,
        info: () => undefined,
        debug: () => undefined,
        trace: () => undefined,
      },
      source: "rcoding-channel-feishu",
      handshakeTimeoutMs: 15_000,
      safety: {
        dedup: { ttl: 24 * 60 * 60, maxEntries: 5_000 },
        chatQueue: { enabled: true },
        staleMessageWindowMs: 10 * 60 * 1_000,
      },
      policy: {
        dmMode: "open",
        requireMention: true,
        respondToMentionAll: false,
      },
      outbound: {
        textChunkLimit: 3_500,
        retry: { maxAttempts: 2, baseDelayMs: 500 },
        ssrfGuard: true,
      },
    });
    const unsubscribers = [
      channel.on("message", async (message) => {
        try {
          const inbound = normalizeInboundMessage(config.channelId, message);
          if (inbound) this.emit(inbound);
        } catch (error) {
          const mapped = mapError(error);
          this.emit({ type: "error", channelId: config.channelId, errorCode: mapped.errorCode });
        }
      }),
      channel.on("cardAction", async (event) => {
        const token = actionToken(event);
        if (!token) return;
        this.emit({
          type: "card-action",
          channelId: config.channelId,
          chatId: event.chatId,
          operatorOpenId: event.operator.openId,
          actionToken: token,
          ...(event.messageId ? { messageId: event.messageId } : {}),
        });
      }),
      channel.on("error", (error) => {
        const mapped = mapError(error);
        this.emit({
          type: "status",
          channelId: config.channelId,
          status: "error",
          errorCode: mapped.errorCode,
        });
      }),
      channel.on("reconnecting", () => {
        this.emit({ type: "status", channelId: config.channelId, status: "reconnecting" });
      }),
      channel.on("reconnected", () => {
        this.emit({ type: "status", channelId: config.channelId, status: "connected" });
      }),
    ];
    this.channels.set(config.channelId, { channel, unsubscribers });
    try {
      await channel.connect();
      this.emit({ type: "status", channelId: config.channelId, status: "connected" });
      return {
        ...(channel.botIdentity?.openId ? { botOpenId: channel.botIdentity.openId } : {}),
        ...(channel.botIdentity?.name ? { botName: channel.botIdentity.name } : {}),
      };
    } catch (error) {
      await this.disconnect(config.channelId);
      const mapped = mapError(error);
      this.emit({
        type: "status",
        channelId: config.channelId,
        status: "error",
        errorCode: mapped.errorCode,
      });
      throw error;
    }
  }

  async disconnect(channelId: string): Promise<void> {
    const managed = this.channels.get(channelId);
    if (!managed) return;
    this.channels.delete(channelId);
    for (const unsubscribe of managed.unsubscribers) unsubscribe();
    await managed.channel.disconnect();
    this.emit({ type: "status", channelId, status: "offline" });
  }

  async disconnectAll(): Promise<void> {
    await Promise.all([...this.channels.keys()].map((channelId) => this.disconnect(channelId)));
  }

  async sendMessage(channelId: string, chatId: string, text: string): Promise<string> {
    const channel = this.requireChannel(channelId);
    const result = await channel.send(chatId, { markdown: text });
    return result.messageId;
  }

  async sendNotification(
    channelId: string,
    chatId: string,
    title: string,
    summary: string,
  ): Promise<string> {
    return await this.sendMessage(channelId, chatId, `**${title}**\n\n${summary}`);
  }

  async sendApprovalCard(payload: ApprovalCardPayload): Promise<string> {
    const result = await this.requireChannel(payload.channelId).send(
      payload.chatId,
      { card: approvalCard(payload) },
    );
    return result.messageId;
  }

  async updateApprovalCard(payload: ApprovalCardUpdatePayload): Promise<void> {
    await this.requireChannel(payload.channelId).updateCard(
      payload.messageId,
      approvalResultCard(payload),
    );
  }

  private requireChannel(channelId: string): FeishuChannelLike {
    const channel = this.channels.get(channelId)?.channel;
    if (!channel) throw new Error("feishu_not_connected");
    return channel;
  }
}

export function mapFeishuOperationError(error: unknown): {
  errorCode: string;
  retryable: boolean;
} {
  return mapError(error);
}
