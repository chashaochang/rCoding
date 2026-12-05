import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const watchdogScript = path.join(scriptDirectory, "gateway_watchdog.sh");

function shellQuote(value) {
  return `'${String(value).replaceAll("'", `'"'"'`)}'`;
}

async function writeExecutable(filePath, source) {
  await writeFile(filePath, source, "utf8");
  await chmod(filePath, 0o755);
}

async function createFixture(options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcoding-gateway-watchdog-"));
  const fakeBin = path.join(root, "bin");
  const fakeHome = path.join(root, "home");
  const systemdDirectory = path.join(root, "systemd-user");
  const actionsFile = path.join(root, "actions.log");
  const serviceScript = path.join(root, "gateway_service.sh");
  const lockFile = path.join(root, "watchdog.lock");
  const gatewayPidFile = path.join(root, "gateway.pid");
  const restartLockDirectory = path.join(root, "restart.lock");
  const procRoot = path.join(root, "proc");
  const signalLogFile = path.join(root, "signals.log");
  await mkdir(fakeBin, { recursive: true });
  await mkdir(fakeHome, { recursive: true });
  await mkdir(procRoot, { recursive: true });

  await writeExecutable(
    path.join(fakeBin, "curl"),
    `#!/usr/bin/env bash\nexit ${options.healthExitCode ?? 0}\n`,
  );
  await writeExecutable(path.join(fakeBin, "ss"), "#!/usr/bin/env bash\nexit 0\n");
  await writeExecutable(path.join(fakeBin, "sleep"), "#!/usr/bin/env bash\nexit 0\n");
  await writeExecutable(
    path.join(fakeBin, "systemctl"),
    `#!/usr/bin/env bash\nprintf 'systemctl %s\\n' "$*" >> ${shellQuote(actionsFile)}\nexit 0\n`,
  );
  await writeExecutable(
    path.join(fakeBin, "journalctl"),
    `#!/usr/bin/env bash\nprintf 'journalctl %s\\n' "$*" >> ${shellQuote(actionsFile)}\nexit 0\n`,
  );
  await writeExecutable(
    path.join(fakeBin, "loginctl"),
    "#!/usr/bin/env bash\nif [[ \"$*\" == *\"show-user\"* ]]; then printf 'yes\\n'; fi\nexit 0\n",
  );
  await writeExecutable(
    serviceScript,
    `#!/usr/bin/env bash\nprintf 'gateway-service %s\\n' "$*" >> ${shellQuote(actionsFile)}\nexit 0\n`,
  );

  const env = {
    ...process.env,
    PATH: `${fakeBin}:${process.env.PATH}`,
    HOME: fakeHome,
    XDG_CONFIG_HOME: path.join(root, "xdg-config"),
    GATEWAY_WATCHDOG_GATEWAY_SERVICE_SCRIPT: serviceScript,
    GATEWAY_WATCHDOG_GATEWAY_PID_FILE: gatewayPidFile,
    GATEWAY_WATCHDOG_RESTART_LOCK_DIR: restartLockDirectory,
    GATEWAY_WATCHDOG_LOCK_FILE: lockFile,
    GATEWAY_WATCHDOG_PROC_ROOT: procRoot,
    GATEWAY_WATCHDOG_SIGNAL_LOG_FILE: signalLogFile,
    GATEWAY_WATCHDOG_SYSTEMD_USER_DIR: systemdDirectory,
    GATEWAY_WATCHDOG_CHECK_INTERVAL_SECONDS: "1",
    GATEWAY_WATCHDOG_HEALTH_TIMEOUT_SECONDS: "1",
    GATEWAY_WATCHDOG_FAILURE_THRESHOLD: String(options.failureThreshold ?? 3),
    GATEWAY_WATCHDOG_RECOVERY_COOLDOWN_SECONDS: "1",
    GATEWAY_WATCHDOG_STOP_TIMEOUT_SECONDS: "1",
    GATEWAY_WATCHDOG_MAX_CHECKS: String(options.maxChecks ?? 1),
    GATEWAY_WATCHDOG_TEST_MODE: "true",
  };

  return {
    root,
    actionsFile,
    env,
    gatewayPidFile,
    procRoot,
    restartLockDirectory,
    signalLogFile,
    systemdDirectory,
  };
}

function runWatchdog(command, fixture) {
  return spawnSync("bash", [watchdogScript, command], {
    cwd: path.dirname(scriptDirectory),
    env: fixture.env,
    encoding: "utf8",
  });
}

async function readActions(fixture) {
  try {
    return await readFile(fixture.actionsFile, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") {
      return "";
    }
    throw error;
  }
}

async function createFakeGatewayIdentity(fixture, pid, options = {}) {
  const processDirectory = path.join(fixture.procRoot, String(pid));
  await mkdir(processDirectory, { recursive: true });
  const expectedGatewayDirectory = path.join(
    path.dirname(scriptDirectory),
    "services",
    "gateway",
  );
  await writeFile(
    path.join(processDirectory, "cmdline"),
    options.commandLine ?? "/usr/bin/node\0dist/index.js\0",
  );
  await writeFile(fixture.gatewayPidFile, `${pid}\n`, "utf8");
  await symlink(
    options.workingDirectory ?? expectedGatewayDirectory,
    path.join(processDirectory, "cwd"),
  );
}

