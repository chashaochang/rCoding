import assert from "node:assert/strict";
import test from "node:test";
import { IlinkNotificationChannelAdapter, IlinkManagedWorker, type IlinkClientLike } from "./ilink-notification-channel.js";
import { IlinkClient } from "./ilink-client.js";
import { NotificationChannelRegistry } from "./notification-channel.js";
import { NotificationOutboxWorker } from "./notification-outbox.js";
import { ScheduleStore, MAX_OUTBOX_CONTENT_BYTES } from "./schedule-store.js";
import type { NotificationChannel } from "./notification.js";

const NOW = "2026-10-20T00:00:00.000Z";
const channel: NotificationChannel = { id: "wx", type: "ilink", name: "微信", enabled: true,
  status: "connected", recipientId: "user", accountId: "bot", token: "secret",
  baseUrl: "https://ilinkai.weixin.qq.com", contextTokens: { user: "context-secret" }, createdAt: NOW, updatedAt: NOW };
const credentials = { accountId: "bot", token: "secret", baseUrl: channel.baseUrl! };
const input = { credentials, recipientId: "user", text: "hello", clientId: "id" };
const getUpdates = async () => ({ syncCursor: "next", contextTokens: {} });

test("通用 -2 不猜成限流或登录失效，具体错误单独分类且不透传敏感正文", async () => {
  for (const [payload, expected, retryable] of [
    [{ ret: -2, errmsg: "unknown error" }, "ilink_send_failed", true],
    [{ ret: -2, errmsg: "invalid parameter secret user context-secret" }, "ilink_invalid_request", false],
    [{ ret: -2, errmsg: "context token expired" }, "ilink_context_expired", false],
    [{ ret: -2, errmsg: "rate limit exceeded" }, "ilink_rate_limited", true],
    [{ ret: -14 }, "ilink_session_expired", false],
  ] as const) {
    const client = new IlinkClient({ fetch: async () => new Response(JSON.stringify(payload)) });
    const result = await client.sendText(input);
    assert.equal(result.errorCode, expected);
    assert.equal(result.retryable, retryable);
    assert.equal(result.upstreamCode, payload.ret);
    assert.doesNotMatch(JSON.stringify(result), /secret|user/);
  }
});

test("正常长轮询超时不标为断线，发送仍保留空白", async () => {
  const client = new IlinkClient({ fetch: async () => { throw new DOMException("timeout", "TimeoutError"); } });
  const result = await client.getUpdates(credentials, "cursor");
  assert.equal(result.syncCursor, "cursor");
  assert.equal(result.timedOut, true);
  let body: any;
  const sender = new IlinkClient({ fetch: async (_url, options) => {
    body = JSON.parse(String(options?.body)); return new Response('{"ret":0}');
  } });
  await sender.sendText({ ...input, text: "  保留\n\n" });
  assert.equal(body.msg.item_list[0].text_item.text, "  保留\n\n");
});

test("HTTP 限流与非法 JSON 结构不能误报投递成功", async () => {
  for (const value of ["null", "[]", '"ok"']) {
    const client = new IlinkClient({ fetch: async () => new Response(value) });
    await assert.rejects(() => client.sendText(input), /ilink_response_invalid/);
  }
  const limited = new IlinkClient({ fetch: async () => new Response("{}", { status: 429 }) });
  await assert.rejects(() => limited.sendText(input), /ilink_rate_limited/);
});

