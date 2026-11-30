import assert from "node:assert/strict";
import test from "node:test";
import {
  IlinkManagedWorker,
  IlinkNotificationChannelAdapter,
  type IlinkClientLike,
} from "./ilink-notification-channel.js";
import type { NotificationChannel } from "./notification.js";
import { ScheduleStore } from "./schedule-store.js";

const NOW = "2026-08-23T00:00:00.000Z";

function channel(overrides: Partial<NotificationChannel> = {}): NotificationChannel {
  return {
    id: "channel-1",
    type: "ilink",
    name: "微信通知",
    enabled: true,
    status: "connected",
    recipientId: "wxid-user",
    accountId: "bot-1",
    token: "token-1",
    baseUrl: "https://ilinkai.weixin.qq.com",
    contextTokens: { "wxid-user": "context-1" },
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

test("Adapter 使用运行与渠道生成稳定 client_id", async () => {
  const clientIds: string[] = [];
  const client: IlinkClientLike = {
    sendText: async (input) => {
      clientIds.push(input.clientId);
      return { success: true };
    },
    getUpdates: async () => ({ syncCursor: "", contextTokens: {} }),
  };
  const adapter = new IlinkNotificationChannelAdapter(client);
  const event = {
    scheduleRunId: "run-1",
    scheduleId: "schedule-1",
    title: "任务完成",
    summary: "新闻摘要",
  };

  await adapter.send(channel(), event);
  await adapter.send(channel(), event);
  await adapter.send(channel(), {
    ...event,
    scheduleRunId: "run-2",
  });

  assert.equal(clientIds.length, 3);
  assert.equal(clientIds[0], clientIds[1]);
  assert.notEqual(clientIds[1], clientIds[2]);
});

test("Adapter 连续测试发送使用不同 client_id", async () => {
  const clientIds: string[] = [];
  const store = new ScheduleStore({ channels: [channel()] });
  const adapter = new IlinkNotificationChannelAdapter({
    sendText: async (input) => {
      clientIds.push(input.clientId);
      return { success: true };
    },
    getUpdates: async () => ({ syncCursor: "", contextTokens: {} }),
  }, store);

  await adapter.test(channel());
  await adapter.test(channel());

  assert.equal(clientIds.length, 2);
  assert.notEqual(clientIds[0], clientIds[1]);
});

test("Adapter 清理失效 context token 后使用相同 client_id 回退一次", async () => {
  const inputs: Array<{
    clientId: string;
    contextToken?: string;
  }> = [];
  const storedChannel = channel();
  const store = new ScheduleStore({ channels: [storedChannel] });
  const adapter = new IlinkNotificationChannelAdapter({
    sendText: async (input) => {
      inputs.push({
        clientId: input.clientId,
        contextToken: input.contextToken,
      });
      return inputs.length === 1
        ? {
          success: false,
          errorCode: "ilink_context_expired",
          retryable: false,
        }
        : { success: true };
    },
    getUpdates: async () => ({ syncCursor: "", contextTokens: {} }),
  }, store);

  const result = await adapter.send(storedChannel, {
    scheduleRunId: "run-stale-token",
    scheduleId: "schedule-1",
    title: "任务完成",
    summary: "新闻摘要",
  });

  assert.equal(result.success, true);
  assert.equal(inputs.length, 2);
  assert.equal(inputs[0]?.contextToken, "context-1");
  assert.equal(inputs[1]?.contextToken, undefined);
  assert.equal(inputs[0]?.clientId, inputs[1]?.clientId);
  assert.equal(
    store.getChannel(storedChannel.id)?.contextTokens?.["wxid-user"],
    undefined,
  );
});

test("Adapter 不删除 worker 并发刷新的 context token", async () => {
  const storedChannel = channel();
  const store = new ScheduleStore({ channels: [storedChannel] });
  let attempts = 0;
  const adapter = new IlinkNotificationChannelAdapter({
    sendText: async () => {
      attempts += 1;
      if (attempts === 1) {
        const current = store.getChannel(storedChannel.id)!;
        store.saveChannel({
          ...current,
          contextTokens: { "wxid-user": "context-new" },
          updatedAt: "2026-08-23T00:00:01.000Z",
        });
        return {
          success: false,
          errorCode: "ilink_context_expired",
          retryable: false,
        };
      }
      return { success: true };
    },
    getUpdates: async () => ({ syncCursor: "", contextTokens: {} }),
  }, store);

  const result = await adapter.send(storedChannel, {
    scheduleRunId: "run-concurrent-token",
    scheduleId: "schedule-1",
    title: "任务完成",
    summary: "新闻摘要",
  });

  assert.equal(result.success, true);
  assert.equal(attempts, 2);
  assert.equal(
    store.getChannel(storedChannel.id)?.contextTokens?.["wxid-user"],
    "context-new",
  );
});

test("Adapter 记录脱敏投递日志和 token 回退次数", async () => {
  const logs: Array<Record<string, unknown>> = [];
  const storedChannel = channel();
  const store = new ScheduleStore({ channels: [storedChannel] });
  let attempts = 0;
  const adapter = new IlinkNotificationChannelAdapter({
    sendText: async () => {
      attempts += 1;
      return attempts === 1
        ? {
          success: false,
          errorCode: "ilink_context_expired",
          retryable: false,
        }
        : { success: true, messageId: "message-secret" };
    },
    getUpdates: async () => ({ syncCursor: "", contextTokens: {} }),
  }, store, {
    now: () => new Date(NOW),
    log: (entry: Record<string, unknown>) => logs.push(entry),
  });

  const result = await adapter.send(storedChannel, {
    scheduleRunId: "run-log",
    scheduleId: "schedule-1",
    title: "任务完成",
    summary: "不能进入日志的正文",
  });

  assert.equal(result.success, true);
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0], {
    timestamp: NOW,
    channelId: "channel-1",
    deliveryKind: "schedule",
    scheduleRunId: "run-log",
    success: true,
    errorCode: undefined,
    attempts: 2,
    contextTokenFallback: true,
    chunkCount: 1,
    completedChunks: 1,
    upstreamCode: undefined,
  });
  assert.doesNotMatch(JSON.stringify(logs[0]), /context-1|wxid-user|正文|secret/);
});

