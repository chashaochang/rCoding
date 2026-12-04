import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { verifyUpdateMetadata } from "../scripts/verify-update-metadata.js";

const packageUrl = new URL("../package.json", import.meta.url);
const verifierUrl = new URL("../scripts/verify-update-metadata.js", import.meta.url);

function sha512(value) {
  return createHash("sha512").update(value).digest("base64");
}

async function createFixture(platform, version = "0.3.3") {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcoding-update-metadata-"));
  const dist = path.join(root, "dist");
  await mkdir(dist);
  await writeFile(path.join(root, "package.json"), JSON.stringify({ version }));
  const artifactName = platform === "windows"
    ? `rCoding-${version}-windows-x64-setup.exe`
    : `rCoding-${version}-macos-arm64.zip`;
  const metadataName = platform === "windows" ? "latest.yml" : "latest-mac.yml";
  const contents = Buffer.from(`${platform}-artifact`);
  const artifactPath = path.join(dist, artifactName);
  const metadataPath = path.join(dist, metadataName);
  await writeFile(artifactPath, contents);
  await writeFile(metadataPath, [
    `version: ${version}`,
    "files:",
    `  - url: ${artifactName}`,
    `    sha512: ${sha512(contents)}`,
    `    size: ${contents.length}`,
    `path: ${artifactName}`,
    `sha512: ${sha512(contents)}`,
    "releaseDate: '2026-08-30T00:00:00.000Z'",
    "",
  ].join("\n"));
  return { artifactName, artifactPath, metadataPath, root };
}

for (const platform of ["windows", "macos"]) {
  test(`${platform} 更新元数据匹配版本、文件、大小和 SHA512`, async () => {
    const fixture = await createFixture(platform);
    const result = await verifyUpdateMetadata({
      desktopRoot: fixture.root,
      platform,
    });

    assert.equal(result.version, "0.3.3");
    assert.equal(result.artifactName, fixture.artifactName);
    assert.equal(result.bytes > 0, true);
    assert.equal(result.sha512.length > 80, true);
  });
}

test("元数据 SHA512 不匹配时拒绝发布", async () => {
  const fixture = await createFixture("windows");
  await writeFile(fixture.artifactPath, "windows-artifacx");

  await assert.rejects(
    verifyUpdateMetadata({ desktopRoot: fixture.root, platform: "windows" }),
    /SHA512 不一致/,
  );
});

test("命令行可校验回传到临时目录的 Windows 产物", async () => {
  const pkg = JSON.parse(await readFile(packageUrl, "utf8"));
  const fixture = await createFixture("windows", pkg.version);
  const output = execFileSync(process.execPath, [
    fileURLToPath(verifierUrl),
    "--platform", "windows",
    "--artifact-path", fixture.artifactPath,
    "--metadata-path", fixture.metadataPath,
  ], { encoding: "utf8" });

  const result = JSON.parse(output);
  assert.equal(result.version, pkg.version);
  assert.equal(result.artifactName, fixture.artifactName);
});
