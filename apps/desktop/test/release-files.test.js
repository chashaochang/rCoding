import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  prepareReleaseFiles,
  releaseFileNames,
} from "../scripts/prepare-release-files.js";

test("正式分发文件名使用固定平台、架构和稳定入口", () => {
  assert.deepEqual(releaseFileNames("0.3.0"), {
    windows: {
      versioned: "rCoding-0.3.0-windows-x64-setup.exe",
      stable: "rCoding-windows-x64-setup.exe",
    },
    macos: {
      versioned: "rCoding-0.3.0-macos-arm64.dmg",
      stable: "rCoding-macos-arm64.dmg",
    },
    updates: {
      windows: {
        artifact: "rCoding-0.3.0-windows-x64-setup.exe",
        blockmap: "rCoding-0.3.0-windows-x64-setup.exe.blockmap",
        metadata: "latest.yml",
      },
      macos: {
        artifact: "rCoding-0.3.0-macos-arm64.zip",
        blockmap: "rCoding-0.3.0-macos-arm64.zip.blockmap",
        metadata: "latest-mac.yml",
      },
    },
  });
  assert.throws(() => releaseFileNames("latest"), /语义版本/);
});

test("稳定文件与版本化产物保持逐字节一致", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcoding-desktop-release-"));
  const dist = path.join(root, "dist");
  await mkdir(dist);
  await writeFile(path.join(root, "package.json"), JSON.stringify({ version: "0.3.0" }));
  await writeFile(path.join(dist, "rCoding-0.3.0-windows-x64-setup.exe"), "windows");
  await writeFile(path.join(dist, "rCoding-0.3.0-macos-arm64.dmg"), "macos");
  const macosZip = Buffer.from("macos-zip");
  await writeFile(path.join(dist, "rCoding-0.3.0-windows-x64-setup.exe.blockmap"), "windows-blockmap");
  await writeFile(path.join(dist, "rCoding-0.3.0-macos-arm64.zip"), macosZip);
  await writeFile(path.join(dist, "rCoding-0.3.0-macos-arm64.zip.blockmap"), "macos-blockmap");
  const windowsSha512 = createHash("sha512").update("windows").digest("base64");
  const macosSha512 = createHash("sha512").update(macosZip).digest("base64");
  await writeFile(path.join(dist, "latest.yml"), [
    "version: 0.3.0",
    "files:",
    "  - url: rCoding-0.3.0-windows-x64-setup.exe",
    `    sha512: ${windowsSha512}`,
    "    size: 7",
    "path: rCoding-0.3.0-windows-x64-setup.exe",
    `sha512: ${windowsSha512}`,
    "",
  ].join("\n"));
  await writeFile(path.join(dist, "latest-mac.yml"), [
    "version: 0.3.0",
    "files:",
    "  - url: rCoding-0.3.0-macos-arm64.zip",
    `    sha512: ${macosSha512}`,
    `    size: ${macosZip.length}`,
    "path: rCoding-0.3.0-macos-arm64.zip",
    `sha512: ${macosSha512}`,
    "",
  ].join("\n"));

  const result = await prepareReleaseFiles({ desktopRoot: root });

  assert.equal(result.version, "0.3.0");
  assert.equal(result.files.length, 2);
  assert.equal(result.updates.length, 2);
  assert.equal(
    await readFile(path.join(dist, "rCoding-windows-x64-setup.exe"), "utf8"),
    "windows",
  );
  assert.equal(
    await readFile(path.join(dist, "rCoding-macos-arm64.dmg"), "utf8"),
    "macos",
  );
  for (const item of result.files) {
    assert.equal(item.versioned.bytes, item.stable.bytes);
    assert.equal(item.versioned.sha256, item.stable.sha256);
  }
});

test("缺少任一版本化产物时拒绝生成稳定入口", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcoding-desktop-missing-"));
  await mkdir(path.join(root, "dist"));
  await writeFile(path.join(root, "package.json"), JSON.stringify({ version: "0.3.0" }));

  await assert.rejects(
    prepareReleaseFiles({ desktopRoot: root }),
    /缺少版本化产物/,
  );
});
