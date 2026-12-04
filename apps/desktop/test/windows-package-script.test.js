import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("Windows 包验证脚本覆盖文件、哈希、smoke 和残留进程", async () => {
  const script = await readFile(
    new URL("../scripts/verify-windows-package.ps1", import.meta.url),
    "utf8",
  );
  assert.match(script, /rCoding-\$version-windows-x64-setup\.exe/i);
  assert.match(script, /win-unpacked[\\/]rCoding\.exe/i);
  assert.match(script, /Get-FileHash[\s\S]*SHA256/i);
  assert.match(script, /--smoke/);
  assert.match(script, /nodeIntegration/);
  assert.match(script, /contextIsolation/);
  assert.doesNotMatch(script, /hasPreload/);
  assert.match(script, /themeSource/);
  assert.match(script, /secondary-gateway-origin/);
  assert.match(script, /sessionStoragePreserved/);
  assert.match(script, /gatewaySequence/);
  assert.match(script, /spaceModal/);
  assert.match(script, /desktopApiAvailable/);
  assert.match(script, /horizontalOverflow/);
  assert.match(script, /Get-Process -Name "rCoding"/i);
});

test("package.json 暴露 Windows 验证命令", async () => {
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(
    pkg.scripts["verify:windows"],
    "pwsh -ExecutionPolicy Bypass -File ./scripts/verify-windows-package.ps1",
  );
  assert.equal(pkg.build.win.icon, "assets/rcoding.png");
});