test("健康检查成功时不触发 Gateway 恢复", async () => {
  const fixture = await createFixture({ healthExitCode: 0, maxChecks: 2 });
  const result = runWatchdog("run", fixture);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(await readActions(fixture), "");
});

test("单次健康失败不会触发 Gateway 恢复", async () => {
  const fixture = await createFixture({
    healthExitCode: 7,
    failureThreshold: 3,
    maxChecks: 1,
  });
  const result = runWatchdog("run", fixture);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(await readActions(fixture), "");
  assert.match(result.stdout, /健康检查失败.*1\/3/);
});

test("非法数值配置回退默认值且不污染内部变量", async () => {
  const fixture = await createFixture({
    healthExitCode: 7,
    failureThreshold: 3,
    maxChecks: 1,
  });
  fixture.env.GATEWAY_WATCHDOG_FAILURE_THRESHOLD = "invalid";

  const result = runWatchdog("run", fixture);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(
    result.stderr,
    /GATEWAY_WATCHDOG_FAILURE_THRESHOLD=invalid 无效，使用默认值 3/,
  );
  assert.doesNotMatch(result.stderr, /integer expression expected/);
  assert.doesNotMatch(result.stdout, /GATEWAY_WATCHDOG_FAILURE_THRESHOLD=invalid/);
  assert.match(result.stdout, /健康检查失败.*1\/3/);
});

test("连续失败达到阈值后调用现有 Gateway start", async () => {
  const fixture = await createFixture({
    healthExitCode: 7,
    failureThreshold: 3,
    maxChecks: 3,
  });
  const result = runWatchdog("run", fixture);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(await readActions(fixture), "gateway-service start\n");
  assert.match(result.stdout, /开始恢复 Gateway/);
});

test("计划内重启锁存在时不抢占恢复", async () => {
  const fixture = await createFixture({
    healthExitCode: 7,
    failureThreshold: 1,
    maxChecks: 1,
  });
  await mkdir(fixture.restartLockDirectory, { recursive: true });

  const result = runWatchdog("run", fixture);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(await readActions(fixture), "");
  assert.match(result.stdout, /计划内 Gateway 重启正在执行/);
});

test("健康假死时只终止通过身份校验的 Gateway 进程", async () => {
  const fixture = await createFixture({
    healthExitCode: 7,
    failureThreshold: 1,
    maxChecks: 1,
  });
  const process = spawn("/bin/sleep", ["30"]);
  try {
    assert.ok(process.pid);
    await createFakeGatewayIdentity(fixture, process.pid);

    const result = runWatchdog("run", fixture);

    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(await readActions(fixture), "gateway-service start\n");
    assert.equal(
      await readFile(fixture.signalLogFile, "utf8"),
      `TERM ${process.pid}\nKILL ${process.pid}\n`,
    );
  } finally {
    process.kill("SIGKILL");
  }
});

test("进程身份不匹配时拒绝误杀", async () => {
  const fixture = await createFixture({
    healthExitCode: 7,
    failureThreshold: 1,
    maxChecks: 1,
  });
  const process = spawn("/bin/sleep", ["30"]);
  try {
    assert.ok(process.pid);
    await createFakeGatewayIdentity(fixture, process.pid, {
      workingDirectory: fixture.root,
      commandLine: "/usr/bin/node\0other-service.js\0",
    });

    const result = runWatchdog("run", fixture);

    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(await readActions(fixture), "");
    await assert.rejects(readFile(fixture.signalLogFile, "utf8"), {
      code: "ENOENT",
    });
    assert.match(result.stdout, /拒绝终止未通过身份校验的进程/);
  } finally {
    process.kill("SIGKILL");
  }
});

test("install 生成并启用可自动重启的 systemd user unit", async () => {
  const fixture = await createFixture();
  const result = runWatchdog("install", fixture);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  const unitPath = path.join(
    fixture.systemdDirectory,
    "rcoding-gateway-watchdog.service",
  );
  const unit = await readFile(unitPath, "utf8");
  assert.match(unit, /^Restart=always$/m);
  assert.match(unit, /^RestartSec=5$/m);
  assert.match(unit, /^WantedBy=default\.target$/m);
  assert.match(unit, new RegExp(`^ExecStart=.*${watchdogScript.replaceAll("/", "\\/")} run$`, "m"));

  const actions = await readActions(fixture);
  assert.match(actions, /systemctl --user daemon-reload/);
  assert.match(
    actions,
    /systemctl --user enable --now rcoding-gateway-watchdog\.service/,
  );
});

test("旧 watchdog 可以管理且重新安装会切换到新服务名", async () => {
  const fixture = await createFixture();
  await mkdir(fixture.systemdDirectory, { recursive: true });
  const legacyPath = path.join(fixture.systemdDirectory, "rcodex-gateway-watchdog.service");
  await writeFile(legacyPath, "[Unit]\nDescription=legacy watchdog\n");

  const status = runWatchdog("status", fixture);
  assert.equal(status.status, 0, status.stderr || status.stdout);
  assert.match(await readActions(fixture), /systemctl --user status rcodex-gateway-watchdog\.service/);

  const install = runWatchdog("install", fixture);
  assert.equal(install.status, 0, install.stderr || install.stdout);
  const actions = await readActions(fixture);
  assert.match(actions, /systemctl --user disable --now rcodex-gateway-watchdog\.service/);
  assert.match(actions, /systemctl --user enable --now rcoding-gateway-watchdog\.service/);
  await assert.rejects(readFile(legacyPath), { code: "ENOENT" });
});
