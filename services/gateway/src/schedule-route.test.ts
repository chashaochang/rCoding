import assert from "node:assert/strict";
import test from "node:test";
import { NotificationChannelRegistry } from "./notification-channel.js";
import type { ServerMessage } from "./protocol.js";
import { ScheduleDraftService } from "./schedule-draft-service.js";
import {
  isAuthenticatedScheduleRoute,
  ScheduleRouteService,
  type ScheduleRouteEngine,
} from "./schedule-route.js";
import { ScheduleStore } from "./schedule-store.js";
import { ScheduleToolTokenRegistry } from "./schedule-tool-policy.js";
import type { RemoteSession } from "./session.js";

const NOW = new Date("2026-08-23T00:00:00.000Z");

function scheduleInput(name = "新闻任务") {
  return {
    name,
    description: "每天整理新闻",
    executionMode: "assistant",
    trigger: {
      type: "cron",
      expression: "0 8 * * *",
      timezone: "Asia/Shanghai",
    },
    prompt: "搜索并整理今天的新闻",
    notificationChannelIds: [],
    notifyOnFailure: true,
    notificationSummaryMaxChars: 800,
    maxRuntimeSeconds: 900,
    maxHeartbeatWaitSeconds: 600,
    maxConsecutiveFailures: 3,
  };
}

function session(id: string): RemoteSession {
  return {
    id,
    sessionType: "assistant",
    provider: "codex",
    providerSessionId: `thread-${id}`,
    title: "助手",
    workspacePath: "",
    status: "completed",
    canResume: true,
    resumeStatus: "resumable",
    command: "codex app-server",
    args: [],
    prompt: "创建任务",
    scheduleToolsEnabled: true,
    createdAt: NOW.toISOString(),
    lastUpdatedAt: NOW.toISOString(),
  };
}

function setup(options: {
  renderIlinkQrSvg?: (value: string) => Promise<string>;
  feishuPluginInstalled?: boolean;
} = {}) {
  const store = new ScheduleStore();
  const idSequences = new Map<string, number>();
  const createId = (prefix: string) => {
    const next = (idSequences.get(prefix) ?? 0) + 1;
    idSequences.set(prefix, next);
    return `${prefix}-${next}`;
  };
  const tokens = new ScheduleToolTokenRegistry({
    createToken: () => "internal-token",
    now: () => NOW.getTime(),
  });
  const events: ServerMessage[] = [];
  const drafts = new ScheduleDraftService(store, {
    now: () => new Date(NOW),
    createId: (prefix) => createId(prefix),
    createToken: () => "confirm-token",
    onEvent: (event) => events.push(event),
  });
  const dispatched: string[] = [];
  const engine: ScheduleRouteEngine = {
    refresh: () => {},
    dispatchRun: (runId) => {
      dispatched.push(runId);
      store.updateRun(runId, (run) => ({
        ...run,
        status: "succeeded",
        finishedAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      }));
      return true;
    },
  };
  const route = new ScheduleRouteService({
    store,
    drafts,
    tokenRegistry: tokens,
    engine,
    notificationRegistry: new NotificationChannelRegistry(),
    getSession: (sessionId) => sessionId === "session-a"
      ? session(sessionId)
      : undefined,
    now: () => new Date(NOW),
    createId,
    renderIlinkQrSvg: options.renderIlinkQrSvg,
    isFeishuPluginInstalled: () => options.feishuPluginInstalled === true,
  });
  return { store, tokens, drafts, events, dispatched, route };
}

test("定时任务路由不截获飞书插件管理路径", () => {
  assert.equal(isAuthenticatedScheduleRoute("/notification-channels"), true);
  assert.equal(isAuthenticatedScheduleRoute("/notification-channels/channel-1"), true);
  assert.equal(
    isAuthenticatedScheduleRoute("/notification-channels/channel-1/feishu"),
    true,
  );
  assert.equal(
    isAuthenticatedScheduleRoute(
      "/notification-channels/channel-1/feishu/binding-code",
    ),
    false,
  );
  assert.equal(
    isAuthenticatedScheduleRoute(
      "/notification-channels/channel-1/feishu/allowlist",
    ),
    false,
  );
  assert.equal(
    isAuthenticatedScheduleRoute(
      "/notification-channels/channel-1/feishu/admins/admin-key",
    ),
    false,
  );
});

