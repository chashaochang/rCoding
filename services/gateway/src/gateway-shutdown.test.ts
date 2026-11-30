import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createGatewayShutdownTask,
  createGracefulSignalForwarder,
} from "./gateway-shutdown.js";

function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
} {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("Gateway 终止信号先等待 flush，再转发给进程默认处理", async () => {
  const releaseFlush = deferred();
  const forwarded = deferred();
  const calls: string[] = [];
  const forward = createGracefulSignalForwarder({
    detach: () => calls.push("detach"),
    beforeForward: async () => {
      calls.push("flush-start");
      await releaseFlush.promise;
      calls.push("flush-finished");
    },
    forward: (signal) => {
      calls.push(`forward-${signal}`);
      forwarded.resolve();
    },
  });

  forward("SIGTERM");
  forward("SIGINT");
  assert.deepEqual(calls, ["detach", "flush-start"]);
  releaseFlush.resolve();
  await forwarded.promise;

  assert.deepEqual(calls, ["detach", "flush-start", "flush-finished", "forward-SIGTERM"]);
});

test("Gateway flush 失败时记录错误后仍转发终止信号", async () => {
  const errors: unknown[] = [];
  const forwarded = deferred();
  const forward = createGracefulSignalForwarder({
    detach: () => undefined,
    beforeForward: async () => {
      throw new Error("flush failed");
    },
    onError: (error) => errors.push(error),
    forward: () => forwarded.resolve(),
  });

  forward("SIGINT");
  await forwarded.promise;

  assert.equal(errors.length, 1);
  assert.match(String(errors[0]), /flush failed/);
});

test("Gateway 关闭时先停 Relay，再停后台任务和插件 worker，最后刷盘会话", async () => {
  const calls: string[] = [];
  const shutdown = createGatewayShutdownTask({
    stopRelay: async () => { calls.push("relay-stopped"); },
    stopBackgroundWorkers: () => calls.push("background-stopped"),
    stopChannelPlugins: async () => { calls.push("plugins-stopped"); },
    flushSessions: async () => { calls.push("sessions-flushed"); },
  });

  await shutdown();

  assert.deepEqual(calls, [
    "relay-stopped",
    "background-stopped",
    "plugins-stopped",
    "sessions-flushed",
  ]);
});