test("Adapter token 回退失败后不再发起第三次请求", async () => {
  const logs: Array<Record<string, unknown>> = [];
  const storedChannel = channel();
  const store = new ScheduleStore({ channels: [storedChannel] });
  let attempts = 0;
  const adapter = new IlinkNotificationChannelAdapter({
    sendText: async () => {
      attempts += 1;
      return {
        success: false,
        errorCode: "ilink_context_expired",
        retryable: false,
      };
    },
    getUpdates: async () => ({ syncCursor: "", contextTokens: {} }),
  }, store, {
    now: () => new Date(NOW),
    log: (entry: Record<string, unknown>) => logs.push(entry),
  });

  const result = await adapter.send(storedChannel, {
    scheduleRunId: "run-fallback-failed",
    scheduleId: "schedule-1",
    title: "任务完成",
    summary: "新闻摘要",
  });

  assert.equal(result.success, false);
  assert.equal(result.errorCode, "ilink_context_expired");
  assert.equal(attempts, 2);
  assert.equal(logs.length, 1);
  assert.equal(logs[0]?.attempts, 2);
  assert.equal(logs[0]?.contextTokenFallback, true);
});

test("Adapter 要求凭据和接收人完整", async () => {
  const adapter = new IlinkNotificationChannelAdapter({
    sendText: async () => ({ success: true }),
    getUpdates: async () => ({ syncCursor: "", contextTokens: {} }),
  });

  const result = await adapter.send(channel({ token: undefined }), {
    scheduleRunId: "run-1",
    scheduleId: "schedule-1",
    title: "任务完成",
    summary: "摘要",
  });

  assert.equal(result.success, false);
  assert.equal(result.errorCode, "ilink_credentials_missing");
  assert.equal(result.retryable, false);
});

test("managed worker 只更新 context token，不产生入站会话事件", async () => {
  const store = new ScheduleStore({ channels: [channel({ syncCursor: "cursor-1" })] });
  let inboundCalls = 0;
  const worker = new IlinkManagedWorker(store, {
    sendText: async () => ({ success: true }),
    getUpdates: async () => ({
      syncCursor: "cursor-2",
      contextTokens: { "wxid-user": "context-2" },
    }),
  }, {
    now: () => new Date(NOW),
    onInboundMessage: () => {
      inboundCalls += 1;
    },
  });

  await worker.pollOnce("channel-1");

  const updated = store.getChannel("channel-1");
  assert.equal(updated?.syncCursor, "cursor-2");
  assert.equal(updated?.contextTokens?.["wxid-user"], "context-2");
  assert.equal(inboundCalls, 0);
});
