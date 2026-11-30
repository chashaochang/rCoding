import assert from "node:assert/strict";
import test from "node:test";
import type { NotificationChannelAdapter } from "./notification-channel.js";
import { NotificationChannelRegistry } from "./notification-channel.js";
import { NotificationOutboxWorker } from "./notification-outbox.js";
import { FeishuNotificationChannelAdapter } from "./feishu-notification-channel.js";
import type { NotificationChannel } from "./notification.js";
import { ScheduleStore } from "./schedule-store.js";
import type { ScheduleRun } from "./schedule.js";

const NOW = new Date("2026-08-23T00:00:00.000Z");

function run(status: ScheduleRun["status"] = "succeeded"): ScheduleRun {
  return {
    id: "run-1",
    scheduleId: "schedule-1",
    plannedAt: NOW.toISOString(),
    status,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  };
}

function channel(id = "channel-1"): NotificationChannel {
  return {
    id,
    type: "ilink",
    name: "微信通知",
    enabled: true,
    status: "connected",
    recipientId: "wxid-user",
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  };
}

function seedStore(channelCount = 1): ScheduleStore {
  const store = new ScheduleStore({
    runs: [run()],
    channels: Array.from({ length: channelCount }, (_, index) =>
      channel(`channel-${index + 1}`)
    ),
  });
  for (let index = 0; index < channelCount; index += 1) {
    store.enqueueNotification({
      scheduleRunId: "run-1",
      scheduleId: "schedule-1",
      channelId: `channel-${index + 1}`,
      title: "任务完成",
      summary: "新闻摘要",
      now: NOW.toISOString(),
    });
  }
  return store;
}

test("投递成功后更新 Outbox 和运行通知结果，不改变任务结果", async () => {
  const store = seedStore();
  const registry = new NotificationChannelRegistry([{
    type: "ilink",
    send: async () => ({ success: true, messageId: "message-1" }),
    test: async () => ({ success: true }),
  }]);
  const worker = new NotificationOutboxWorker(store, registry, {
    now: () => new Date(NOW),
    random: () => 0,
  });

  await worker.processDue();

  assert.equal(store.listOutbox().items[0]?.status, "delivered");
  assert.equal(store.getRun("run-1")?.status, "succeeded");
  assert.equal(
    store.getRun("run-1")?.notificationResults?.[0]?.status,
    "delivered",
  );
});

test("投递失败最多重试三次后 abandoned", async () => {
  let current = new Date(NOW);
  const store = seedStore();
  const adapter: NotificationChannelAdapter = {
    type: "ilink",
    send: async () => ({ success: false, errorCode: "temporary_failure" }),
    test: async () => ({ success: false, errorCode: "temporary_failure" }),
  };
  const worker = new NotificationOutboxWorker(
    store,
    new NotificationChannelRegistry([adapter]),
    { now: () => new Date(current), random: () => 0 },
  );

  await worker.processDue();
  assert.equal(store.listOutbox().items[0]?.status, "failed");
  current = new Date("2026-08-23T00:00:01.000Z");
  await worker.processDue();
  current = new Date("2026-08-23T00:00:03.000Z");
  await worker.processDue();

  const entry = store.listOutbox().items[0];
  assert.equal(entry?.attemptCount, 3);
  assert.equal(entry?.status, "abandoned");
  assert.equal(
    store.getRun("run-1")?.notificationResults?.[0]?.status,
    "abandoned",
  );
});

