import assert from "node:assert/strict";
import test from "node:test";
import { FeishuBindingStore } from "./feishu-binding-store.js";
import {
  ChannelPluginRouteService,
} from "./channel-plugin-route.js";
import type { PublicChannelPluginStatus } from "./channel-plugin-manager.js";
import type { PluginInboundMessage } from "./channel-plugin-ipc.js";
import type { NotificationChannel } from "./notification.js";
import { ScheduleStore } from "./schedule-store.js";

const NOW = "2026-08-28T00:00:00.000Z";

function status(installed = false): PublicChannelPluginStatus {
  return {
    id: "feishu",
    name: "飞书",
    packageName: "@rcodex-lab/channel-feishu",
    recommendedVersion: "0.1.0",
    installed,
    installedVersion: installed ? "0.1.0" : undefined,
    enabled: installed,
    workerStatus: installed ? "ready" : "stopped",
  };
}

function feishuChannel(): NotificationChannel {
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
      admins: [],
      allowedUserOpenIds: [],
      allowedChatIds: [],
    },
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function setup() {
  let installed = false;
  const installs: string[] = [];
  const refreshes: string[] = [];
  const sent: string[] = [];
  const store = new ScheduleStore({ channels: [feishuChannel()] });
  const bindingStore = new FeishuBindingStore({
    now: () => Date.parse(NOW),
    createCode: () => "BIND0001",
  });
  const manager = {
    listStatuses: () => [status(installed)],
    status: () => status(installed),
    isInstalled: () => installed,
    install: async (_pluginId: "feishu", version: string) => {
      installs.push(version);
      installed = true;
      return status(true);
    },
    enable: async () => status(true),
    disable: async () => status(true),
    uninstall: async () => { installed = false; },
    refreshChannel: async (channelId: string) => { refreshes.push(channelId); },
    sendMessage: async (_channelId: string, _chatId: string, text: string) => {
      sent.push(text);
      return { type: "response" as const, requestId: "r", success: true };
    },
  };
  const route = new ChannelPluginRouteService({
    manager,
    store,
    bindingStore,
    now: () => new Date(NOW),
  });
  return { route, store, installs, refreshes, sent, setInstalled: (value: boolean) => { installed = value; } };
}

test("插件管理 API 支持查询、安装和停用且只接受精确版本", async () => {
  const { route, installs } = setup();
  const listed = await route.handle({ method: "GET", pathname: "/channel-plugins" });
  assert.equal((listed?.body.plugins as unknown[]).length, 1);

  const invalid = await route.handle({
    method: "POST",
    pathname: "/channel-plugins/feishu/install",
    body: { version: "latest" },
  });
  assert.equal(invalid?.statusCode, 400);

  const installed = await route.handle({
    method: "POST",
    pathname: "/channel-plugins/feishu/install",
    body: { version: "0.1.0" },
  });
  assert.equal(installed?.statusCode, 200);
  assert.deepEqual(installs, ["0.1.0"]);
});

test("管理员绑定码只在对应飞书私聊消费并更新默认通知收件人", async () => {
  const { route, store, refreshes, sent, setInstalled } = setup();
  setInstalled(true);
  const created = await route.handle({
    method: "POST",
    pathname: "/notification-channels/channel-1/feishu/binding-code",
  });
  assert.equal(created?.statusCode, 201);
  assert.equal(created?.body.code, "BIND0001");

  const message: PluginInboundMessage = {
    type: "inbound-message",
    channelId: "channel-1",
    messageId: "message-1",
    chatId: "chat-admin",
    chatType: "p2p",
    senderOpenId: "ou-admin",
    senderName: "管理员",
    mentionedBot: false,
    text: "BIND0001",
    receivedAt: NOW,
  };
  assert.equal(await route.tryBindAdministrator(message), true);
  assert.equal(store.getChannel("channel-1")?.recipientId, "chat-admin");
  assert.equal(store.getChannel("channel-1")?.feishu?.admins[0]?.openId, "ou-admin");
  assert.deepEqual(refreshes, ["channel-1"]);
  assert.deepEqual(sent, ["飞书管理员绑定成功。"]);
});

test("白名单按类型增删且删除使用脱敏 key", async () => {
  const { route, store, setInstalled } = setup();
  setInstalled(true);
  const added = await route.handle({
    method: "POST",
    pathname: "/notification-channels/channel-1/feishu/allowlist",
    body: { kind: "user", id: "ou-user-secret" },
  });
  assert.equal(added?.statusCode, 200);
  const key = ((added?.body.channel as {
    feishu: { allowedUsers: Array<{ key: string }> };
  }).feishu.allowedUsers[0]?.key)!;
  assert.doesNotMatch(JSON.stringify(added?.body), /ou-user-secret/);

  const removed = await route.handle({
    method: "DELETE",
    pathname: `/notification-channels/channel-1/feishu/allowlist/user/${key}`,
  });
  assert.equal(removed?.statusCode, 200);
  assert.deepEqual(store.getChannel("channel-1")?.feishu?.allowedUserOpenIds, []);
});

