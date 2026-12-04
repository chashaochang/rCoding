import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { finished } from "node:stream/promises";
import test from "node:test";
import {
  buildVersionedWindowsLauncherName,
  buildWindowsLauncherConfig,
  buildWindowsServiceTaskXml,
  buildWindowsServicePaths,
  cleanupWindowsLauncherFiles,
  createWindowsServiceLogWriter,
  installWindowsLauncherAsset,
  encodeWindowsLauncherConfig,
  encodeWindowsServiceTaskXml,
  normalizeWindowsServiceEnvironment,
  readWindowsServiceState,
  removeWindowsLauncherArtifacts,
  resolveWindowsLauncherAssetPath,
  resolveWindowsTaskUser,
  rotateWindowsServiceLog,
  verifyWindowsLauncherPayload,
  waitForWindowsServiceReady,
  waitForWindowsServiceStopped,
  writeWindowsServiceState,
} from "./windows-service.js";

test("Windows 任务 XML 固定当前用户和工作目录", () => {
  const xml = buildWindowsServiceTaskXml({
    author: "DESKTOP\\alice",
    userId: "DESKTOP\\alice",
    launcherPath:
      "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\rcoding-windows-launcher-0123456789abcdef.exe",
    configPath:
      "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\windows-launcher.json",
    workingDirectory: "C:\\Users\\alice",
  });

  assert.match(xml, /<LogonType>InteractiveToken<\/LogonType>/);
  assert.match(xml, /<RunLevel>LeastPrivilege<\/RunLevel>/);
  assert.match(
    xml,
    /<WorkingDirectory>C:\\Users\\alice<\/WorkingDirectory>/,
  );
  assert.match(
    xml,
    /<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/,
  );
  assert.match(xml, /<RestartOnFailure>/);
  assert.match(xml, /<Interval>PT1M<\/Interval>/);
  assert.match(xml, /<Count>3<\/Count>/);
  assert.match(xml, /<ExecutionTimeLimit>PT0S<\/ExecutionTimeLimit>/);
  assert.match(xml, /<DisallowStartIfOnBatteries>false/);
  assert.match(xml, /<StopIfGoingOnBatteries>false/);
  assert.match(
    xml,
    /<Command>C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\rcoding-windows-launcher-0123456789abcdef\.exe<\/Command>/,
  );
  assert.match(
    xml,
    /<Arguments>&quot;.*windows-launcher\.json&quot;<\/Arguments>/,
  );
  assert.doesNotMatch(
    xml,
    /powershell|cmd\.exe|\.ps1|password|api.?key|auth.?token|bearer/i,
  );
});

test("Windows 任务 XML 转义用户和路径", () => {
  const xml = buildWindowsServiceTaskXml({
    author: "ACME & DEV\\alice",
    userId: "ACME & DEV\\alice",
    launcherPath:
      "C:\\Users\\alice\\A < B\\rcoding-windows-launcher.exe",
    configPath: "C:\\Users\\alice\\A < B\\launcher & config.json",
    workingDirectory: "C:\\Users\\alice\\Work & Home",
  });

  assert.match(xml, /ACME &amp; DEV\\alice/);
  assert.match(
    xml,
    /A &lt; B\\rcoding-windows-launcher\.exe/,
  );
  assert.match(xml, /A &lt; B\\launcher &amp; config\.json/);
  assert.match(xml, /Work &amp; Home/);
});

test("Windows 任务 XML 使用带 BOM 的 UTF-16LE 字节", () => {
  const xml = buildWindowsServiceTaskXml({
    author: "DESKTOP\\alice",
    userId: "DESKTOP\\alice",
    launcherPath:
      "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\rcoding-windows-launcher-0123456789abcdef.exe",
    configPath:
      "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\windows-launcher.json",
    workingDirectory: "C:\\Users\\alice",
  });
  const payload = encodeWindowsServiceTaskXml(xml);

  assert.deepEqual([...payload.subarray(0, 2)], [0xff, 0xfe]);
  assert.equal(payload.subarray(2).toString("utf16le"), xml);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-16"\?>/);
});

