import assert from "node:assert/strict";
import test from "node:test";
import {
  ChannelPluginManager,
  type ChannelPluginInstallerLike,
  type ChannelPluginWorkerLike,
} from "./channel-plugin-manager.js";
import type {
  ChannelPluginRequestInput,
  PluginResponseMessage,
  PluginToGatewayEventMessage,
} from "./channel-plugin-ipc.js";
import type { InstalledChannelPlugin } from "./channel-plugin-installer.js";
import type { InstalledChannelPluginState } from "./channel-plugin-state.js";
import type { NotificationChannel } from "./notification.js";

const NOW = "2026-08-28T00:00:00.000Z";

function installed(): InstalledChannelPlugin {
  return {
    projectRoot: "/plugins/feishu",
    state: {
      id: "feishu",
      packageName: "@rcodex-lab/channel-feishu",
      version: "0.1.0",
      integrity: "sha512-test",
      enabled: true,
      installedAt: NOW,
      updatedAt: NOW,
    },
    manifest: {
      id: "feishu",
      name: "飞书",
      packageName: "@rcodex-lab/channel-feishu",
      apiVersion: 1,
      entry: "dist/worker.js",
      capabilities: [
        "notification.outbound",
        "conversation.inbound",
        "approval.action",
      ],
      installRoot: "/plugins/feishu/node_modules/@rcodex-lab/channel-feishu",
      entryPath: "/plugins/feishu/node_modules/@rcodex-lab/channel-feishu/dist/worker.js",
    },
  };
}

function channel(): NotificationChannel {
  return {
    id: "channel-1",
    type: "feishu",
    name: "飞书",
    enabled: true,
    status: "pending",
    recipientId: "chat-admin",
    feishu: {
      appId: "cli-app",
      appSecret: "secret",
      domain: "feishu",
      admins: [{ openId: "ou-admin", chatId: "chat-admin" }],
      allowedUserOpenIds: [],
      allowedChatIds: [],
    },
    createdAt: NOW,
    updatedAt: NOW,
  };
}

class FakeWorker implements ChannelPluginWorkerLike {
  started = 0;
  stopped = 0;
  readonly requests: ChannelPluginRequestInput[] = [];
  async start(): Promise<void> { this.started += 1; }
  async stop(): Promise<void> { this.stopped += 1; }
  async request(input: ChannelPluginRequestInput): Promise<PluginResponseMessage> {
    this.requests.push(input);
    return {
      type: "response",
      requestId: "response-1",
      success: true,
      botOpenId: input.type === "connect-channel" ? "ou-bot" : undefined,
      botName: input.type === "connect-channel" ? "rCoding" : undefined,
      messageId: input.type.startsWith("send-") ? "message-1" : undefined,
    };
  }
  snapshot() {
    return {
      status: this.started > this.stopped ? "ready" as const : "stopped" as const,
      restartAttempt: 0,
      pendingRequestCount: 0,
      protocolErrorCount: 0,
      diagnostics: [],
    };
  }
}

test("未安装插件时不启动 worker，安装后热启动并持久化状态", async () => {
  const states: InstalledChannelPluginState[][] = [];
  const worker = new FakeWorker();
  const installer: ChannelPluginInstallerLike = {
    install: async () => installed(),
    uninstall: async () => undefined,
  };
  const manager = new ChannelPluginManager({
    installer,
    initialStates: [],
    saveStates: (value) => states.push(value),
    inspectInstalled: () => installed(),
    createWorker: () => worker,
    listChannels: () => [],
    getChannel: () => undefined,
    saveChannel: (value) => value,
  });

  await manager.startInstalled();
  assert.equal(worker.started, 0);
  await manager.install("feishu", "0.1.0");
  assert.equal(worker.started, 1);
  assert.equal(states.at(-1)?.[0]?.version, "0.1.0");
  assert.equal(manager.status("feishu").installed, true);
});

test("连接渠道只向子进程传所需凭据并回写机器人状态", async () => {
  const worker = new FakeWorker();
  let stored = channel();
  const manager = new ChannelPluginManager({
    installer: { install: async () => installed(), uninstall: async () => undefined },
    initialStates: [installed().state],
    saveStates: () => undefined,
    inspectInstalled: () => installed(),
    createWorker: () => worker,
    listChannels: () => [stored],
    getChannel: () => stored,
    saveChannel: (value) => { stored = value; return value; },
  });
  await manager.startInstalled();
  await manager.refreshChannel("channel-1");

  const request = worker.requests.find((entry) => entry.type === "connect-channel");
  assert.deepEqual(request, {
    type: "connect-channel",
    channel: {
      channelId: "channel-1",
      appId: "cli-app",
      appSecret: "secret",
      domain: "feishu",
    },
  });
  assert.equal(stored.status, "connected");
  assert.equal(stored.feishu?.botName, "rCoding");
});

test("worker 业务事件交给上层，停用插件不删除安装文件", async () => {
  const worker = new FakeWorker();
  let emitEvent: ((event: PluginToGatewayEventMessage) => void) | undefined;
  const events: PluginToGatewayEventMessage[] = [];
  let uninstallCalls = 0;
  const manager = new ChannelPluginManager({
    installer: {
      install: async () => installed(),
      uninstall: async () => { uninstallCalls += 1; },
    },
    initialStates: [installed().state],
    saveStates: () => undefined,
    inspectInstalled: () => installed(),
    createWorker: (_entryPath, onEvent) => {
      emitEvent = onEvent;
      return worker;
    },
    listChannels: () => [],
    getChannel: () => undefined,
    saveChannel: (value) => value,
    onEvent: (event) => events.push(event),
  });
  await manager.startInstalled();
  emitEvent?.({ type: "log", level: "info", message: "connected" });
  assert.equal(events.length, 1);
  await manager.disable("feishu");
  assert.equal(worker.stopped, 1);
  assert.equal(uninstallCalls, 0);
});

