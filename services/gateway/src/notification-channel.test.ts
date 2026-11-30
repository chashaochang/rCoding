import assert from "node:assert/strict";
import test from "node:test";
import type { NotificationChannel } from "./notification.js";
import {
  NotificationChannelRegistry,
  truncateNotificationSummary,
  type NotificationChannelAdapter,
} from "./notification-channel.js";

const channel: NotificationChannel = {
  id: "channel-1",
  type: "ilink",
  name: "微信通知",
  enabled: true,
  status: "connected",
  recipientId: "wxid-user",
  createdAt: "2026-08-23T00:00:00.000Z",
  updatedAt: "2026-08-23T00:00:00.000Z",
};

test("渠道注册表按类型发送和测试", async () => {
  const sent: string[] = [];
  const adapter: NotificationChannelAdapter = {
    type: "ilink",
    send: async (_channel, event) => {
      sent.push(event.summary);
      return { success: true, messageId: "message-1" };
    },
    test: async () => ({ success: true }),
  };
  const registry = new NotificationChannelRegistry([adapter]);

  const result = await registry.send(channel, {
    scheduleRunId: "run-1",
    scheduleId: "schedule-1",
    title: "任务完成",
    summary: "新闻摘要",
  });

  assert.equal(result.success, true);
  assert.deepEqual(sent, ["新闻摘要"]);
  assert.equal((await registry.test(channel)).success, true);
});

test("未知、停用和重复 Adapter 都被拒绝", async () => {
  const registry = new NotificationChannelRegistry();
  await assert.rejects(
    () => registry.send(channel, {
      scheduleRunId: "run-1",
      scheduleId: "schedule-1",
      title: "任务完成",
      summary: "摘要",
    }),
    /notification_adapter_not_found/,
  );
  registry.register({
    type: "ilink",
    send: async () => ({ success: true }),
    test: async () => ({ success: true }),
  });
  assert.throws(
    () => registry.register({
      type: "ilink",
      send: async () => ({ success: true }),
      test: async () => ({ success: true }),
    }),
    /notification_adapter_already_registered/,
  );
  await assert.rejects(
    () => registry.send({ ...channel, enabled: false }, {
      scheduleRunId: "run-1",
      scheduleId: "schedule-1",
      title: "任务完成",
      summary: "摘要",
    }),
    /notification_channel_disabled/,
  );
});

test("通知摘要有长度上限且不会截断代理对", () => {
  const summary = `${"a".repeat(798)}😀结尾`;
  const truncated = truncateNotificationSummary(summary, 800);

  assert.equal([...truncated].length, 800);
  assert.ok(truncated.endsWith("…"));
});
