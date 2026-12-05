import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveGatewayStartupEnvPath,
  resolveWindowsServiceStartupTimeoutMs,
} from "./gateway-startup-context.js";

test("Windows 服务启动等待覆盖 App Server 启动和会话恢复缓冲", () => {
  assert.equal(resolveWindowsServiceStartupTimeoutMs(60_000), 90_000);
  assert.equal(resolveWindowsServiceStartupTimeoutMs(1), 30_001);
  assert.equal(resolveWindowsServiceStartupTimeoutMs(600_000), 300_000);
});

test("Gateway 启动上下文使用显式加载的真实配置路径", () => {
  assert.equal(
    resolveGatewayStartupEnvPath({
      USERPROFILE: "C:\\Users\\alice",
      LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local",
      RCODING_GATEWAY_ENV: "C:\\Users\\alice\\custom\\gateway.env",
    }, {
      platform: "win32",
      homedir: () => "C:\\Users\\alice",
      existsSync: () => false,
    }),
    "C:\\Users\\alice\\custom\\gateway.env",
  );
});

test("Gateway 启动上下文在 Windows 新安装时使用 LocalAppData", () => {
  assert.equal(
    resolveGatewayStartupEnvPath({
      USERPROFILE: "C:\\Users\\alice",
      LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local",
      ProgramData: "C:\\ProgramData",
    }, {
      platform: "win32",
      homedir: () => "C:\\Users\\alice",
      existsSync: () => false,
    }),
    "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\gateway.env",
  );
});
