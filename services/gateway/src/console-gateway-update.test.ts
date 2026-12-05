import assert from "node:assert/strict";
import test from "node:test";
import { buildUpdateSnapshot } from "./update-manifest.js";
import {
  gatewayUpdatePresentation,
  shouldPollGatewayUpdate,
} from "./console-assets/console-gateway-update.js";

const manifestUpdate = {
  hasUpdate: true,
  latestVersion: "1.4.10",
  releaseHighlights: ["增加更新摘要", "修复缓存问题"],
  upgradeDocUrl: "https://dl.rcoding.hmos.site/rcodex/deploy.html",
};

test("Console Gateway 更新状态映射两阶段动作", () => {
  assert.deepEqual(
    gatewayUpdatePresentation({ manifestUpdate, runtimeStatus: null }),
    {
      action: "download",
      actionLabel: "下载最新版",
      targetVersion: "1.4.10",
      busy: false,
      errorMessage: "",
      releaseHighlights: ["增加更新摘要", "修复缓存问题"],
      upgradeDocUrl: "https://dl.rcoding.hmos.site/rcodex/deploy.html",
    },
  );
  assert.equal(gatewayUpdatePresentation({
    manifestUpdate,
    runtimeStatus: { phase: "installing", targetVersion: "1.4.10" },
  }).actionLabel, "正在下载并安装");
  assert.equal(gatewayUpdatePresentation({
    manifestUpdate,
    runtimeStatus: { phase: "ready", targetVersion: "1.4.10", installedVersion: "1.4.10" },
  }).actionLabel, "重启并生效");
  assert.equal(gatewayUpdatePresentation({
    manifestUpdate,
    runtimeStatus: { phase: "restarting", targetVersion: "1.4.10", installedVersion: "1.4.10" },
  }).actionLabel, "正在重启");
});

test("Console Gateway 更新摘要清洗内容并拒绝非 HTTP 完整说明链接", () => {
  const presentation = gatewayUpdatePresentation({
    manifestUpdate: {
      hasUpdate: true,
      latestVersion: "1.4.10",
      releaseHighlights: [" 第一条 ", null, "第二条"],
      upgradeDocUrl: "javascript:alert(1)",
    },
    runtimeStatus: null,
  });

  assert.deepEqual(presentation.releaseHighlights, ["第一条", "第二条"]);
  assert.equal(presentation.upgradeDocUrl, "");
  assert.deepEqual(gatewayUpdatePresentation({
    manifestUpdate: { hasUpdate: true, latestVersion: "1.4.10" },
    runtimeStatus: null,
  }).releaseHighlights, []);
});

test("Console Gateway 更新失败按安装结果选择重试动作", () => {
  const downloadFailed = gatewayUpdatePresentation({
    manifestUpdate,
    runtimeStatus: {
      phase: "failed",
      targetVersion: "1.4.10",
      installedVersion: "",
      errorMessage: "下载失败",
    },
  });
  const restartFailed = gatewayUpdatePresentation({
    manifestUpdate,
    runtimeStatus: {
      phase: "failed",
      targetVersion: "1.4.10",
      installedVersion: "1.4.10",
      errorMessage: "更新失败",
    },
  });
  assert.equal(downloadFailed.action, "download");
  assert.equal(downloadFailed.actionLabel, "重试下载");
  assert.equal(restartFailed.action, "restart");
  assert.equal(restartFailed.actionLabel, "重试更新");
});

test("Console Gateway 更新只在短暂任务阶段轮询", () => {
  assert.equal(shouldPollGatewayUpdate({ phase: "installing" }), true);
  assert.equal(shouldPollGatewayUpdate({ phase: "restarting" }), true);
  assert.equal(shouldPollGatewayUpdate({ phase: "idle" }), false);
  assert.equal(shouldPollGatewayUpdate({ phase: "ready" }), false);
  assert.equal(shouldPollGatewayUpdate({ phase: "failed" }), false);
});


test("Console 更新呈现真实阶段并禁用不支持的部署", () => {
  for (const [stage, label] of [["checking", "正在检查更新"], ["verifying", "正在校验安装"]]) {
    assert.equal(gatewayUpdatePresentation({ manifestUpdate, runtimeStatus: { phase: "installing", stage } }).actionLabel, label);
  }
  assert.equal(gatewayUpdatePresentation({ manifestUpdate, runtimeStatus: { phase: "idle", supported: false } }).action, "");
});

test("源码部署版本相同或高于发布版本时不显示更新提醒", () => {
  for (const currentVersion of ["1.5.28", "1.5.29"]) {
    const snapshot = buildUpdateSnapshot({ gateway: { latestVersion: "1.5.28" } }, currentVersion, "");
    const presentation = gatewayUpdatePresentation({
      manifestUpdate: snapshot.gatewayUpdate,
      runtimeStatus: { phase: "idle", currentVersion, supported: false },
    });
    assert.equal(presentation.targetVersion, "");
    assert.equal(presentation.actionLabel, "");
    assert.equal(presentation.errorMessage, "");
    assert.equal(presentation.action, "");
  }
});

test("源码部署只有真实新版才显示手动更新说明", () => {
  const presentation = gatewayUpdatePresentation({
    manifestUpdate,
    runtimeStatus: { phase: "idle", currentVersion: "1.4.9", supported: false },
  });
  assert.equal(presentation.targetVersion, "1.4.10");
  assert.equal(presentation.actionLabel, "请在部署设备上更新");
  assert.equal(presentation.action, "");
  assert.equal(presentation.busy, false);
  assert.deepEqual(presentation.releaseHighlights, manifestUpdate.releaseHighlights);
});

test("源码部署尚未取得版本或检查失败时不提示更新", () => {
  for (const update of [null, { latestVersion: "", hasUpdate: false, errorMessage: "检查失败" }]) {
    const presentation = gatewayUpdatePresentation({
      manifestUpdate: update,
      runtimeStatus: { phase: "idle", supported: false },
    });
    assert.equal(presentation.targetVersion, "");
    assert.equal(presentation.actionLabel, "");
    assert.equal(presentation.errorMessage, "");
  }
});
