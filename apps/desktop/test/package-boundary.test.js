import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const packageUrl = new URL("../package.json", import.meta.url);

test("Desktop 使用受控 Electron 自动更新依赖", async () => {
  const pkg = JSON.parse(await readFile(packageUrl, "utf8"));

  assert.equal(pkg.version, "0.3.7");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.main, "src/main.js");
  assert.deepEqual(pkg.dependencies, {
    "electron-updater": "6.8.9",
  });
  assert.deepEqual(pkg.devDependencies, {
    electron: "44.0.0",
    "electron-builder": "26.15.3",
    "js-yaml": "4.3.2",
  });

  for (const forbidden of [
    "react",
    "vue",
    "vite",
    "@tauri-apps/api",
    "electron-store",
  ]) {
    assert.equal(pkg.dependencies?.[forbidden], undefined);
    assert.equal(pkg.devDependencies?.[forbidden], undefined);
  }
});

test("Windows 包只包含运行必需文件", async () => {
  const pkg = JSON.parse(await readFile(packageUrl, "utf8"));

  assert.deepEqual(pkg.build.files, [
    "src/**/*",
    "assets/**/*",
    "package.json",
  ]);
});

test("打包资源使用空间模态 preload 且不保留旧管理页", async () => {
  await access(new URL("../src/space-modal-preload.cjs", import.meta.url));
  await access(new URL("../src/space-modal/index.html", import.meta.url));
  await assert.rejects(() => access(new URL("../src/setup-preload.cjs", import.meta.url)));
  await assert.rejects(() => access(new URL("../src/setup/index.html", import.meta.url)));
});

test("Windows 安装后统一使用 rCoding 且允许自定义安装目录", async () => {
  const pkg = JSON.parse(await readFile(packageUrl, "utf8"));

  assert.equal(pkg.build.appId, "org.rcoding.desktop");
  assert.equal(pkg.build.productName, "rCoding");
  assert.equal(pkg.build.win.artifactName, "rCoding-${version}-windows-${arch}-setup.${ext}");
  assert.equal(pkg.build.nsis.shortcutName, "rCoding");
  assert.equal(pkg.build.nsis.perMachine, false);
  assert.equal(pkg.build.nsis.allowElevation, false);
  assert.equal(pkg.build.nsis.allowToChangeInstallationDirectory, true);
});

test("双平台构建自动更新元数据但不直接发布", async () => {
  const pkg = JSON.parse(await readFile(packageUrl, "utf8"));

  assert.equal(pkg.scripts["pack:macos:dir"], "electron-builder --mac dir --arm64 --publish never");
  assert.equal(pkg.scripts["pack:macos"], "electron-builder --mac dmg zip --arm64 --publish never");
  assert.equal(pkg.scripts["verify:macos"], "bash ./scripts/verify-macos-package.sh");
  assert.deepEqual(pkg.build.publish, {
    provider: "generic",
    url: "https://github.com/chashaochang/rCoding/releases/latest/download/",
    channel: "latest",
  });
  assert.equal(pkg.build.win.icon, "assets/rcoding.png");
  assert.equal(pkg.build.mac.icon, "assets/rcoding-macos.png");
  assert.equal(pkg.build.mac.category, "public.app-category.developer-tools");
  assert.equal(pkg.build.mac.artifactName, "rCoding-${version}-macos-${arch}.${ext}");
  assert.equal(pkg.build.mac.hardenedRuntime, true);
  assert.equal(pkg.build.mac.notarize, false);
  assert.deepEqual(pkg.build.mac.target, [
    { target: "dmg", arch: ["arm64"] },
    { target: "zip", arch: ["arm64"] },
  ]);
});

test("Desktop 暴露固定环境构建入口", async () => {
  const pkg = JSON.parse(await readFile(packageUrl, "utf8"));

  assert.equal(
    pkg.scripts["build:windows:fixed"],
    "bash ../../scripts/build_desktop_windows_remote.sh",
  );
  assert.equal(
    pkg.scripts["build:windows:local"],
    "bash ../../scripts/build_desktop_windows.sh",
  );
});
