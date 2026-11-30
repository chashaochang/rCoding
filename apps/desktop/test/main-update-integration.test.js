import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const mainSource = await readFile(
  new URL("../src/main.js", import.meta.url),
  "utf8",
);

test("主进程只在正式打包且非 smoke 环境启用更新", () => {
  assert.match(mainSource, /import updaterPackage from "electron-updater"/);
  assert.match(mainSource, /DesktopUpdateController/);
  assert.match(mainSource, /enabled:\s*app\.isPackaged\s*&&\s*!smokeMode/);
  assert.match(mainSource, /updateController\.start\(\)/);
  assert.match(mainSource, /await controller\.start\(\)[\s\S]*updateController\.startAutomaticCheck\(\)/);
});

test("更新安装和正常退出复用受控清理流程", () => {
  assert.match(mainSource, /async function prepareForQuit\(\)/);
  assert.match(mainSource, /prepareForInstall:\s*prepareForQuit/);
  assert.match(mainSource, /updateController\?\.shutdown\(\)/);
  assert.match(mainSource, /titlebarMenuController\?\.shutdown\(\)/);
  assert.match(mainSource, /consoleThemeController\?\.shutdown\(\)/);
  assert.match(mainSource, /await controller\?\.shutdown\(\)/);
  assert.match(mainSource, /before-quit[\s\S]*prepareForQuit\(\)\.finally\(\(\) => app\.quit\(\)\)/);
});

test("主进程使用当前 Console 建立主题控制器", () => {
  assert.match(mainSource, /import \{ ConsoleThemeController \} from "\.\/console-theme-controller\.js"/);
  assert.match(mainSource, /consoleThemeController = new ConsoleThemeController\(\{/);
  assert.match(mainSource, /ipcMain,[\s\S]*nativeTheme,[\s\S]*getConsoleContents:\s*\(\) => controller\?\.consoleContents\(\)/);
  assert.match(mainSource, /consoleThemeController\.start\(\)/);
  assert.match(mainSource, /nativeTheme\.on\("updated", applyDesktopTheme\)/);
});
