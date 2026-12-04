import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function source(relativePath) {
  return readFile(new URL(relativePath, import.meta.url), "utf8");
}

test("空间管理模态层使用严格 CSP 且不收集 Gateway 凭据", async () => {
  const html = await source("../src/space-modal/index.html");
  const styles = await source("../src/space-modal/space-modal.css");

  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /connect-src 'none'/);
  for (const id of [
    "gatewayList",
    "gatewayName",
    "gatewayOrigin",
    "spaceModalCloseButton",
    "newGatewayButton",
    "saveGatewayButton",
    "switchGatewayButton",
    "removeGatewayButton",
    "managerError",
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.doesNotMatch(html, /type="password"/);
  assert.doesNotMatch(html, /token|用户名|密码/i);
  assert.match(html, />空间管理</);
  assert.match(html, />新增空间</);
  assert.match(html, />Gateway 地址</);
  assert.match(html, /role="dialog"/);
  assert.match(html, /aria-modal="true"/);
  assert.match(styles, /width:\s*min\(980px, 100%\)/);
  assert.match(styles, /max-height:\s*calc\(100vh - 36px\)/);
  assert.match(styles, /\.gateway-sidebar\s*\{[\s\S]*overflow:\s*auto/);
  for (const token of ["--surface-section", "--surface-subtle", "--surface-active", "--text", "--border", "--primary"]) {
    assert.match(styles, new RegExp(token));
  }
  assert.match(styles, /grid-template-columns:\s*minmax\(190px,\s*0\.34fr\)\s+minmax\(0,\s*1fr\)/);
  assert.match(styles, /\.editor-actions\s*\{[\s\S]*flex-wrap:\s*wrap/);
  assert.match(styles, /@media\s*\(max-width:\s*760px\)[\s\S]*\.manager-content\s*\{[\s\S]*grid-template-columns:\s*1fr/);
  assert.match(styles, /prefers-color-scheme:\s*dark/);
  assert.doesNotMatch(styles, /gradient\(/);
});

test("空间管理模态层 renderer 只使用受限 Desktop API", async () => {
  const renderer = await source("../src/space-modal/space-modal.js");
  const preload = await source("../src/space-modal-preload.cjs");

  assert.match(renderer, /window\.rcodingDesktop\.getGatewayState\(\)/);
  assert.match(renderer, /window\.rcodingDesktop\.saveGateway\(/);
  assert.match(renderer, /window\.rcodingDesktop\.activateGateway\(/);
  assert.match(renderer, /window\.rcodingDesktop\.removeGateway\(/);
  assert.match(renderer, /window\.rcodingDesktop\.closeSpaceModal\(\)/);
  assert.match(renderer, /!state\.dismissible/);
  assert.match(renderer, /"重新连接"/);
  assert.match(renderer, /event\.key === "Escape"/);
  assert.doesNotMatch(renderer, /fetch\(|WebSocket|require\(|process\./);
  assert.match(preload, /contextBridge\.exposeInMainWorld/);
  assert.match(preload, /require\("electron"\)/);
  assert.match(preload, /getGatewayState/);
  assert.match(preload, /saveGateway/);
  assert.match(preload, /activateGateway/);
  assert.match(preload, /removeGateway/);
  assert.match(preload, /closeSpaceModal/);
  assert.match(preload, /desktop:close-space-modal/);
  assert.match(preload, /onBeginNewGateway/);
  assert.doesNotMatch(preload, /getInitialState|connectGateway/);
  assert.doesNotMatch(preload, /^import\s/m);
  assert.doesNotMatch(preload, /sendSync|sendTo|postMessage/);
  assert.doesNotMatch(preload, /ipcRenderer\s*[,}]/);
});

test("本地标题栏使用严格 CSP 和稳定的窗口控件布局", async () => {
  const html = await source("../src/titlebar/index.html");
  const styles = await source("../src/titlebar/titlebar.css");

  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /id="titlebarMenuButton"/);
  assert.match(html, /aria-label="打开菜单"/);
  assert.match(html, /title="打开菜单"/);
  assert.match(html, />⋮<\/span>/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.match(styles, /height:\s*40px/);
  assert.match(styles, /width:\s*32px/);
  assert.match(styles, /height:\s*32px/);
  assert.match(styles, /env\(titlebar-area-x/);
  assert.match(styles, /env\(titlebar-area-width/);
  assert.match(styles, /\[data-platform="darwin"\][\s\S]*padding-left:\s*84px/);
  assert.match(styles, /-webkit-app-region:\s*drag/);
  assert.match(styles, /-webkit-app-region:\s*no-drag/);
  assert.doesNotMatch(styles, /gradient\(/);
});

test("标题栏 renderer 只能通过固定 IPC 切换菜单", async () => {
  const renderer = await source("../src/titlebar/titlebar.js");
  const preload = await source("../src/titlebar-preload.cjs");

  assert.match(renderer, /window\.rcodingTitlebar\.toggleMenu\(\)/);
  assert.match(renderer, /document\.documentElement\.dataset\.platform/);
  assert.doesNotMatch(renderer, /fetch\(|WebSocket|require\(|process\./);
  assert.match(preload, /contextBridge\.exposeInMainWorld\("rcodingTitlebar"/);
  assert.match(preload, /toggleMenu:\s*\(\)\s*=>\s*ipc\.send\(/);
  assert.match(preload, /desktop:toggle-titlebar-menu/);
  assert.match(preload, /platform:\s*process\.platform/);
  assert.doesNotMatch(preload, /invoke\(|sendSync|sendTo|postMessage/);
  assert.doesNotMatch(preload, /^import\s/m);
  assert.doesNotMatch(preload, /ipcRenderer\s*[,}]/);
});

test("远程 Console 主题 preload 只上报固定主题且不暴露 API", async () => {
  const preload = await source("../src/console-theme-preload.cjs");

  assert.match(preload, /desktop:console-theme-changed/);
  assert.match(preload, /data-theme-mode/);
  assert.match(preload, /data-resolved-theme/);
  assert.match(preload, /process\.isMainFrame/);
  assert.doesNotMatch(preload, /contextBridge|exposeInMainWorld/);
  assert.doesNotMatch(preload, /sendSync|sendTo|postMessage/);
  assert.doesNotMatch(preload, /^import\s/m);
});

test("标题栏菜单复用 Console token 且只在空间列表内部滚动", async () => {
  const html = await source("../src/menu/index.html");
  const styles = await source("../src/menu/menu.css");

  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /id="gatewayList"/);
  assert.match(html, /id="zoomValue"/);
  assert.match(html, /data-action="new"/);
  assert.match(html, /data-action="manage"/);
  assert.match(html, /data-action="checkUpdate"/);
  assert.match(html, />检查更新</);
  assert.match(html, /data-action="quit"/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
  for (const token of ["--surface-section", "--surface-active", "--text", "--border"]) {
    assert.match(styles, new RegExp(token));
  }
  assert.match(styles, /\.gateway-list\s*\{[\s\S]*max-height:\s*224px[\s\S]*overflow:\s*auto/);
  assert.match(styles, /border-radius:\s*(?:6|8)px/);
  assert.match(styles, /prefers-color-scheme:\s*dark/);
  assert.doesNotMatch(styles, /gradient\(/);
});

test("菜单 renderer 只使用清洗状态和固定动作 API", async () => {
  const renderer = await source("../src/menu/menu.js");
  const preload = await source("../src/menu-preload.cjs");

  assert.match(renderer, /window\.rcodingMenu\.getState\(\)/);
  assert.match(renderer, /window\.rcodingMenu\.runAction\(/);
  assert.match(renderer, /window\.rcodingMenu\.dismiss\(\)/);
  assert.match(renderer, /textContent/);
  assert.doesNotMatch(renderer, /innerHTML|fetch\(|WebSocket|require\(|process\./);
  assert.match(preload, /contextBridge\.exposeInMainWorld\("rcodingMenu"/);
  assert.match(preload, /getState/);
  assert.match(preload, /runAction/);
  assert.match(preload, /dismiss/);
  assert.doesNotMatch(preload, /sendSync|sendTo|postMessage/);
  assert.doesNotMatch(preload, /^import\s/m);
  assert.doesNotMatch(preload, /ipcRenderer\s*[,}]/);
});
