import assert from "node:assert/strict";
import test from "node:test";
import { GatewayUpdateCoordinator } from "./gateway-update-coordinator.js";

test("GatewayUpdateCoordinator 合并重复下载任务并在校验后进入 ready", async () => {
  let releaseInstall!: () => void;
  const installGate = new Promise<void>((resolve) => {
    releaseInstall = resolve;
  });
  let installCount = 0;
  const coordinator = new GatewayUpdateCoordinator({
    currentVersion: "1.4.9",
    getTargetVersion: async () => "1.4.10",
    installVersion: async (targetVersion) => {
      installCount += 1;
      assert.equal(targetVersion, "1.4.10");
      await installGate;
      return { currentVersion: targetVersion };
    },
    scheduleRestart: async () => {},
  });

  assert.equal(coordinator.startDownload().phase, "installing");
  assert.equal(coordinator.startDownload().phase, "installing");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(installCount, 1);
  releaseInstall();
  await coordinator.waitForCurrentTask();

  const status = coordinator.getStatus();
  assert.equal(status.stage, "ready");
  assert.ok(status.startedAt);
  assert.deepEqual({ phase: status.phase, currentVersion: status.currentVersion, targetVersion: status.targetVersion, installedVersion: status.installedVersion, errorMessage: status.errorMessage }, {
    phase: "ready",
    currentVersion: "1.4.9",
    targetVersion: "1.4.10",
    installedVersion: "1.4.10",
    errorMessage: "",
  });
});

test("GatewayUpdateCoordinator 未安装完成时拒绝重启", async () => {
  const coordinator = new GatewayUpdateCoordinator({
    currentVersion: "1.4.9",
    getTargetVersion: async () => "1.4.10",
    installVersion: async () => ({ currentVersion: "1.4.10" }),
    scheduleRestart: async () => {},
  });

  await assert.rejects(() => coordinator.startRestart(), /not ready/);
});

test("GatewayUpdateCoordinator 安装失败时只返回脱敏错误并允许重试", async () => {
  let attempt = 0;
  const coordinator = new GatewayUpdateCoordinator({
    currentVersion: "1.4.9",
    getTargetVersion: async () => "1.4.10",
    installVersion: async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error("npm EACCES /home/alice/private/token-value");
      }
      return { currentVersion: "1.4.10" };
    },
    scheduleRestart: async () => {},
  });

  coordinator.startDownload();
  await coordinator.waitForCurrentTask();
  const failed = coordinator.getStatus();
  assert.equal(failed.phase, "failed");
  assert.equal(failed.errorMessage, "没有 npm 安装权限，请在部署设备上检查安装目录权限。");
  assert.doesNotMatch(JSON.stringify(failed), /alice|token-value|EACCES/);

  coordinator.startDownload();
  await coordinator.waitForCurrentTask();
  assert.equal(coordinator.getStatus().phase, "ready");
  assert.equal(attempt, 2);
});

test("GatewayUpdateCoordinator 只在 ready 状态调度一次重启", async () => {
  let restartCount = 0;
  const coordinator = new GatewayUpdateCoordinator({
    currentVersion: "1.4.9",
    getTargetVersion: async () => "1.4.10",
    installVersion: async () => ({ currentVersion: "1.4.10" }),
    scheduleRestart: async (targetVersion) => {
      restartCount += 1;
      assert.equal(targetVersion, "1.4.10");
    },
  });

  coordinator.startDownload();
  await coordinator.waitForCurrentTask();
  assert.equal((await coordinator.startRestart()).phase, "restarting");
  assert.equal(restartCount, 1);
  assert.equal((await coordinator.startRestart()).phase, "restarting");
  assert.equal(restartCount, 1);
});


test("安装阶段来自真实回调，完成后等待手动重启", async () => {
  let complete!: () => void;
  let report!: (stage: "installing" | "verifying") => void;
  let restarts = 0;
  const coordinator = new GatewayUpdateCoordinator({
    currentVersion: "1.5.1", getTargetVersion: async () => "1.5.2",
    installVersion: async (_, onStage) => {
      report = onStage;
      await new Promise<void>((resolve) => { complete = resolve; });
      return { currentVersion: "1.5.2" };
    },
    scheduleRestart: async () => { restarts++; },
  });
  assert.equal(coordinator.startDownload().stage, "checking");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(coordinator.getStatus().stage, "installing");
  report("verifying");
  assert.equal(coordinator.getStatus().stage, "verifying");
  complete(); await coordinator.waitForCurrentTask();
  assert.equal(coordinator.getStatus().stage, "ready");
  assert.equal(coordinator.getStatus().currentVersion, "1.5.1");
  assert.equal(restarts, 0);
});

test("并发重启合并，交接失败后保留已安装版本供重试", async () => {
  let reject!: (error: Error) => void;
  let restarts = 0;
  const coordinator = new GatewayUpdateCoordinator({
    currentVersion: "1.5.1", getTargetVersion: async () => "1.5.2",
    installVersion: async () => ({ currentVersion: "1.5.2" }),
    scheduleRestart: async () => {
      restarts++;
      if (restarts === 1) await new Promise<void>((_, fail) => { reject = fail; });
    },
  });
  coordinator.startDownload(); await coordinator.waitForCurrentTask();
  const first = coordinator.startRestart(); const second = coordinator.startRestart();
  assert.equal(coordinator.getStatus().phase, "restarting");
  assert.equal(restarts, 1);
  const failures = [assert.rejects(first), assert.rejects(second)];
  reject(new Error("private/path token-secret")); await Promise.all(failures);
  assert.equal(coordinator.getStatus().installedVersion, "1.5.2");
  assert.doesNotMatch(JSON.stringify(coordinator.getStatus()), /private|secret/);
  assert.equal(coordinator.startDownload().phase, "failed");
  await coordinator.startRestart(); assert.equal(restarts, 2);
});

test("不支持 npm 的部署只返回能力信息且不启动安装", async () => {
  const coordinator = new GatewayUpdateCoordinator({
    currentVersion: "1.5.1", supported: false,
    getTargetVersion: async () => { throw new Error("must not run"); },
    installVersion: async () => { throw new Error("must not run"); },
    scheduleRestart: async () => { throw new Error("must not run"); },
  });
  assert.equal(coordinator.startDownload().phase, "idle");
  assert.equal(coordinator.getStatus().supported, false);
  await assert.rejects(coordinator.startRestart(), /not ready/);
});

test("版本校验失败不会开放重启", async () => {
  const coordinator = new GatewayUpdateCoordinator({
    currentVersion: "1.5.1", getTargetVersion: async () => "1.5.2",
    installVersion: async () => ({ currentVersion: "1.5.3" }),
    scheduleRestart: async () => { throw new Error("must not run"); },
  });
  coordinator.startDownload(); await coordinator.waitForCurrentTask();
  assert.equal(coordinator.getStatus().errorCode, "verification_failed");
  await assert.rejects(coordinator.startRestart(), /not ready/);
});