test("Windows 原生启动器配置只包含运行路径", () => {
  const config = buildWindowsLauncherConfig({
    nodePath: "C:\\Program Files\\nodejs\\node.exe",
    cliPath: "C:\\Users\\李明\\O'Brien & Work\\dist\\cli.js",
    workingDirectory: "C:\\Users\\李明",
    outputLogPath: "C:\\Users\\李明\\Gateway\\logs\\service.log",
    errorLogPath:
      "C:\\Users\\李明\\Gateway\\logs\\service-error.log",
  });

  assert.deepEqual(config, {
    version: 1,
    nodePath: "C:\\Program Files\\nodejs\\node.exe",
    cliPath: "C:\\Users\\李明\\O'Brien & Work\\dist\\cli.js",
    workingDirectory: "C:\\Users\\李明",
    outputLogPath: "C:\\Users\\李明\\Gateway\\logs\\service.log",
    errorLogPath:
      "C:\\Users\\李明\\Gateway\\logs\\service-error.log",
  });
  assert.doesNotMatch(
    JSON.stringify(config),
    /password|token|api.?key|environment/i,
  );
});

test("Windows 原生启动器配置使用 UTF-8 JSON", () => {
  const config = buildWindowsLauncherConfig({
    nodePath: "C:\\Program Files\\nodejs\\node.exe",
    cliPath: "C:\\Users\\李明\\rCoding\\dist\\cli.js",
    workingDirectory: "C:\\Users\\李明",
    outputLogPath: "C:\\Users\\李明\\Gateway\\logs\\service.log",
    errorLogPath:
      "C:\\Users\\李明\\Gateway\\logs\\service-error.log",
  });
  const payload = encodeWindowsLauncherConfig(config);

  assert.equal(payload.subarray(0, 2).toString("hex"), "7b0a");
  assert.deepEqual(JSON.parse(payload.toString("utf8")), config);
  assert.match(payload.toString("utf8"), /\n$/);
});

test("Windows 原生启动器根据 Node 架构选择 npm 资产", () => {
  assert.equal(
    resolveWindowsLauncherAssetPath(
      "x64",
      "C:\\Users\\alice\\AppData\\Roaming\\npm\\node_modules\\@rcoding-lab\\gateway\\dist\\cli.js",
    ),
    "C:\\Users\\alice\\AppData\\Roaming\\npm\\node_modules\\@rcoding-lab\\gateway\\dist\\windows-launcher\\windows-x64\\rcoding-windows-launcher.exe",
  );
  assert.equal(
    resolveWindowsLauncherAssetPath(
      "arm64",
      "C:\\gateway\\dist\\cli.js",
    ),
    "C:\\gateway\\dist\\windows-launcher\\windows-arm64\\rcoding-windows-launcher.exe",
  );
  assert.throws(
    () =>
      resolveWindowsLauncherAssetPath(
        "ia32",
        "C:\\gateway\\dist\\cli.js",
      ),
    /Unsupported Windows architecture: ia32/,
  );
});

test("Windows 原生启动器安装名绑定产物 SHA256", () => {
  assert.equal(
    buildVersionedWindowsLauncherName(Buffer.from("launcher")),
    "rcoding-windows-launcher-ec9a6e9fe278eb1a.exe",
  );
});

test("Windows 原生启动器校验 PE 架构和 GUI 子系统", () => {
  verifyWindowsLauncherPayload(
    buildPortableExecutable(0x8664, 2),
    "x64",
  );
  verifyWindowsLauncherPayload(
    buildPortableExecutable(0xaa64, 2),
    "arm64",
  );

  assert.throws(
    () =>
      verifyWindowsLauncherPayload(
        buildPortableExecutable(0x8664, 3),
        "x64",
      ),
    /GUI subsystem/,
  );
  assert.throws(
    () =>
      verifyWindowsLauncherPayload(
        buildPortableExecutable(0xaa64, 2),
        "x64",
      ),
    /machine/,
  );
});