test("飞书渠道仅在插件已安装时创建且公共响应保持脱敏", async () => {
  const unavailable = setup();
  const denied = await unavailable.route.handleAuthenticated({
    method: "POST",
    pathname: "/notification-channels/feishu",
    body: {
      appId: "cli-app-secret",
      appSecret: "app-secret-value",
      domain: "feishu",
    },
  });
  assert.equal(denied?.statusCode, 400);
  assert.equal(denied?.body.error, "feishu_plugin_not_installed");

  const { route, store } = setup({ feishuPluginInstalled: true });
  const created = await route.handleAuthenticated({
    method: "POST",
    pathname: "/notification-channels/feishu",
    body: {
      name: "研发飞书",
      appId: "cli-app-secret",
      appSecret: "app-secret-value",
      domain: "feishu",
    },
  });
  assert.equal(created?.statusCode, 201);
  assert.equal(store.getChannel("channel-1")?.feishu?.appSecret, "app-secret-value");

  const listed = await route.handleAuthenticated({
    method: "GET",
    pathname: "/notification-channels",
  });
  const serialized = JSON.stringify(listed?.body);
  assert.doesNotMatch(serialized, /app-secret-value|cli-app-secret/);
  assert.match(serialized, /研发飞书/);
});

test("后台任务 API 支持创建、分页、版本化更新和立即执行", async () => {
  const { store, dispatched, route } = setup();
  const created = await route.handleAuthenticated({
    method: "POST",
    pathname: "/schedules",
    body: { input: scheduleInput() },
  });

  assert.equal(created?.statusCode, 201);
  const scheduleId = (created?.body as { schedule: { id: string } }).schedule.id;
  assert.equal(store.listSchedules().total, 1);

  const listed = await route.handleAuthenticated({
    method: "GET",
    pathname: "/schedules",
    searchParams: new URLSearchParams("limit=500&status=active"),
  });
  assert.equal((listed?.body as { limit: number }).limit, 100);

  const updated = await route.handleAuthenticated({
    method: "PUT",
    pathname: `/schedules/${scheduleId}`,
    body: { expectedVersion: 1, input: scheduleInput("早报") },
  });
  assert.equal(
    (updated?.body as { schedule: { name: string; version: number } }).schedule.name,
    "早报",
  );
  assert.equal(
    (updated?.body as { schedule: { version: number } }).schedule.version,
    2,
  );

  const run = await route.handleAuthenticated({
    method: "POST",
    pathname: `/schedules/${scheduleId}/run-once`,
    body: { expectedVersion: 2 },
  });
  assert.equal(run?.statusCode, 202);
  assert.deepEqual(dispatched, [
    (run?.body as { run: { id: string } }).run.id,
  ]);
});

test("内部工具只接受 loopback、会话绑定 token 且写操作只建草稿", async () => {
  const { store, tokens, events, route } = setup();
  tokens.issue("session-a");

  const remoteDenied = await route.handleInternal({
    remoteAddress: "192.168.1.10",
    authorization: "Bearer internal-token",
    body: {
      sourceSessionId: "session-a",
      operation: "list_schedules",
      arguments: {},
    },
  });
  assert.equal(remoteDenied.statusCode, 403);

  const sessionDenied = await route.handleInternal({
    remoteAddress: "127.0.0.1",
    authorization: "Bearer internal-token",
    body: {
      sourceSessionId: "session-b",
      operation: "list_schedules",
      arguments: {},
    },
  });
  assert.equal(sessionDenied.statusCode, 401);

  const drafted = await route.handleInternal({
    remoteAddress: "::ffff:127.0.0.1",
    authorization: "Bearer internal-token",
    body: {
      sourceSessionId: "session-a",
      operation: "create_schedule_draft",
      arguments: { input: scheduleInput() },
    },
  });

  assert.equal(drafted.statusCode, 200);
  assert.equal(store.listSchedules().total, 0);
  assert.equal(store.getDraft("draft-1")?.status, "pending");
  assert.equal(events.length, 1);
  assert.equal(
    "confirmationToken" in ((drafted.body as { result: object }).result),
    false,
  );
});

