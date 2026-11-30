import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import {
  ChannelPluginWorker,
  channelPluginRestartDelayMs,
  type ChannelPluginChildProcess,
} from "./channel-plugin-worker.js";

class FakeChildProcess extends EventEmitter implements ChannelPluginChildProcess {
  connected = true;
  readonly sent: unknown[] = [];
  readonly stderr = new EventEmitter();
  killed = false;

  send(message: unknown, callback?: (error: Error | null) => void): boolean {
    this.sent.push(message);
    callback?.(null);
    return true;
  }

  kill(): boolean {
    this.killed = true;
    this.connected = false;
    this.emit("exit", 0, null);
    return true;
  }

  disconnect(): void {
    this.connected = false;
  }
}

function nextTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

test("worker 完成握手、请求响应并转发业务事件", async () => {
  const child = new FakeChildProcess();
  const events: unknown[] = [];
  const worker = new ChannelPluginWorker({
    entryPath: "/tmp/worker.js",
    forkProcess: () => child,
    onEvent: (event) => events.push(event),
  });

  const starting = worker.start();
  await nextTurn();
  const initialize = child.sent[0] as { requestId: string };
  child.emit("message", {
    type: "ready",
    requestId: initialize.requestId,
    pluginId: "feishu",
    apiVersion: 1,
  });
  await starting;
  assert.equal(worker.snapshot().status, "ready");

  const request = worker.request({ type: "ping" });
  await nextTurn();
  const ping = child.sent[1] as { requestId: string };
  child.emit("message", {
    type: "response",
    requestId: ping.requestId,
    success: true,
  });
  assert.equal((await request).success, true);

  child.emit("message", {
    type: "status",
    channelId: "channel-1",
    status: "connected",
  });
  assert.equal(events.length, 1);
  await worker.stop();
});

test("worker 拒绝未知响应 ID、限制并发请求并执行超时", async () => {
  const child = new FakeChildProcess();
  const worker = new ChannelPluginWorker({
    entryPath: "/tmp/worker.js",
    forkProcess: () => child,
    maxPendingRequests: 1,
    requestTimeoutMs: 10,
  });
  const starting = worker.start();
  await nextTurn();
  const initialize = child.sent[0] as { requestId: string };
  child.emit("message", {
    type: "ready",
    requestId: initialize.requestId,
    pluginId: "feishu",
    apiVersion: 1,
  });
  await starting;

  child.emit("message", {
    type: "response",
    requestId: "unknown",
    success: true,
  });
  assert.equal(worker.snapshot().protocolErrorCount, 1);

  const first = worker.request({ type: "ping" });
  await assert.rejects(
    worker.request({ type: "ping" }),
    /channel_plugin_pending_limit_reached/,
  );
  await assert.rejects(first, /channel_plugin_request_timeout/);
  await worker.stop();
});

test("worker 崩溃只触发有界退避并保留有界诊断", async () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6].map(channelPluginRestartDelayMs),
    [1_000, 2_000, 5_000, 10_000, 30_000, undefined],
  );

  const children: FakeChildProcess[] = [];
  const scheduled: Array<{ callback: () => void; delay: number }> = [];
  const worker = new ChannelPluginWorker({
    entryPath: "/tmp/worker.js",
    forkProcess: () => {
      const child = new FakeChildProcess();
      children.push(child);
      return child;
    },
    scheduleRestart: (callback, delay) => {
      scheduled.push({ callback, delay });
      return callback;
    },
    clearRestart: () => undefined,
  });

  const starting = worker.start();
  await nextTurn();
  for (let index = 0; index < 80; index += 1) {
    children[0]?.stderr.emit("data", `line-${index}\n`);
  }
  children[0]?.emit("exit", 1, null);
  await assert.rejects(starting, /channel_plugin_worker_exited/);

  assert.equal(scheduled[0]?.delay, 1_000);
  assert.equal(worker.snapshot().diagnostics.length, 50);
  assert.equal(worker.snapshot().status, "restarting");
  await worker.stop();
});

