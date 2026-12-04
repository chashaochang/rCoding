import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const dockerfileUrl = new URL("../build/windows/Dockerfile", import.meta.url);
const entrypointUrl = new URL("../build/windows/entrypoint.sh", import.meta.url);
const buildScriptUrl = new URL(
  "../../../scripts/build_desktop_windows.sh",
  import.meta.url,
);

test("Windows Builder 固定基础镜像和无交互 Wine 环境", async () => {
  const [dockerfile, entrypoint] = await Promise.all([
    readFile(dockerfileUrl, "utf8"),
    readFile(entrypointUrl, "utf8"),
  ]);

  assert.match(
    dockerfile,
    /FROM electronuserland\/builder@sha256:b226b27b1a7e95ad25eb3d6414ea90c56c04eb6d8329967f4d721dce50b989ff/,
  );
  assert.match(dockerfile, /xvfb=2:21\.1\.4-2ubuntu1\.7~22\.04\.16/);
  assert.match(dockerfile, /xauth=1:1\.1-1build2/);
  assert.match(dockerfile, /WINEDLLOVERRIDES="mscoree,mshtml="/);
  assert.match(entrypoint, /Xvfb :99/);
  assert.match(entrypoint, /\/tmp\/\.X11-unix\/X99/);
  assert.match(entrypoint, /wineboot --init/);
  assert.match(entrypoint, /RCODING_WINEBOOT_TIMEOUT_SECONDS:-240/);
  assert.match(entrypoint, /wineserver -w/);
  assert.match(entrypoint, /exec "\$@"/);
});

test("Windows 构建使用一次性 HOME、当前用户和独立缓存", async () => {
  const source = await readFile(buildScriptUrl, "utf8");

  assert.match(source, /RCODING_DESKTOP_BUILDER_CACHE/);
  assert.match(source, /HOME\/\.cache/);
  assert.match(source, /\/rcoding-desktop-builder/);
  assert.match(source, /--user/);
  assert.match(source, /--tmpfs/);
  assert.match(source, /\/builder-home:uid=/);
  assert.match(source, /ELECTRON_CACHE=\/cache\/electron/);
  assert.match(source, /ELECTRON_BUILDER_CACHE=\/cache\/electron-builder/);
  assert.match(source, /npm ci/);
  assert.match(source, /npm run check/);
  assert.match(source, /npm audit .*--audit-level=low/);
  assert.match(source, /npm run pack:windows/);
  assert.match(source, /latest\.yml/);
  assert.match(source, /installer_blockmap="\$installer\.blockmap"/);
  assert.match(source, /verify-update-metadata\.js" --platform windows/);
  assert.match(source, /10000000/);
  assert.doesNotMatch(source, /https?:\/\/[^\s]+:[^\s]+@/);
  assert.doesNotMatch(source, /PASSWORD=["'][^$]/);
});
