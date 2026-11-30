import assert from "node:assert/strict";
import test from "node:test";
import { IlinkManagedWorker, IlinkNotificationChannelAdapter } from "./ilink-notification-channel.js";
import { NotificationChannelRegistry } from "./notification-channel.js";
import { publicNotificationChannel } from "./notification-channel-public.js";
import type { NotificationChannel } from "./notification.js";
import { ScheduleDraftService } from "./schedule-draft-service.js";
import { ScheduleRouteService } from "./schedule-route.js";
import { ScheduleStore } from "./schedule-store.js";
import { ScheduleToolTokenRegistry } from "./schedule-tool-policy.js";

const NOW = "2026-10-20T05:40:00.000Z";
function channel(overrides: Partial<NotificationChannel> = {}): NotificationChannel {
  return { id: "wx", type: "ilink", name: "微信通知", enabled: true, status: "connected",
    recipientId: "recipient-private", accountId: "bot-private", token: "login-private",
    baseUrl: "https://ilinkai.weixin.qq.com", createdAt: NOW, updatedAt: NOW, ...overrides };
}

function setup(initial = channel()) {
  const store = new ScheduleStore({ channels: [initial] });
  const sent: string[] = [];
  let failure = false;
  const client = {
    sendText: async (input: { contextToken?: string }) => {
      sent.push(input.contextToken ?? "");
      return failure ? { success: false, errorCode: "ilink_send_failed", upstreamCode: -2 }
        : { success: true };
    },
    getUpdates: async () => ({ syncCursor: "cursor", contextTokens: { "recipient-private": "context-private" } }),
  };
  const registry = new NotificationChannelRegistry([
    new IlinkNotificationChannelAdapter(client, store, { log: () => {} }),
    { type: "feishu", send: async () => ({ success: true }), test: async () => ({ success: true }) },
  ]);
  const route = new ScheduleRouteService({ store, drafts: new ScheduleDraftService(store),
    tokenRegistry: new ScheduleToolTokenRegistry(), notificationRegistry: registry,
    engine: { refresh() {}, dispatchRun() { return false; } }, getSession: () => undefined });
  const worker = new IlinkManagedWorker(store, client);
  const testSend = () => route.handleAuthenticated({ method: "POST", pathname: "/notification-channels/wx/test", body: {} });
  return { store, route, sent, worker, testSend, fail: () => { failure = true; } };
}

test("微信引导只依据实际接收人的非空上下文，公开响应不含凭据", () => {
  for (const contextTokens of [undefined, {}, { other: "context-private" }, { "recipient-private": "  " }]) {
    const result = publicNotificationChannel(channel({ contextTokens }));
    assert.equal(result.needsUserMessage, true);
    assert.doesNotMatch(JSON.stringify(result), /login-private|recipient-private|context-private|contextTokens/);
  }
  assert.equal(publicNotificationChannel(channel({ contextTokens: { "recipient-private": "context-private" } })).needsUserMessage, false);
  assert.equal(publicNotificationChannel(channel({ type: "feishu" })).needsUserMessage, undefined);
});

test("未发消息时测试返回可操作错误，收到消息后才调用发送", async () => {
  const f = setup();
  const waiting = await f.testSend();
  assert.equal(waiting?.statusCode, 409);
  assert.equal(waiting?.body.error, "ilink_context_required");
  assert.equal(f.sent.length, 0);
  assert.equal(f.store.getChannel("wx")?.lastDeliveryAt, undefined);
  await f.worker.pollOnce("wx");
  const list = await f.route.handleAuthenticated({ method: "GET", pathname: "/notification-channels" });
  assert.equal((list?.body.channels as Array<Record<string, unknown>>)[0]?.needsUserMessage, false);
  assert.doesNotMatch(JSON.stringify(list), /login-private|recipient-private|context-private/);
  const success = await f.testSend();
  assert.equal(success?.statusCode, 200);
  assert.deepEqual(f.sent, ["context-private"]);
});

test("收到消息后的真实上游拒绝继续返回发送失败，不误报缺少消息", async () => {
  const f = setup(channel({ contextTokens: { "recipient-private": "context-private" } }));
  f.fail();
  const response = await f.testSend();
  assert.equal(response?.statusCode, 502);
  assert.equal(response?.body.error, "ilink_send_failed");
  assert.equal(f.sent.length, 1);
});

test("停用和凭据缺失优先保留原错误，飞书测试不要求微信消息", async () => {
  const disabled = setup(channel({ enabled: false }));
  assert.equal((await disabled.testSend())?.body.error, "notification_channel_disabled");
  const incomplete = setup(channel({ token: undefined }));
  assert.equal((await incomplete.testSend())?.body.error, "ilink_credentials_missing");
  const feishu = setup(channel({ type: "feishu" }));
  assert.equal((await feishu.testSend())?.statusCode, 200);
});
