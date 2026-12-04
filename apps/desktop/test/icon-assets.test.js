import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const GENERATOR_URL = new URL("../scripts/generate-rounded-icon.py", import.meta.url);
const PACKAGE_URL = new URL("../package.json", import.meta.url);

test("Desktop 圆角图标生成器使用统一源图和固定输出", async () => {
  const source = await readFile(GENERATOR_URL, "utf8");

  assert.match(source, /apps"\s*\/\s*"website"\s*\/\s*"assets"\s*\/\s*"rcoding-logo\.png"/);
  assert.match(source, /ROUNDING_RATIO\s*=\s*0\.18/);
  assert.match(source, /rcoding\.png/);
  assert.match(source, /rcoding-macos\.png/);
  assert.match(source, /rcoding\.ico/);
  assert.match(source, /MACOS_ICON_SIZE\s*=\s*824/);
  assert.match(source, /--verify/);
  assert.match(source, /16,\s*24,\s*32,\s*48,\s*64,\s*128,\s*256/);
});

test("Desktop 构建按平台使用独立图标资源", async () => {
  const desktopPackage = JSON.parse(await readFile(PACKAGE_URL, "utf8"));

  assert.equal(desktopPackage.build.win.icon, "assets/rcoding.png");
  assert.equal(desktopPackage.build.mac.icon, "assets/rcoding-macos.png");
});
