import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import electronPath from "electron";

import { startMockGateway } from "../test/mock-gateway.js";

const DESKTOP_ROOT = fileURLToPath(new URL("../", import.meta.url));
const GUI_UNAVAILABLE = process.platform === "linux"
  && !process.env.DISPLAY
  && !process.env.WAYLAND_DISPLAY;

function runElectron(primaryOrigin, secondaryOrigin) {
  return new Promise((resolve, reject) => {
    const child = spawn(electronPath, [
      DESKTOP_ROOT,
      "--smoke",
      "--gateway-origin",
      primaryOrigin,
      "--secondary-gateway-origin",
      secondaryOrigin,
    ], {
      cwd: DESKTOP_ROOT,
      env: { ...process.env, ELECTRON_ENABLE_LOGGING: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error("Electron smoke 超时。"));
    }, 20000);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timeout);
      resolve({ code, stdout, stderr });
    });
  });
}

async function main() {
  if (GUI_UNAVAILABLE) {
    console.log("SKIP: Electron GUI unavailable");
    return;
  }

  const primary = await startMockGateway({ gatewayName: "Gateway A" });
  const secondary = await startMockGateway({ gatewayName: "Gateway B" });
  try {
    const result = await runElectron(primary.origin, secondary.origin);
    if (result.code !== 0) {
      if (/Missing X server|platform failed to initialize|ozone_platform/i.test(result.stderr)) {
        console.log("SKIP: Electron GUI unavailable");
        return;
      }
      throw new Error(`Electron smoke 退出码 ${result.code}：${result.stderr.trim()}`);
    }
    const reportLine = result.stdout
      .split(/\r?\n/)
      .find((line) => line.trim().startsWith("{") && line.includes('"ok"'));
    if (!reportLine) throw new Error("Electron smoke 未返回 JSON 结果。");
    const report = JSON.parse(reportLine);
    assertSmokeReport(report, primary.origin, secondary.origin);
    console.log(JSON.stringify(report));
  } finally {
    await Promise.all([primary.close(), secondary.close()]);
  }
}

function assertSmokeReport(report, primaryOrigin, secondaryOrigin) {
  const expected = {
    ok: true,
    windowCount: 1,
    url: `${primaryOrigin}/console`,
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    themeSource: "dark",
    sessionStoragePreserved: true,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (report?.[key] !== value) {
      throw new Error(`Electron smoke 字段 ${key} 不符合预期。`);
    }
  }
  if (process.platform === "darwin" && report?.macDockIconApplied !== true) {
    throw new Error("Electron smoke 未确认 macOS Dock 图标刷新。");
  }
  const expectedSequence = [primaryOrigin, secondaryOrigin, primaryOrigin]
    .map((origin) => `${origin}/console`);
  if (JSON.stringify(report?.gatewaySequence) !== JSON.stringify(expectedSequence)) {
    throw new Error("Electron smoke Gateway 切换顺序不符合预期。");
  }
  const expectedSpaceModal = {
    title: "空间管理",
    closeVisible: true,
    horizontalOverflow: false,
    windowCount: 1,
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    desktopApiAvailable: true,
    nodeExposed: false,
    closeSucceeded: true,
    returnedToConsole: true,
  };
  for (const [key, value] of Object.entries(expectedSpaceModal)) {
    if (report?.spaceModal?.[key] !== value) {
      throw new Error(`Electron smoke 空间模态字段 ${key} 不符合预期。`);
    }
  }
}

await main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