test("内部工具可读取脱敏通知渠道供草稿引用", async () => {
  const { store, tokens, route } = setup();
  store.saveChannel({
    id: "channel-ilink-1",
    type: "ilink",
    name: "微信通知",
    enabled: true,
    status: "connected",
    recipientId: "wx-user-secret",
    accountId: "account-secret",
    baseUrl: "https://ilink.example.com",
    token: "secret-token",
    contextTokens: { sync: "secret-sync" },
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  });
  tokens.issue("session-a");

  const response = await route.handleInternal({
    remoteAddress: "127.0.0.1",
    authorization: "Bearer internal-token",
    body: {
      sourceSessionId: "session-a",
      operation: "list_notification_channels",
      arguments: {},
    },
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual((response.body as { result: unknown }).result, {
    items: [{
      id: "channel-ilink-1",
      type: "ilink",
      name: "微信通知",
      enabled: true,
      status: "connected",
      recipientConfigured: true,
    }],
    total: 1,
  });
  const serialized = JSON.stringify(response.body);
  assert.doesNotMatch(serialized, /secret|wx-user|baseUrl|contextTokens|token/);
});

test("草稿确认后才创建活动任务且立即执行草稿会被派发", async () => {
  const { route, store, tokens, drafts, dispatched, events } = setup();
  tokens.issue("session-a");
  await route.handleInternal({
    remoteAddress: "127.0.0.1",
    authorization: "Bearer internal-token",
    body: {
      sourceSessionId: "session-a",
      operation: "create_schedule_draft",
      arguments: { input: scheduleInput() },
    },
  });

  const listed = await route.handleAuthenticated({
    method: "GET",
    pathname: "/sessions/session-a/schedule-drafts",
    searchParams: new URLSearchParams("status=pending&limit=500"),
  });
  assert.equal(listed?.statusCode, 200);
  const pendingDrafts = (listed?.body as {
    drafts: Array<{ id: string; confirmationToken?: string }>;
  }).drafts;
  assert.equal(pendingDrafts.length, 1);
  assert.equal(pendingDrafts[0]?.id, "draft-1");
  assert.ok(pendingDrafts[0]?.confirmationToken);

  const confirmed = await route.handleAuthenticated({
    method: "POST",
    pathname: "/schedule-drafts/draft-1/confirm",
    body: {
      sourceSessionId: "session-a",
      confirmationToken: pendingDrafts[0]?.confirmationToken,
    },
  });
  assert.equal(confirmed?.statusCode, 200);
  assert.equal(store.listSchedules({ status: "active" }).total, 1);

  const target = store.getSchedule("schedule-1");
  assert.ok(target);
  const runDraft = drafts.createDraft({
    operation: "run_once",
    sourceSessionId: "session-a",
    scheduleId: target.id,
    expectedVersion: target.version,
  });
  const runEvent = events.find(
    (event) => event.type === "schedule-draft"
      && event.payload.draft.id === runDraft.id,
  );
  const runToken = runEvent?.type === "schedule-draft"
    ? runEvent.payload.draft.confirmationToken
    : undefined;
  assert.ok(runToken);
  const runConfirmed = await route.handleAuthenticated({
    method: "POST",
    pathname: `/schedule-drafts/${runDraft.id}/confirm`,
    body: {
      sourceSessionId: "session-a",
      confirmationToken: runToken,
    },
  });
  assert.equal(runConfirmed?.statusCode, 200);
  assert.equal(dispatched.length, 1);
});

test("iLink 绑定保存凭据但 API 只返回脱敏渠道状态", async () => {
  const { store, route } = setup();
  route.setIlinkClient({
    createQrCode: async () => ({
      qrCode: "qr-code",
      scanContent: "weixin://scan/qr-code",
      baseUrl: "https://ilinkai.weixin.qq.com",
    }),
    getQrStatus: async () => ({
      status: "confirmed",
      credentials: {
        accountId: "bot-1",
        token: "secret-token",
        baseUrl: "https://ilinkai.weixin.qq.com",
        userId: "wx-user-1",
      },
    }),
  });

  const qr = await route.handleAuthenticated({
    method: "POST",
    pathname: "/notification-channels/ilink/qr",
    body: {},
  });
  assert.match(
    (qr?.body as { qrSvg: string }).qrSvg,
    /^<svg[^>]*>/,
  );
  assert.equal(
    (qr?.body as { scanContent: string }).scanContent,
    "weixin://scan/qr-code",
  );
  const bindingId = (qr?.body as { bindingId: string }).bindingId;
  const polled = await route.handleAuthenticated({
    method: "GET",
    pathname: `/notification-channels/ilink/qr/${bindingId}`,
  });
  const channel = (polled?.body as { channel: Record<string, unknown> }).channel;

  assert.equal(channel.status, "connected");
  assert.equal("token" in channel, false);
  assert.equal("contextTokens" in channel, false);
  assert.equal(store.getChannel("channel-1")?.token, "secret-token");
  store.saveChannel({ ...store.getChannel("channel-1")!, name: "每日微信", enabled: false, status: "disabled" });
  const reboundQr = await route.handleAuthenticated({ method: "POST", pathname: "/notification-channels/ilink/qr", body: {} });
  const rebound = await route.handleAuthenticated({ method: "GET", pathname: `/notification-channels/ilink/qr/${(reboundQr?.body as { bindingId: string }).bindingId}` });
  assert.equal(rebound?.statusCode, 200);
  assert.equal(store.listChannels().length, 1);
  assert.equal(store.getChannel("channel-1")?.name, "每日微信");
  assert.equal(store.getChannel("channel-1")?.enabled, false);
});

test("iLink 二维码生成失败时保留链接且不阻断绑定确认", async () => {
  let renderAttempts = 0;
  const { route } = setup({
    renderIlinkQrSvg: async () => {
      renderAttempts += 1;
      throw new Error("qr_render_failed");
    },
  });
  route.setIlinkClient({
    createQrCode: async () => ({
      qrCode: "qr-code",
      scanContent: "https://liteapp.weixin.qq.com/scan/qr-code",
      baseUrl: "https://ilinkai.weixin.qq.com",
    }),
    getQrStatus: async () => ({
      status: "confirmed",
      credentials: {
        accountId: "bot-1",
        token: "secret-token",
        baseUrl: "https://ilinkai.weixin.qq.com",
        userId: "wx-user-1",
      },
    }),
  });

  const created = await route.handleAuthenticated({
    method: "POST",
    pathname: "/notification-channels/ilink/qr",
    body: {},
  });

  assert.equal(created?.statusCode, 201);
  assert.equal(renderAttempts, 1);
  assert.equal(
    (created?.body as { scanContent: string }).scanContent,
    "https://liteapp.weixin.qq.com/scan/qr-code",
  );
  assert.equal("qrSvg" in (created?.body ?? {}), false);

  const bindingId = (created?.body as { bindingId: string }).bindingId;
  const polled = await route.handleAuthenticated({
    method: "GET",
    pathname: `/notification-channels/ilink/qr/${bindingId}`,
  });
  assert.equal(polled?.statusCode, 200);
  assert.equal((polled?.body as { status: string }).status, "confirmed");
});
