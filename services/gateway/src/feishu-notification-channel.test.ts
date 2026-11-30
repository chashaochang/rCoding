import assert from "node:assert/strict";
import test from "node:test";
import {
  FeishuNotificationChannelAdapter,
} from "./feishu-notification-channel.js";
import type { NotificationChannel } from "./notification.js";

function channel(overrides: Partial<NotificationChannel> = {}): NotificationChannel {
  return {
    id: "channel-1",
    type: "feishu",
    name: "飞书",
    enabled: true,
    status: "connected",
    recipientId: "chat-admin",
    createdAt: "2026-08-28T00:00:00.000Z",
    updatedAt: "2026-08-28T00:00:00.000Z",
    ...overrides,
  };
}

test("飞书通知和测试发送复用插件宿主", async () => {
  const sends: unknown[] = [];
  const adapter = new FeishuNotificationChannelAdapter({
    isInstalled: () => true,
    sendNotification: async (...args) => {
      sends.push(args);
      return { success: true, messageId: "message-1" };
    },
    sendMessage: async (...args) => {
      sends.push(args);
      return { success: true, messageId: "message-2" };
    },
  });
  const result = await adapter.send(channel(), {
    scheduleRunId: "run-1",
    scheduleId: "schedule-1",
    title: "任务完成",
    summary: "摘要",
  });
  assert.equal(result.success, true);
  assert.equal((await adapter.test(channel())).success, true);
  assert.equal(sends.length, 2);
});

test("未安装、未连接和缺少收件人返回稳定错误码", async () => {
  const unavailable = new FeishuNotificationChannelAdapter({
    isInstalled: () => false,
    sendNotification: async () => ({ success: true }),
    sendMessage: async () => ({ success: true }),
  });
  assert.deepEqual(await unavailable.test(channel()), {
    success: false,
    errorCode: "feishu_plugin_not_installed",
    retryable: false,
  });

  const adapter = new FeishuNotificationChannelAdapter({
    isInstalled: () => true,
    sendNotification: async () => ({ success: true }),
    sendMessage: async () => ({ success: true }),
  });
  assert.equal((await adapter.test(channel({ status: "offline" }))).errorCode, "feishu_channel_offline");
  assert.equal((await adapter.test(channel({ recipientId: undefined }))).errorCode, "feishu_recipient_missing");
});