test("在途轮询不复活删除或禁用渠道，不覆盖新凭据和发送失败", async () => {
  for (const action of ["delete", "disable", "rebind", "delivery"] as const) {
    const store = new ScheduleStore({ channels: [channel] });
    let resolve!: (v: any) => void;
    const worker = new IlinkManagedWorker(store, { sendText: async () => ({ success: true }),
      getUpdates: () => new Promise((r) => { resolve = r; }) });
    const pending = worker.pollOnce(channel.id);
    if (action === "delete") store.deleteChannel(channel.id);
    else store.saveChannel({ ...channel, ...(action === "disable" ? { enabled: false, status: "disabled" as const }
      : action === "rebind" ? { token: "new-secret", syncCursor: "new" } : { lastDeliveryErrorCode: "ilink_rate_limited" }) });
    resolve({ syncCursor: "old", contextTokens: {} });
    await pending;
    const current = store.getChannel(channel.id);
    if (action === "delete") assert.equal(current, undefined);
    if (action === "disable") assert.equal(current?.status, "disabled");
    if (action === "rebind") { assert.equal(current?.token, "new-secret"); assert.equal(current?.syncCursor, "new"); }
    if (action === "delivery") assert.equal(current?.lastDeliveryErrorCode, "ilink_rate_limited");
  }
});

test("完整正文分段，部分成功后持久恢复仅重发未确认段", async () => {
  let now = new Date(NOW);
  let store = new ScheduleStore({ channels: [channel] });
  const content = "第一段\n" + "新闻🙂\n".repeat(1600);
  const entry = store.enqueueNotification({ scheduleRunId: "run", scheduleId: "schedule", channelId: channel.id,
    title: "标题", summary: "摘要", content, now: NOW });
  const sent: Array<{ text: string; clientId: string }> = [];
  const delays: number[] = [];
  const client: IlinkClientLike = { getUpdates, sendText: async (input) => {
    sent.push(input);
    return sent.length === 2 ? { success: false, errorCode: "ilink_rate_limited", retryable: true } : { success: true };
  } };
  const makeWorker = () => new NotificationOutboxWorker(store, new NotificationChannelRegistry([
    new IlinkNotificationChannelAdapter(client, store, { now: () => now, log: () => {}, sleep: async (delay) => {
      delays.push(delay); now = new Date(now.getTime() + delay);
    } }),
  ]), { now: () => now, random: () => 0 });
  await makeWorker().processDue();
  assert.equal(store.getOutboxEntry(entry.id)?.deliveryProgress?.nextChunk, 1);
  assert.equal(store.getOutboxEntry(entry.id)?.status, "failed");
  store = new ScheduleStore(JSON.parse(JSON.stringify(store.toSnapshot())));
  now = new Date(now.getTime() + 5000);
  await makeWorker().processDue();
  assert.equal(store.getOutboxEntry(entry.id)?.status, "delivered");
  assert.equal(store.getOutboxEntry(entry.id)?.content, undefined);
  assert.equal(sent[1]?.clientId, sent[2]?.clientId);
  assert.notEqual(sent[0]?.clientId, sent[1]?.clientId);
  assert.equal([sent[0], ...sent.slice(2)].map((s) => s!.text.replace(/^\[\d+\/\d+\]\n/, "")).join(""), "标题\n\n" + content);
  assert.ok(delays.every((d) => d >= 1000));
  assert.equal(store.getChannel(channel.id)?.lastDeliveryErrorCode, undefined);
});

test("登录过期不删除上下文或盲目重发，未知网络异常不泄漏凭据", async () => {
  const store = new ScheduleStore({ channels: [channel] });
  let calls = 0;
  const logs: unknown[] = [];
  const adapter = new IlinkNotificationChannelAdapter({ getUpdates, sendText: async () => {
    calls += 1; return { success: false, errorCode: "ilink_session_expired", retryable: false, upstreamCode: -14 };
  } }, store, { log: (log) => logs.push(log) });
  await adapter.test(channel);
  assert.equal(calls, 1);
  assert.equal(store.getChannel(channel.id)?.contextTokens?.user, "context-secret");
  assert.equal(store.getChannel(channel.id)?.lastDeliveryUpstreamCode, -14);
  const broken = new IlinkNotificationChannelAdapter({ getUpdates, sendText: async () => {
    throw Error("token secret context-secret user");
  } }, store, { log: (log) => logs.push(log) });
  const result = await broken.test(channel);
  assert.equal(result.errorCode, "ilink_network_error");
  assert.doesNotMatch(JSON.stringify(logs), /context-secret|token secret/);
});

