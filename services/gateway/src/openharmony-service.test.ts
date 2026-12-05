import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import test from "node:test";
import {
  isOpenHarmonyGatewayProcess,
  OPENHARMONY_LOG_MAX_BYTES,
  startOpenHarmonyService,
  statusOpenHarmonyService,
  stopOpenHarmonyService,
  type OpenHarmonyServiceContext,
  type OpenHarmonyServiceDependencies,
} from "./openharmony-service.js";

interface Harness {
  files: Map<string, string>;
  sizes: Map<string, number>;
  logs: string[];
  kills: Array<{ pid: number; signal: string }>;
  spawns: Array<{ command: string; args: string[]; options: Record<string, unknown> }>;
  delays: number[];
  alive: Set<number>;
  cmdlines: Map<number, string>;
  healthySequence: Array<boolean>;
  healthyCalls: number;
  unrefCount: number;
  removedPaths: string[];
  context: OpenHarmonyServiceContext;
  deps: OpenHarmonyServiceDependencies;
}

function createHarness(options: { nextPid?: number; spawnAlive?: boolean } = {}): Harness {
  const files = new Map<string, string>();
  const sizes = new Map<string, number>();
  const logs: string[] = [];
  const kills: Array<{ pid: number; signal: string }> = [];
  const spawns: Array<{ command: string; args: string[]; options: Record<string, unknown> }> = [];
  const delays: number[] = [];
  const alive = new Set<number>();
  const cmdlines = new Map<number, string>();
  const removedPaths: string[] = [];
  const healthySequence: boolean[] = [];
  let healthyCalls = 0;
  let unrefCount = 0;
  let nextPid = options.nextPid ?? 4242;
  const spawnAlive = options.spawnAlive !== false;
  // 假时钟：delay 只推进虚拟时间并让出事件循环，超时类用例瞬间完成。
  let clock = 1_000_000;

  const context: OpenHarmonyServiceContext = {
    nodePath: "/usr/bin/node",
    cliPath: "/opt/gateway/dist/cli.js",
    pidPath: "/data/service.pid",
    logPath: "/data/logs/service.log",
    port: 8787,
    homeDirectory: "/home/alice",
  };

  const deps: OpenHarmonyServiceDependencies = {
    existsSync: (candidate) => files.has(candidate),
    statFile: async (filePath) => ({ size: sizes.get(filePath) ?? Buffer.byteLength(files.get(filePath) ?? "") }),
    readFile: async (filePath) => {
      const content = files.get(filePath);
      if (content === undefined) {
        throw new Error(`ENOENT: ${filePath}`);
      }
      return content;
    },
    writeFile: async (filePath, content) => {
      files.set(filePath, content);
    },
    renameFile: async (fromPath, toPath) => {
      const content = files.get(fromPath);
      if (content === undefined) {
        throw new Error(`ENOENT: ${fromPath}`);
      }
      files.set(toPath, content);
      files.delete(fromPath);
    },
    removeFile: async (filePath) => {
      removedPaths.push(filePath);
      files.delete(filePath);
    },
    makeDirectory: async () => {},
    openLogFile: () => 99,
    closeLogFile: () => {},
    spawnDetached: (command, args, spawnOptions) => {
      spawns.push({ command, args, options: { ...spawnOptions } });
      const pid = nextPid;
      nextPid += 1;
      if (spawnAlive) {
        alive.add(pid);
        cmdlines.set(pid, `/usr/bin/node\0${context.cliPath}\0service\0run`);
      }
      return { pid, unref: () => { unrefCount += 1; } };
    },
    isProcessAlive: (pid) => alive.has(pid),
    readCmdline: (pid) => cmdlines.get(pid),
    hasProcFileSystem: () => true,
    killProcess: (pid, signal) => {
      kills.push({ pid, signal });
      // SIGKILL 恒定生效；SIGTERM 由测试通过 alive 集合自行控制是否生效。
      if (signal === "SIGKILL") {
        alive.delete(pid);
      }
    },
    isGatewayHealthy: async () => {
      const value = healthySequence[Math.min(healthyCalls, healthySequence.length - 1)] ?? false;
      healthyCalls += 1;
      return value;
    },
    delay: async (ms) => {
      delays.push(ms);
      clock += ms;
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    now: () => clock,
    log: (message) => {
      logs.push(message);
    },
  };

  return {
    files, sizes, logs, kills, spawns, delays, alive, cmdlines,
    healthySequence, get healthyCalls() { return healthyCalls; }, get unrefCount() { return unrefCount; },
    removedPaths, context, deps,
  };
}

function markRunningService(harness: Harness, pid: number): void {
  harness.files.set(harness.context.pidPath, `${pid}\n`);
  harness.alive.add(pid);
  harness.cmdlines.set(pid, `/usr/bin/node\0${harness.context.cliPath}\0service\0run`);
}

test("start 等待旧进程退出与 /healthz 就绪后才返回", async () => {
  const harness = createHarness();
  // 预置一个仍在运行的旧服务：SIGTERM 生效后需轮询确认退出，start 再轮询 /healthz 就绪。
  markRunningService(harness, 3100);
  const originalKill = harness.deps.killProcess!;
  harness.deps.killProcess = (pid, signal) => {
    if (signal === "SIGTERM") {
      harness.alive.delete(pid);
    }
    originalKill(pid, signal);
  };
  harness.healthySequence.push(false, false, true);

  await startOpenHarmonyService(harness.context, harness.deps);

  assert.deepEqual(harness.kills, [{ pid: 3100, signal: "SIGTERM" }]);
  assert.equal(harness.unrefCount, 1);
  assert.equal(harness.files.get(harness.context.pidPath), "4242\n");
  assert.deepEqual(harness.spawns, [{
    command: "/usr/bin/node",
    args: ["/opt/gateway/dist/cli.js", "service", "run"],
    options: { cwd: "/home/alice", stdio: ["ignore", 99, 99], detached: true },
  }]);
  assert.ok(harness.logs.some((line) => line.includes("已停止（PID 3100）")));
  assert.ok(harness.logs.some((line) => line.includes("已启动（PID 4242）")));
  assert.equal(harness.healthyCalls, 3);
  // SIGTERM 立即生效时 stop 无需轮询；就绪循环两次未就绪各等待 250ms。
  assert.deepEqual(harness.delays, [250, 250]);
  // 无旧服务未运行时 start 内部静默，不打印「未在运行」。
  assert.ok(!harness.logs.some((line) => line.includes("未在运行")));
});

test("start 新进程提前退出时清理无效 PID 文件并报错指向日志", async () => {
  const harness = createHarness({ nextPid: 5555, spawnAlive: false });
  harness.healthySequence.push(true);

  await assert.rejects(
    () => startOpenHarmonyService(harness.context, harness.deps),
    (error: unknown) => {
      assert.match((error as Error).message, /提前退出|超时/);
      assert.match((error as Error).message, /service\.log/);
      return true;
    },
  );
  assert.equal(harness.files.has(harness.context.pidPath), false);
  assert.ok(harness.removedPaths.includes(harness.context.pidPath));
});

test("start 就绪超时同样清理 PID 文件并报错", async () => {
  const harness = createHarness({ nextPid: 6666 });
  harness.alive.add(6666);
  harness.healthySequence.push(false);

  await assert.rejects(
    () => startOpenHarmonyService(harness.context, harness.deps),
    /启动超时/,
  );
  assert.equal(harness.files.has(harness.context.pidPath), false);
  assert.equal(harness.alive.has(6666), false);
  assert.deepEqual(harness.kills, [
    { pid: 6666, signal: "SIGTERM" },
    { pid: 6666, signal: "SIGKILL" },
  ]);
});

test("stop SIGTERM 超时后升级 SIGKILL 并确认退出", async () => {
  const harness = createHarness();
  markRunningService(harness, 3200);
  // SIGTERM 不生效：killProcess 只记录，不删除 alive（保持默认行为即可）。

  await stopOpenHarmonyService(harness.context, harness.deps);

  assert.deepEqual(harness.kills, [
    { pid: 3200, signal: "SIGTERM" },
    { pid: 3200, signal: "SIGKILL" },
  ]);
  assert.equal(harness.files.has(harness.context.pidPath), false);
  assert.ok(harness.logs.some((line) => line.includes("已强制停止（PID 3200）")));
});

test("stop 进程身份不匹配时只清理 PID 文件，绝不发送信号", async () => {
  const harness = createHarness();
  // 模拟设备重启后 PID 复用：PID 存活但命令行属于无关进程。
  harness.files.set(harness.context.pidPath, "7700\n");
  harness.alive.add(7700);
  harness.cmdlines.set(7700, "/usr/bin/someother\0--daemon");

  await stopOpenHarmonyService(harness.context, harness.deps);

  assert.deepEqual(harness.kills, []);
  assert.equal(harness.files.has(harness.context.pidPath), false);
  assert.ok(harness.logs.some((line) => line.includes("无关进程") && line.includes("未发送停止信号")));
});

test("stop PID 文件缺失与无效时静默或清理", async () => {
  const harness = createHarness();
  await stopOpenHarmonyService(harness.context, harness.deps);
  assert.deepEqual(harness.logs, ["OpenHarmony 后台服务未在运行。"]);

  const silent = createHarness();
  await stopOpenHarmonyService(silent.context, silent.deps, { silentWhenNotRunning: true });
  assert.deepEqual(silent.logs, []);

  const invalid = createHarness();
  invalid.files.set(invalid.context.pidPath, "not-a-pid\n");
  await stopOpenHarmonyService(invalid.context, invalid.deps);
  assert.equal(invalid.files.has(invalid.context.pidPath), false);
  assert.ok(invalid.logs.some((line) => line.includes("PID 文件无效")));
});

test("status 运行中返回就绪，停机或失效时抛错（非零退出码）", async () => {
  const running = createHarness();
  markRunningService(running, 3300);
  running.healthySequence.push(true);
  await statusOpenHarmonyService(running.context, running.deps);
  assert.ok(running.logs.some((line) => line.includes("运行中（PID 3300）")));

  const stopped = createHarness();
  await assert.rejects(
    () => statusOpenHarmonyService(stopped.context, stopped.deps),
    /未在运行/,
  );
  assert.ok(stopped.logs.some((line) => line.includes("PID 文件不存在")));

  const stale = createHarness();
  stale.files.set(stale.context.pidPath, "8800\n");
  stale.alive.add(8800);
  stale.cmdlines.set(8800, "/usr/bin/bash\0script.sh");
  await assert.rejects(
    () => statusOpenHarmonyService(stale.context, stale.deps),
    /未在运行/,
  );
  assert.equal(stale.files.has(stale.context.pidPath), false);

  const unhealthy = createHarness();
  markRunningService(unhealthy, 3900);
  unhealthy.healthySequence.push(false);
  await assert.rejects(
    () => statusOpenHarmonyService(unhealthy.context, unhealthy.deps),
    /健康检查失败/,
  );
});

test("start 超过 5 MiB 的日志先轮转再追加", async () => {
  const harness = createHarness();
  harness.files.set(harness.context.logPath, "old-log-content");
  harness.sizes.set(harness.context.logPath, OPENHARMONY_LOG_MAX_BYTES + 1);
  harness.healthySequence.push(true);

  await startOpenHarmonyService(harness.context, harness.deps);

  assert.equal(harness.files.get(`${harness.context.logPath}.1`), "old-log-content");
  assert.ok(harness.removedPaths.includes(`${harness.context.logPath}.1`));
});

test("isOpenHarmonyGatewayProcess 无 /proc 环境降级为存活探测", () => {
  const alivePid = 5100;
  const deadPid = 5101;
  const deps = {
    isProcessAlive: (pid: number) => pid === alivePid,
    readCmdline: () => {
      throw new Error("should not be called");
    },
    hasProcFileSystem: () => false,
  };
  assert.equal(isOpenHarmonyGatewayProcess(alivePid, deps), true);
  assert.equal(isOpenHarmonyGatewayProcess(deadPid, deps), false);
  assert.equal(isOpenHarmonyGatewayProcess(0, deps), false);
});

test("isOpenHarmonyGatewayProcess 有 /proc 时校验 Gateway 入口和运行参数", () => {
  const deps = {
    readCmdline: (pid: number) => (pid === 6100 ? "/usr/bin/node\0/opt/dist/cli.js\0service\0run" : undefined),
    hasProcFileSystem: () => true,
  };
  assert.equal(isOpenHarmonyGatewayProcess(6100, deps), true);
  assert.equal(isOpenHarmonyGatewayProcess(6101, deps), false);
  assert.equal(isOpenHarmonyGatewayProcess(6100, deps, "/unrelated/cli.js"), false);
  for (const cmdline of [
    "/usr/bin/node\0/opt/dist/cli.js\0service\0status",
    "/usr/bin/node\0/unrelated.js\0/opt/dist/cli.js\0start",
    "/usr/bin/node\0/opt/dist/cli.js.backup\0start",
  ]) {
    assert.equal(isOpenHarmonyGatewayProcess(6100, {
      ...deps,
      readCmdline: () => cmdline,
    }), false);
  }
});

test("start 将指定环境传给后台进程并采用配置的启动超时", async () => {
  const harness = createHarness();
  harness.context.env = { GATEWAY_PORT: "8787", RCODING_GATEWAY_ENV: "/config/gateway.env" };
  harness.context.startupTimeoutMs = 20_000;
  harness.healthySequence.push(...Array<boolean>(64).fill(false), true);

  await startOpenHarmonyService(harness.context, harness.deps);

  assert.deepEqual(harness.spawns[0].options.env, harness.context.env);
  assert.equal(harness.healthyCalls, 65);
});

test("start 启动进程失败时关闭日志且不写入 PID", async () => {
  const harness = createHarness();
  let closeCount = 0;
  harness.deps.closeLogFile = () => { closeCount += 1; };
  harness.deps.spawnDetached = async () => { throw new Error("spawn ENOENT"); };

  await assert.rejects(() => startOpenHarmonyService(harness.context, harness.deps), /ENOENT/);

  assert.equal(closeCount, 1);
  assert.equal(harness.files.has(harness.context.pidPath), false);
});

test("start 写入 PID 失败时停止新进程", async () => {
  const harness = createHarness();
  harness.deps.writeFile = async () => { throw new Error("EACCES"); };

  await assert.rejects(() => startOpenHarmonyService(harness.context, harness.deps), /EACCES/);

  assert.deepEqual(harness.kills, [
    { pid: 4242, signal: "SIGTERM" },
    { pid: 4242, signal: "SIGKILL" },
  ]);
  assert.equal(harness.alive.size, 0);
});

test("后台服务使用真实 Node 子进程完成启动、重启、停止及健康检查", {
  skip: process.platform === "win32",
  timeout: 20_000,
}, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-ohos-service-"));
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = (reservation.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) => reservation.close((error) => error ? reject(error) : resolve()));
  const context: OpenHarmonyServiceContext = {
    nodePath: process.execPath,
    cliPath: path.join(directory, "cli.mjs"),
    pidPath: path.join(directory, "data", "service.pid"),
    logPath: path.join(directory, "logs", "service.log"),
    port,
    homeDirectory: directory,
    env: { ...process.env, RCODING_TEST_SERVICE_PORT: String(port) },
    startupTimeoutMs: 5_000,
  };
  const logs: string[] = [];
  const dependencies = { log: (message: string) => { logs.push(message); } };
  try {
    await fs.writeFile(context.cliPath, [
      'import { createServer } from "node:http";',
      'const server = createServer((request, response) => { response.end("ready"); });',
      'server.listen(Number(process.env.RCODING_TEST_SERVICE_PORT), "127.0.0.1");',
      'process.on("SIGTERM", () => server.close(() => process.exit(0)));',
      "",
    ].join("\n"));

    await startOpenHarmonyService(context, dependencies);
    const firstPid = await fs.readFile(context.pidPath, "utf8");
    await statusOpenHarmonyService(context, dependencies);
    await startOpenHarmonyService(context, dependencies);
    const secondPid = await fs.readFile(context.pidPath, "utf8");
    assert.notEqual(secondPid, firstPid);
    await statusOpenHarmonyService(context, dependencies);
    await stopOpenHarmonyService(context, dependencies);
    await assert.rejects(() => fs.stat(context.pidPath), { code: "ENOENT" });
    await assert.rejects(() => statusOpenHarmonyService(context, dependencies), /未在运行/);
    assert.ok(logs.some((line) => line.includes("健康检查正常")));
  } finally {
    await stopOpenHarmonyService(context, dependencies);
    await fs.rm(directory, { recursive: true, force: true });
  }
});
