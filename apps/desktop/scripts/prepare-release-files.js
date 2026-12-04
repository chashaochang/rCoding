import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { verifyUpdateMetadata } from "./verify-update-metadata.js";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const DEFAULT_DESKTOP_ROOT = path.resolve(path.dirname(SCRIPT_PATH), "..");
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function releaseFileNames(version) {
  if (!SEMVER_PATTERN.test(String(version || ""))) {
    throw new TypeError("Desktop 版本必须是语义版本。 ");
  }
  return {
    windows: {
      versioned: `rCoding-${version}-windows-x64-setup.exe`,
      stable: "rCoding-windows-x64-setup.exe",
    },
    macos: {
      versioned: `rCoding-${version}-macos-arm64.dmg`,
      stable: "rCoding-macos-arm64.dmg",
    },
    updates: {
      windows: {
        artifact: `rCoding-${version}-windows-x64-setup.exe`,
        blockmap: `rCoding-${version}-windows-x64-setup.exe.blockmap`,
        metadata: "latest.yml",
      },
      macos: {
        artifact: `rCoding-${version}-macos-arm64.zip`,
        blockmap: `rCoding-${version}-macos-arm64.zip.blockmap`,
        metadata: "latest-mac.yml",
      },
    },
  };
}

async function fileEvidence(filePath) {
  const details = await stat(filePath);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return {
    path: filePath,
    bytes: details.size,
    sha256: hash.digest("hex"),
  };
}

export async function prepareReleaseFiles(options = {}) {
  const desktopRoot = options.desktopRoot || DEFAULT_DESKTOP_ROOT;
  const packagePath = path.join(desktopRoot, "package.json");
  const pkg = JSON.parse(await readFile(packagePath, "utf8"));
  const names = releaseFileNames(pkg.version);
  const dist = path.join(desktopRoot, "dist");
  const files = [];

  for (const [platform, target] of Object.entries({
    windows: names.windows,
    macos: names.macos,
  })) {
    const versionedPath = path.join(dist, target.versioned);
    const stablePath = path.join(dist, target.stable);
    try {
      await stat(versionedPath);
    } catch (error) {
      if (error?.code === "ENOENT") {
        throw new Error(`缺少版本化产物: ${versionedPath}`);
      }
      throw error;
    }

    await copyFile(versionedPath, stablePath);
    const versioned = await fileEvidence(versionedPath);
    const stable = await fileEvidence(stablePath);
    if (versioned.bytes !== stable.bytes || versioned.sha256 !== stable.sha256) {
      throw new Error(`稳定文件校验不一致: ${stablePath}`);
    }
    files.push({ platform, versioned, stable });
  }

  const updates = [];
  for (const [platform, target] of Object.entries(names.updates)) {
    const artifactPath = path.join(dist, target.artifact);
    const blockmapPath = path.join(dist, target.blockmap);
    const metadataPath = path.join(dist, target.metadata);
    try {
      await Promise.all([
        stat(artifactPath),
        stat(blockmapPath),
        stat(metadataPath),
      ]);
    } catch (error) {
      if (error?.code === "ENOENT") {
        throw new Error(`缺少自动更新产物: ${error.path}`);
      }
      throw error;
    }
    const verified = await verifyUpdateMetadata({ desktopRoot, platform });
    updates.push({
      platform,
      verified,
      artifact: await fileEvidence(artifactPath),
      blockmap: await fileEvidence(blockmapPath),
      metadata: await fileEvidence(metadataPath),
    });
  }

  return { version: pkg.version, files, updates };
}

if (process.argv[1] === SCRIPT_PATH) {
  const result = await prepareReleaseFiles();
  console.log(JSON.stringify(result));
}