test("同渠道测试和定时通知不交错，分段等待时停用即停止", async () => {
  const store = new ScheduleStore({ channels: [channel] });
  let resolve!: (value: any) => void;
  let calls = 0;
  const adapter = new IlinkNotificationChannelAdapter({ getUpdates, sendText: async () => {
    calls += 1;
    return new Promise((r) => { resolve = r; });
  } }, store, { log: () => {}, sleep: async () => {
    store.saveChannel({ ...channel, enabled: false, status: "disabled" });
  } });
  const sending = adapter.send(channel, { scheduleRunId: "run", scheduleId: "schedule", title: "新闻", summary: "中".repeat(5000) });
  await new Promise<void>((r) => setImmediate(r));
  const concurrent = await adapter.test(channel);
  assert.equal(concurrent.errorCode, "ilink_send_in_progress");
  resolve({ success: true });
  const stopped = await sending;
  assert.equal(stopped.errorCode, "ilink_channel_changed");
  assert.equal(calls, 1);
});

test("进程退出后 sending 恢复排队并保留进度，全文总预算有界且终态释放", () => {
  let store = new ScheduleStore();
  const content = "a".repeat(64 * 1024);
  for (let index = 0; index <= MAX_OUTBOX_CONTENT_BYTES / content.length; index++) {
    store.enqueueNotification({ scheduleRunId: `r${index}`, scheduleId: "s", channelId: "wx", title: "标题", summary: "摘要", content });
  }
  const snapshot = store.toSnapshot();
  assert.ok(snapshot.outbox.reduce((sum, e) => sum + Buffer.byteLength(e.content ?? ""), 0) <= MAX_OUTBOX_CONTENT_BYTES);
  assert.equal(snapshot.outbox.at(-1)?.preparationErrorCode, "notification_content_capacity_exceeded");
  const first = snapshot.outbox[0]!;
  const deliveryProgress = { fingerprint: "fingerprint", nextChunk: 1, chunkCount: 18 };
  store.updateOutbox(first.id, (e) => ({ ...e, status: "sending", deliveryProgress }));
  store = new ScheduleStore(JSON.parse(JSON.stringify(store.toSnapshot())));
  assert.equal(store.getOutboxEntry(first.id)?.status, "queued");
  assert.deepEqual(store.getOutboxEntry(first.id)?.deliveryProgress, deliveryProgress);
  store.updateOutbox(first.id, (e) => ({ ...e, status: "delivered" }));
  const next = store.enqueueNotification({ scheduleRunId: "after", scheduleId: "s", channelId: "wx", title: "标题", summary: "摘要", content });
  assert.equal(next.content, content);
});

test("worker 停止取消在途请求且不回写，正常空轮询不伪造连接成功", async () => {
  const store = new ScheduleStore({ channels: [{ ...channel, status: "error", lastErrorCode: "ilink_network_error" }] });
  const idle = new IlinkManagedWorker(store, { sendText: async () => ({ success: true }),
    getUpdates: async () => ({ syncCursor: "", contextTokens: {}, timedOut: true }) });
  await idle.pollOnce(channel.id);
  assert.equal(store.getChannel(channel.id)?.status, "error");
  let resolve!: (value: any) => void;
  let signal: AbortSignal | undefined;
  const worker = new IlinkManagedWorker(store, { sendText: async () => ({ success: true }),
    getUpdates: async (_creds, _cursor, currentSignal) => { signal = currentSignal; return new Promise((r) => { resolve = r; }); } });
  const pending = worker.pollOnce(channel.id);
  worker.stop();
  assert.equal(signal?.aborted, true);
  resolve({ syncCursor: "old", contextTokens: {} });
  await pending;
  assert.equal(store.getChannel(channel.id)?.status, "error");
});
