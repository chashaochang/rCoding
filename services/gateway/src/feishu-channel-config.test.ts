import assert from "node:assert/strict";
import test from "node:test";
import {
  assertUniqueFeishuAppId,
  parseFeishuChannelConfig,
  publicFeishuChannelConfig,
} from "./feishu-channel-config.js";
import type { NotificationChannel } from "./notification.js";

const NOW = "2026-08-28T00:00:00.000Z";

test("解析飞书配置并去重白名单", () => {
  const config = parseFeishuChannelConfig({
    appId: "cli-app",
    appSecret: "secret-value",
    domain: "feishu",
    admins: [{ openId: "ou-admin", chatId: "oc-admin", displayName: "管理员" }],
    allowedUserOpenIds: ["ou-user", "ou-user"],
    allowedChatIds: ["oc-group", "oc-group"],
  });

  assert.deepEqual(config.allowedUserOpenIds, ["ou-user"]);
  assert.deepEqual(config.allowedChatIds, ["oc-group"]);
  assert.equal(config.admins.length, 1);
});

test("限制管理员和白名单容量并保留旧 Secret", () => {
  assert.throws(
    () => parseFeishuChannelConfig({
      appId: "cli-app",
      appSecret: "secret",
      domain: "feishu",
      admins: Array.from({ length: 6 }, (_, index) => ({
        openId: `ou-${index}`,
        chatId: `oc-${index}`,
      })),
    }),
    /feishu_admin_limit_reached/,
  );

  const preserved = parseFeishuChannelConfig({
    appId: "cli-app",
    domain: "lark",
  }, {
    appId: "cli-old",
    appSecret: "existing-secret",
    domain: "feishu",
    admins: [],
    allowedUserOpenIds: [],
    allowedChatIds: [],
  });
  assert.equal(preserved.appSecret, "existing-secret");
  assert.equal(preserved.domain, "lark");
});

test("公共配置不返回 Secret、完整 open ID 或 chat ID", () => {
  const publicConfig = publicFeishuChannelConfig(parseFeishuChannelConfig({
    appId: "cli-app-secret",
    appSecret: "app-secret-value",
    domain: "feishu",
    botOpenId: "ou-bot-secret",
    botName: "rCoding",
    admins: [{ openId: "ou-admin-secret", chatId: "oc-admin-secret", displayName: "管理员" }],
    allowedUserOpenIds: ["ou-user-secret"],
    allowedChatIds: ["oc-group-secret"],
  }));
  const serialized = JSON.stringify(publicConfig);

  assert.equal(publicConfig.secretConfigured, true);
  assert.equal(publicConfig.adminCount, 1);
  assert.doesNotMatch(serialized, /app-secret-value|ou-admin-secret|oc-admin-secret|ou-user-secret|oc-group-secret|ou-bot-secret/);
});

test("同一个飞书 App ID 不能配置多个启用渠道", () => {
  const channels: NotificationChannel[] = [{
    id: "channel-1",
    type: "feishu",
    name: "飞书",
    enabled: true,
    status: "connected",
    feishu: parseFeishuChannelConfig({
      appId: "cli-app",
      appSecret: "secret",
      domain: "feishu",
    }),
    createdAt: NOW,
    updatedAt: NOW,
  }];
  assert.throws(
    () => assertUniqueFeishuAppId(channels, "cli-app"),
    /feishu_app_already_exists/,
  );
  assert.doesNotThrow(
    () => assertUniqueFeishuAppId(channels, "cli-app", "channel-1"),
  );
});

