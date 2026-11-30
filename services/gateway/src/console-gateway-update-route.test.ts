import assert from "node:assert/strict";
import test from "node:test";
import { handleConsoleGatewayUpdateRoute } from "./console-gateway-update-route.js";

function createCoordinator() {
  const calls: string[] = [];
  let phase = "idle";
  return {
    calls,
    coordinator: {
      getStatus: () => ({
        phase,
        currentVersion: "1.4.9",
        targetVersion: "1.4.10",
        installedVersion: phase === "ready" ? "1.4.10" : "",
        errorMessage: "",
      }),
      startDownload: () => {
        calls.push("download");
        phase = "installing";
        return {
          phase,
          currentVersion: "1.4.9",
          targetVersion: "",
          installedVersion: "",
          errorMessage: "",
        };
      },
      startRestart: async () => {
        calls.push("restart");
        if (phase !== "ready") {
          throw new Error("not ready");
        }
        phase = "restarting";
        return {
          phase,
          currentVersion: "1.4.9",
          targetVersion: "1.4.10",
          installedVersion: "1.4.10",
          errorMessage: "",
        };
      },
      setReady: () => { phase = "ready"; },
    },
  };
}

test("Console Gateway 更新路由返回状态并开始后台下载", async () => {
  const fixture = createCoordinator();
  const status = await handleConsoleGatewayUpdateRoute({
    method: "GET",
    pathname: "/console-api/gateway-update",
    coordinator: fixture.coordinator,
  });
  const download = await handleConsoleGatewayUpdateRoute({
    method: "POST",
    pathname: "/console-api/gateway-update/download",
    coordinator: fixture.coordinator,
  });

  assert.equal(status?.statusCode, 200);
  assert.equal(status?.body.status.phase, "idle");
  assert.equal(download?.statusCode, 202);
  assert.equal(download?.body.status.phase, "installing");
  assert.deepEqual(fixture.calls, ["download"]);
});

test("Console Gateway 更新路由未准备时拒绝重启", async () => {
  const fixture = createCoordinator();
  const response = await handleConsoleGatewayUpdateRoute({
    method: "POST",
    pathname: "/console-api/gateway-update/restart",
    coordinator: fixture.coordinator,
  });

  assert.equal(response?.statusCode, 409);
  assert.equal(response?.body.error, "gateway_update_not_ready");
  assert.doesNotMatch(JSON.stringify(response), /stack|command|packageRoot/);
});

test("Console Gateway 更新路由仅在 ready 后接受重启", async () => {
  const fixture = createCoordinator();
  fixture.coordinator.setReady();
  const response = await handleConsoleGatewayUpdateRoute({
    method: "POST",
    pathname: "/console-api/gateway-update/restart",
    coordinator: fixture.coordinator,
  });

  assert.equal(response?.statusCode, 202);
  assert.equal(response?.body.status.phase, "restarting");
  assert.deepEqual(fixture.calls, ["restart"]);
});

test("Console Gateway 更新路由区分交接失败与未准备", async () => {
  const status = {
    phase: "failed" as const,
    currentVersion: "1.4.9",
    targetVersion: "1.4.10",
    installedVersion: "1.4.10",
    errorMessage: "无法启动更新，请稍后重试。",
  };
  const response = await handleConsoleGatewayUpdateRoute({
    method: "POST",
    pathname: "/console-api/gateway-update/restart",
    coordinator: {
      getStatus: () => status,
      startDownload: () => status,
      startRestart: async () => { throw new Error("internal path"); },
    },
  });

  assert.equal(response?.statusCode, 500);
  assert.equal(response?.body.error, "gateway_update_restart_failed");
  assert.equal(response?.body.message, "无法启动更新，请稍后重试。");
  assert.doesNotMatch(JSON.stringify(response), /internal path|stack/);
});

test("Console Gateway 更新路由忽略其他路径和方法", async () => {
  const fixture = createCoordinator();
  assert.equal(await handleConsoleGatewayUpdateRoute({
    method: "DELETE",
    pathname: "/console-api/gateway-update",
    coordinator: fixture.coordinator,
  }), null);
  assert.equal(await handleConsoleGatewayUpdateRoute({
    method: "GET",
    pathname: "/console-api/other",
    coordinator: fixture.coordinator,
  }), null);
});

test("非 npm 部署返回可读的 409 能力提示", async () => {
  const status = { phase: "idle" as const, currentVersion: "1.5.1", targetVersion: "",
    installedVersion: "", errorMessage: "", supported: false, unsupportedReason: "请在部署设备上更新。" };
  const response = await handleConsoleGatewayUpdateRoute({
    method: "POST", pathname: "/console-api/gateway-update/download",
    coordinator: { getStatus: () => status, startDownload: () => status, startRestart: async () => status },
  });
  assert.equal(response?.statusCode, 409);
  assert.equal(response?.body.error, "gateway_update_unsupported");
});