test("Windows 原生启动器复制为版本化用户文件", async () => {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "rcoding-windows-launcher-"),
  );
  const assetPath = path.join(directory, "packaged-launcher.exe");
  const configDirectory = path.join(directory, "config");
  const payload = buildPortableExecutable(0x8664, 2);
  await writeFile(assetPath, payload);

  try {
    const installedPath = await installWindowsLauncherAsset({
      architecture: "x64",
      assetPath,
      configDirectory,
    });
    assert.equal(
      path.basename(installedPath),
      buildVersionedWindowsLauncherName(payload),
    );
    assert.deepEqual(await readFile(installedPath), payload);

    assert.equal(
      await installWindowsLauncherAsset({
        architecture: "x64",
        assetPath,
        configDirectory,
      }),
      installedPath,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Windows 原生启动器只保留当前和最近前一版本", async () => {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "rcoding-windows-launcher-cleanup-"),
  );
  const current = path.join(
    directory,
    "rcoding-windows-launcher-aaaaaaaaaaaaaaaa.exe",
  );
  const previous = path.join(
    directory,
    "rcoding-windows-launcher-bbbbbbbbbbbbbbbb.exe",
  );
  const stale = path.join(
    directory,
    "rcoding-windows-launcher-cccccccccccccccc.exe",
  );

  try {
    await writeFile(current, "current");
    await writeFile(previous, "previous");
    await writeFile(stale, "stale");
    await utimes(previous, new Date(2000), new Date(2000));
    await utimes(stale, new Date(1000), new Date(1000));

    await cleanupWindowsLauncherFiles(directory, current);

    const entries = (await readdir(directory)).sort();
    assert.deepEqual(entries, [
      path.basename(current),
      path.basename(previous),
    ].sort());
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("卸载只清理生成的 Windows 启动器文件", async () => {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "rcoding-windows-launcher-uninstall-"),
  );
  const generated = [
    "windows-launcher.json",
    "windows-service-launcher.ps1",
    "windows-service-task.xml",
    "rcoding-windows-launcher-aaaaaaaaaaaaaaaa.exe",
  ];
  try {
    await Promise.all(
      generated.map((name) =>
        writeFile(path.join(directory, name), name),
      ),
    );
    await writeFile(path.join(directory, "gateway.env"), "keep");

    await removeWindowsLauncherArtifacts(directory);

    assert.deepEqual(await readdir(directory), ["gateway.env"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Windows 任务用户优先使用域和用户名", () => {
  assert.equal(
    resolveWindowsTaskUser({
      USERDOMAIN: "DESKTOP",
      USERNAME: "alice",
    }),
    "DESKTOP\\alice",
  );
  assert.equal(
    resolveWindowsTaskUser({
      USERNAME: "alice",
    }),
    "alice",
  );
});

test("Windows 服务状态文件可以原子写入和读取", async () => {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "rcoding-windows-service-"),
  );
  const statePath = path.join(directory, "service-state.json");
  const state = {
    pid: 200,
    port: 8787,
    version: "1.3.29",
    startedAt: "2026-07-10T08:00:00.000Z",
    homeDirectory: "C:\\Users\\alice",
  };

  try {
    await writeWindowsServiceState(statePath, state);
    assert.deepEqual(await readWindowsServiceState(statePath), state);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Windows 服务日志超过限制时保留一个备份", async () => {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "rcoding-windows-service-"),
  );
  const logPath = path.join(directory, "service.log");

  try {
    await writeFile(logPath, "123456", "utf8");
    await rotateWindowsServiceLog(logPath, 5);

    assert.equal((await stat(`${logPath}.1`)).size, 6);
    await assert.rejects(readFile(logPath, "utf8"), /ENOENT/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Windows 服务日志逐行记录时间、启动批次和通道", async () => {
  const outputTarget = new PassThrough();
  const errorTarget = new PassThrough();
  let output = "";
  let errors = "";
  outputTarget.setEncoding("utf8");
  errorTarget.setEncoding("utf8");
  outputTarget.on("data", (chunk) => { output += chunk; });
  errorTarget.on("data", (chunk) => { errors += chunk; });
  const now = () => new Date("2026-09-28T00:00:00.000Z");
  const outputWriter = createWindowsServiceLogWriter(outputTarget, {
    startupId: "startup-test",
    channel: "stdout",
    now,
  });
  const errorWriter = createWindowsServiceLogWriter(errorTarget, {
    startupId: "startup-test",
    channel: "stderr",
    now,
  });

  outputWriter.end("Gateway ready\n");
  errorWriter.end("Relay failed\n");
  await Promise.all([finished(outputWriter), finished(errorWriter)]);

  assert.equal(
    output,
    "[2026-09-28T00:00:00.000Z][startup=startup-test][stdout] Gateway ready\n",
  );
  assert.equal(
    errors,
    "[2026-09-28T00:00:00.000Z][startup=startup-test][stderr] Relay failed\n",
  );
});

test("Windows 服务日志正确合并分块与多行文本", async () => {
  const target = new PassThrough();
  let output = "";
  target.setEncoding("utf8");
  target.on("data", (chunk) => { output += chunk; });
  const writer = createWindowsServiceLogWriter(target, {
    startupId: "startup-chunks",
    channel: "stdout",
    now: () => new Date("2026-09-28T01:02:03.000Z"),
  });

  writer.write("第一");
  writer.write("行\n第二行\n第三");
  writer.end("行");
  await finished(writer);

  assert.equal(
    output,
    [
      "[2026-09-28T01:02:03.000Z][startup=startup-chunks][stdout] 第一行",
      "[2026-09-28T01:02:03.000Z][startup=startup-chunks][stdout] 第二行",
      "[2026-09-28T01:02:03.000Z][startup=startup-chunks][stdout] 第三行",
    ].join("\n"),
  );
});

test("Windows 服务环境补齐 HOME 和 USERPROFILE", () => {
  assert.deepEqual(
    normalizeWindowsServiceEnvironment(
      {
        PATH: "C:\\Windows\\System32",
      },
      "C:\\Users\\alice",
    ),
    {
      PATH: "C:\\Windows\\System32",
      HOME: "C:\\Users\\alice",
      USERPROFILE: "C:\\Users\\alice",
    },
  );
});

test("Windows 服务环境覆盖指向系统目录的用户变量", () => {
  assert.deepEqual(
    normalizeWindowsServiceEnvironment(
      {
        HOME: "C:\\Windows\\System32",
        USERPROFILE: "C:\\Windows\\System32",
        PATH: "C:\\Windows\\System32",
      },
      "C:\\Users\\alice",
    ),
    {
      HOME: "C:\\Users\\alice",
      USERPROFILE: "C:\\Users\\alice",
      PATH: "C:\\Windows\\System32",
    },
  );
});

test("Windows 服务路径位于 Gateway 数据目录", () => {
  assert.deepEqual(
    buildWindowsServicePaths("C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\data"),
    {
      logDirectory:
        "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\data\\logs",
      outputLogPath:
        "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\data\\logs\\service.log",
      errorLogPath:
        "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\data\\logs\\service-error.log",
      statePath:
        "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\data\\service-state.json",
    },
  );
});

test("Windows 服务就绪要求新的存活 PID 和健康接口", async () => {
  let timestamp = 0;
  const state = await waitForWindowsServiceReady(
    {
      previousState: {
        pid: 100,
        port: 8787,
        version: "1.3.28",
        startedAt: "2026-07-10T07:00:00.000Z",
        homeDirectory: "C:\\Users\\alice",
      },
      timeoutMs: 100,
      pollIntervalMs: 1,
    },
    {
      readState: async () => ({
        pid: 200,
        port: 8787,
        version: "1.3.29",
        startedAt: "2026-07-10T08:00:00.000Z",
        homeDirectory: "C:\\Users\\alice",
      }),
      isProcessAlive: (pid) => pid === 200,
      isHealthy: async () => true,
      now: () => {
        timestamp += 10;
        return timestamp;
      },
      delay: async () => {},
    },
  );

  assert.equal(state.pid, 200);
});

test("已有前台健康接口不能冒充后台服务启动成功", async () => {
  let timestamp = 0;

  await assert.rejects(
    waitForWindowsServiceReady(
      {
        timeoutMs: 30,
        pollIntervalMs: 1,
      },
      {
        readState: async () => undefined,
        isProcessAlive: () => false,
        isHealthy: async () => true,
        now: () => {
          timestamp += 10;
          return timestamp;
        },
        delay: async () => {},
      },
    ),
    /did not become ready/,
  );
});

test("Windows 服务停止会等待记录的 PID 退出", async () => {
  let checks = 0;
  let timestamp = 0;

  await waitForWindowsServiceStopped(
    {
      state: {
        pid: 200,
        port: 8787,
        version: "1.3.29",
        startedAt: "2026-07-10T08:00:00.000Z",
        homeDirectory: "C:\\Users\\alice",
      },
      timeoutMs: 100,
      pollIntervalMs: 1,
    },
    {
      isProcessAlive: () => {
        checks += 1;
        return checks < 3;
      },
      now: () => {
        timestamp += 10;
        return timestamp;
      },
      delay: async () => {},
    },
  );

  assert.equal(checks, 3);
});

function buildPortableExecutable(
  machine: number,
  subsystem: number,
): Buffer {
  const payload = Buffer.alloc(512);
  payload.write("MZ", 0, "ascii");
  const peOffset = 0x80;
  payload.writeUInt32LE(peOffset, 0x3c);
  payload.write("PE\u0000\u0000", peOffset, "ascii");
  payload.writeUInt16LE(machine, peOffset + 4);
  const optionalHeaderOffset = peOffset + 24;
  payload.writeUInt16LE(0x20b, optionalHeaderOffset);
  payload.writeUInt16LE(subsystem, optionalHeaderOffset + 68);
  return payload;
}
