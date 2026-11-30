import assert from "node:assert/strict";
import test from "node:test";
import type { ApprovalDecision, ApprovalRequest } from "./approval.js";
import {
  FeishuApprovalService,
} from "./feishu-approval-service.js";
import {
  FeishuApprovalShortCodeStore,
  FeishuApprovalTokenService,
} from "./feishu-approval-token.js";
import { FeishuConversationStore } from "./feishu-conversation-store.js";
import type { PluginCardActionMessage, PluginInboundMessage } from "./channel-plugin-ipc.js";
import type { NotificationChannel } from "./notification.js";
import type { RemoteSession } from "./session.js";

const NOW = "2026-08-28T00:00:00.000Z";

function approval(status: ApprovalRequest["status"] = "pending"): ApprovalRequest {
  return {
    id: "approval-1",
    sessionId: "session-1",
    backendRequestId: 1,
    status,
    summary: "执行命令",
    reason: "需要访问项目文件",
    source: "event",
    requestMethod: "item/commandExecution/requestApproval",
    command: "npm install --ignore-scripts",
    cwd: "/data/project-secret",
    createdAt: NOW,
  };
}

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
      admins: [{ openId: "ou-admin", chatId: "chat-admin", displayName: "管理员" }],
      allowedUserOpenIds: ["ou-user"],
      allowedChatIds: [],
    },
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function session(): RemoteSession {
  return {
    id: "session-1",
    sessionType: "assistant",
    provider: "codex",
    providerSessionId: "thread-1",
    title: "飞书 · 用户",
    workspacePath: "",
    status: "waiting-approval",
    command: "codex app-server",
    args: [],
    prompt: "安装依赖",
    createdAt: NOW,
    lastUpdatedAt: NOW,
  };
}

function setup() {
  const conversations = new FeishuConversationStore();
  conversations.upsert({
    key: "conversation-1",
    channelId: "channel-1",
    chatType: "p2p",
    sessionId: "session-1",
  });
  let currentApproval = approval();
  const decisions: ApprovalDecision[] = [];
  const cards: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const tokenService = new FeishuApprovalTokenService(Buffer.alloc(32, 9), {
    now: () => Date.parse(NOW),
    createNonce: () => "nonce-1",
  });
  const shortCodes = new FeishuApprovalShortCodeStore({
    now: () => Date.parse(NOW),
    createCode: (() => {
      let sequence = 0;
      return () => `CODE${String(++sequence).padStart(4, "0")}`;
    })(),
  });
  const service = new FeishuApprovalService({
    conversations,
    tokenService,
    shortCodes,
    getChannel: () => channel(),
    getSession: () => session(),
    getApproval: () => currentApproval,
    resolveApproval: async (_sessionId, _approvalId, decision) => {
      if (currentApproval.status !== "pending") return undefined;
      decisions.push(decision);
      currentApproval = {
        ...currentApproval,
        status: decision,
        resolvedAt: NOW,
      };
      return currentApproval;
    },
    sender: {
      sendApprovalCard: async (payload) => {
        cards.push(payload as unknown as Record<string, unknown>);
        return "card-message-1";
      },
      updateApprovalCard: async (payload) => {
        updates.push(payload as unknown as Record<string, unknown>);
      },
    },
    sessionUrl: () => "https://code.rcodex.org/console/session/session-1",
  });
  return {
    service,
    tokenService,
    shortCodes,
    cards,
    updates,
    decisions,
    getApproval: () => currentApproval,
  };
}

test("仅向映射会话的管理员私聊发送单次授权卡片", async () => {
  const { service, cards } = setup();
  await service.notifyApproval(approval());

  assert.equal(cards.length, 1);
  assert.equal(cards[0]?.chatId, "chat-admin");
  assert.match(String(cards[0]?.fallbackText), /允许 CODE0001|拒绝 CODE0002/);
  const serialized = JSON.stringify(cards[0]);
  assert.doesNotMatch(serialized, /rawEvent|\/data\/project-secret/);
  assert.match(serialized, /project-secret/);
  assert.doesNotMatch(serialized, /always|总是允许/);
});

test("卡片动作只允许绑定管理员处理一次", async () => {
  const { service, cards, decisions, getApproval } = setup();
  await service.notifyApproval(approval());
  const action: PluginCardActionMessage = {
    type: "card-action",
    channelId: "channel-1",
    chatId: "chat-admin",
    operatorOpenId: "ou-admin",
    actionToken: String(cards[0]?.acceptToken),
    messageId: "card-message-1",
  };
  assert.equal((await service.handleCardAction(action)).status, "approved");
  assert.deepEqual(decisions, ["approved"]);
  assert.equal(getApproval().status, "approved");
  assert.equal((await service.handleCardAction(action)).status, "already_resolved");
  assert.deepEqual(decisions, ["approved"]);

  const denied = await service.handleCardAction({
    ...action,
    operatorOpenId: "ou-other",
  });
  assert.equal(denied.status, "invalid");
});

test("管理员可使用一次性文本短码允许或拒绝", async () => {
  const { service, cards, decisions } = setup();
  await service.notifyApproval(approval());
  const fallbackText = String(cards[0]?.fallbackText);
  const code = fallbackText.match(/拒绝\s+([A-Z0-9]+)/)?.[1];
  assert.ok(code);
  const message: PluginInboundMessage = {
    type: "inbound-message",
    channelId: "channel-1",
    messageId: "message-command",
    chatId: "chat-admin",
    chatType: "p2p",
    senderOpenId: "ou-admin",
    mentionedBot: false,
    text: `拒绝 ${code}`,
    receivedAt: NOW,
  };
  assert.equal((await service.handleTextCommand(message)).status, "rejected");
  assert.deepEqual(decisions, ["rejected"]);
});
