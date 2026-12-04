import path from "node:path";
import type { ApprovalDecision, ApprovalRequest } from "./approval.js";
import type {
  FeishuApprovalCardPayload,
  FeishuApprovalCardUpdatePayload,
  PluginCardActionMessage,
  PluginInboundMessage,
} from "./channel-plugin-ipc.js";
import {
  type FeishuApprovalActionContext,
  type FeishuApprovalTokenCodec,
  FeishuApprovalShortCodeStore,
} from "./feishu-approval-token.js";
import type { FeishuConversationStore } from "./feishu-conversation-store.js";
import type { NotificationChannel } from "./notification.js";
import type { RemoteSession } from "./session.js";

export interface FeishuApprovalSender {
  sendApprovalCard(payload: FeishuApprovalCardPayload): Promise<string>;
  updateApprovalCard(payload: FeishuApprovalCardUpdatePayload): Promise<void>;
}

export interface FeishuApprovalServiceOptions {
  conversations: FeishuConversationStore;
  tokenService: FeishuApprovalTokenCodec;
  shortCodes: FeishuApprovalShortCodeStore;
  getChannel: (channelId: string) => NotificationChannel | undefined;
  getSession: (sessionId: string) => RemoteSession | undefined;
  getApproval: (approvalId: string) => ApprovalRequest | undefined;
  resolveApproval: (
    sessionId: string,
    approvalId: string,
    decision: ApprovalDecision,
    note?: string,
  ) => Promise<ApprovalRequest | undefined>;
  sender: FeishuApprovalSender;
  sessionUrl?: (sessionId: string) => string | undefined;
}

export type FeishuApprovalActionResult = {
  status: "approved" | "rejected" | "already_resolved" | "invalid" | "not_found";
};

function truncate(value: string | undefined, maxChars: number): string | undefined {
  const normalized = value?.replace(/\s+/g, " ").trim();
  if (!normalized) return undefined;
  const chars = [...normalized];
  return chars.length <= maxChars
    ? normalized
    : `${chars.slice(0, maxChars - 1).join("")}…`;
}

export class FeishuApprovalService {
  private readonly options: FeishuApprovalServiceOptions;

  constructor(options: FeishuApprovalServiceOptions) {
    this.options = options;
  }

  async notifyApproval(approval: ApprovalRequest): Promise<void> {
    if (approval.status !== "pending") return;
    const mappings = this.options.conversations.list().filter(
      (mapping) => mapping.sessionId === approval.sessionId,
    );
    const session = this.options.getSession(approval.sessionId);
    if (!session || mappings.length === 0) return;
    const channelIds = [...new Set(mappings.map((mapping) => mapping.channelId))];
    for (const channelId of channelIds) {
      const channel = this.options.getChannel(channelId);
      if (
        !channel
        || channel.type !== "feishu"
        || !channel.enabled
        || !channel.feishu
      ) {
        continue;
      }
      for (const admin of channel.feishu.admins) {
        const acceptContext: FeishuApprovalActionContext = {
          channelId,
          adminOpenId: admin.openId,
          adminChatId: admin.chatId,
          sessionId: approval.sessionId,
          approvalId: approval.id,
          decision: "accept",
        };
        const declineContext: FeishuApprovalActionContext = {
          ...acceptContext,
          decision: "decline",
        };
        const acceptCode = this.options.shortCodes.create(acceptContext);
        const declineCode = this.options.shortCodes.create(declineContext);
        const projectName = approval.cwd
          ? truncate(path.basename(approval.cwd), 80)
          : undefined;
        await this.options.sender.sendApprovalCard({
          channelId,
          chatId: admin.chatId,
          title: "rCoding 需要授权",
          sessionName: session.displayName ?? session.title,
          ...(projectName ? { projectName } : {}),
          summary: truncate(approval.summary || approval.reason, 500)
            ?? "需要确认当前操作",
          ...(truncate(approval.command, 1_000)
            ? { commandPreview: truncate(approval.command, 1_000) }
            : {}),
          acceptToken: this.options.tokenService.sign(acceptContext),
          declineToken: this.options.tokenService.sign(declineContext),
          fallbackText: `按钮不可用时回复：允许 ${acceptCode.code} 或 拒绝 ${declineCode.code}`,
          ...(this.options.sessionUrl?.(approval.sessionId)
            ? { openUrl: this.options.sessionUrl(approval.sessionId) }
            : {}),
        });
      }
    }
  }

  async handleCardAction(
    action: PluginCardActionMessage,
  ): Promise<FeishuApprovalActionResult> {
    const context = this.options.tokenService.verify(action.actionToken, {
      channelId: action.channelId,
      adminOpenId: action.operatorOpenId,
      adminChatId: action.chatId,
    });
    if (!context || !this.isAdmin(context)) return { status: "invalid" };
    return await this.resolve(context, action.messageId);
  }

  async handleTextCommand(
    message: PluginInboundMessage,
  ): Promise<FeishuApprovalActionResult> {
    if (message.chatType !== "p2p") return { status: "invalid" };
    const match = message.text.trim().match(/^(允许|拒绝)\s+([A-Z0-9_-]{6,32})$/u);
    if (!match) return { status: "invalid" };
    const decision = match[1] === "允许" ? "accept" : "decline";
    const context = this.options.shortCodes.consume(match[2]!, {
      channelId: message.channelId,
      adminOpenId: message.senderOpenId,
      adminChatId: message.chatId,
      decision,
    });
    if (!context || !this.isAdmin(context)) return { status: "invalid" };
    return await this.resolve(context);
  }

  private async resolve(
    context: FeishuApprovalActionContext,
    messageId?: string,
  ): Promise<FeishuApprovalActionResult> {
    const approval = this.options.getApproval(context.approvalId);
    if (!approval || approval.sessionId !== context.sessionId) {
      return { status: "not_found" };
    }
    if (approval.status !== "pending") {
      if (messageId) {
        await this.updateCard(context, messageId, "resolved");
      }
      return { status: "already_resolved" };
    }
    const decision: ApprovalDecision = context.decision === "accept"
      ? "approved"
      : "rejected";
    const resolved = await this.options.resolveApproval(
      context.sessionId,
      context.approvalId,
      decision,
      "feishu-one-time",
    );
    if (!resolved) return { status: "already_resolved" };
    if (messageId) {
      await this.updateCard(
        context,
        messageId,
        decision === "approved" ? "accepted" : "declined",
      );
    }
    return { status: decision };
  }

  private isAdmin(context: FeishuApprovalActionContext): boolean {
    const channel = this.options.getChannel(context.channelId);
    return Boolean(
      channel?.type === "feishu"
      && channel.enabled
      && channel.feishu?.admins.some((admin) =>
        admin.openId === context.adminOpenId
        && admin.chatId === context.adminChatId
      ),
    );
  }

  private async updateCard(
    context: FeishuApprovalActionContext,
    messageId: string,
    status: FeishuApprovalCardUpdatePayload["status"],
  ): Promise<void> {
    await this.options.sender.updateApprovalCard({
      channelId: context.channelId,
      chatId: context.adminChatId,
      messageId,
      status,
    }).catch(() => undefined);
  }
}