test("同一渠道一秒只发送一条，其余条目延后", async () => {
  const store = new ScheduleStore({ runs: [run()], channels: [channel()] });
  store.enqueueNotification({
    scheduleRunId: "run-1",
    scheduleId: "schedule-1",
    channelId: "channel-1",
    title: "第一条",
    summary: "一",
    now: NOW.toISOString(),
  });
  store.enqueueNotification({
    scheduleRunId: "run-2",
    scheduleId: "schedule-1",
    channelId: "channel-1",
    title: "第二条",
    summary: "二",
    now: NOW.toISOString(),
  });
  let sends = 0;
  const registry = new NotificationChannelRegistry([{
    type: "ilink",
    send: async () => {
      sends += 1;
      return { success: true };
    },
    test: async () => ({ success: true }),
  }]);
  const worker = new NotificationOutboxWorker(store, registry, {
    now: () => new Date(NOW),
    random: () => 0,
  });

  await worker.processDue();

  assert.equal(sends, 1);
  assert.equal(
    store.listOutbox().items.filter((entry) => entry.status === "queued").length,
    1,
  );
  assert.equal(
    store.listOutbox().items.find((entry) => entry.status === "queued")
      ?.nextAttemptAt,
    "2026-08-23T00:00:01.000Z",
  );
});

test("未知渠道直接 abandoned，不做无意义重试", async () => {
  const store = seedStore();
  const worker = new NotificationOutboxWorker(
    store,
    new NotificationChannelRegistry(),
    { now: () => new Date(NOW), random: () => 0 },
  );

  await worker.processDue();

  const entry = store.listOutbox().items[0];
  assert.equal(entry?.status, "abandoned");
  assert.equal(entry?.errorCode, "notification_adapter_not_found");
});

test("手动测试占用渠道时继续排队，不消耗通知重试次数", async () => {
  const store = seedStore();
  let now = new Date(NOW);
  const registry = new NotificationChannelRegistry([{ type: "ilink",
    send: async () => ({ success: false, errorCode: "ilink_send_in_progress", retryable: true }),
    test: async () => ({ success: true }) }]);
  const worker = new NotificationOutboxWorker(store, registry, { now: () => now });
  for (let i = 0; i < 5; i++) { await worker.processDue(); now = new Date(now.getTime() + 2000); }
  const entry = store.listOutbox().items[0]!;
  assert.equal(entry.status, "queued");
  assert.equal(entry.attemptCount, 0);
});

test("飞书渠道通过插件适配器投递并保留 Outbox 幂等结果", async () => {
  const feishuChannel: NotificationChannel = {
    id: "channel-feishu",
    type: "feishu",
    name: "飞书通知",
    enabled: true,
    status: "connected",
    recipientId: "chat-admin",
    feishu: {
      appId: "cli-app",
      appSecret: "secret",
      domain: "feishu",
      admins: [],
      allowedUserOpenIds: [],
      allowedChatIds: [],
    },
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  };
  const store = new ScheduleStore({
    runs: [run()],
    channels: [feishuChannel],
  });
  const first = store.enqueueNotification({
    scheduleRunId: "run-1",
    scheduleId: "schedule-1",
    channelId: feishuChannel.id,
    title: "任务完成",
    summary: "飞书摘要",
    now: NOW.toISOString(),
  });
  const duplicate = store.enqueueNotification({
    scheduleRunId: "run-1",
    scheduleId: "schedule-1",
    channelId: feishuChannel.id,
    title: "任务完成",
    summary: "飞书摘要",
    now: NOW.toISOString(),
  });
  const sends: Array<Record<string, string>> = [];
  const registry = new NotificationChannelRegistry([
    new FeishuNotificationChannelAdapter({
      isInstalled: () => true,
      sendNotification: async (channelId, chatId, title, summary) => {
        sends.push({ channelId, chatId, title, summary });
        return { success: true, messageId: "message-feishu" };
      },
      sendMessage: async () => ({ success: true }),
    }),
  ]);
  const worker = new NotificationOutboxWorker(store, registry, {
    now: () => new Date(NOW),
    random: () => 0,
  });

  assert.equal(duplicate.id, first.id);
  await worker.processDue();

  assert.deepEqual(sends, [{
    channelId: "channel-feishu",
    chatId: "chat-admin",
    title: "任务完成",
    summary: "飞书摘要",
  }]);
  assert.equal(store.getOutboxEntry(first.id)?.status, "delivered");
  assert.equal(
    store.getRun("run-1")?.notificationResults?.[0]?.status,
    "delivered",
  );
});
