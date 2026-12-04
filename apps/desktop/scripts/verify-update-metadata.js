import { createHash } from "node:crypto";
import fs from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import yamlPackage from "js-yaml";

const { FAILSAFE_SCHEMA, load } = yamlPackage;
const MAX_METADATA_BYTES = 128 * 1024;

function expectedNames(version, platform) {
  if (platform === "windows") {
    return {
      artifactName: `rCoding-${version}-windows-x64-setup.exe`,
      metadataName: "latest.yml",
    };
  }
  if (platform === "macos") {
    return {
      artifactName: `rCoding-${version}-macos-arm64.zip`,
      metadataName: "latest-mac.yml",
    };
  }
  throw new Error(`不支持的更新平台: ${platform}`);
}

async function streamHash(filePath, algorithm, encoding) {
  const hash = createHash(algorithm);
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest(encoding);
}

function metadataArtifactName(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    return path.basename(decodeURIComponent(new URL(raw, "https://updates.invalid/").pathname));
  } catch {
    return path.basename(raw);
  }
}

export async function verifyUpdateMetadata(options = {}) {
  const desktopRoot = options.desktopRoot
    || fileURLToPath(new URL("../", import.meta.url));
  const packagePath = options.packagePath || path.join(desktopRoot, "package.json");
  const pkg = JSON.parse(await readFile(packagePath, "utf8"));
  const version = String(pkg.version || "").trim();
  if (!version) throw new Error("Desktop package.json 缺少版本号");

  const names = expectedNames(version, options.platform);
  const artifactPath = options.artifactPath
    || path.join(desktopRoot, "dist", names.artifactName);
  const metadataPath = options.metadataPath
    || path.join(desktopRoot, "dist", names.metadataName);
  const metadataDetails = await stat(metadataPath);
  if (!metadataDetails.isFile() || metadataDetails.size > MAX_METADATA_BYTES) {
    throw new Error(`更新元数据大小无效: ${metadataPath}`);
  }
  const metadata = load(await readFile(metadataPath, "utf8"), {
    filename: metadataPath,
    schema: FAILSAFE_SCHEMA,
  });
  if (!metadata || typeof metadata !== "object") {
    throw new Error(`更新元数据格式无效: ${metadataPath}`);
  }
  if (String(metadata.version || "") !== version) {
    throw new Error(`更新元数据版本不一致: ${metadata.version || "missing"} != ${version}`);
  }

  const artifactName = path.basename(artifactPath);
  if (artifactName !== names.artifactName) {
    throw new Error(`更新产物文件名不一致: ${artifactName} != ${names.artifactName}`);
  }
  const fileEntry = (Array.isArray(metadata.files) ? metadata.files : [])
    .find((entry) => metadataArtifactName(entry?.url) === artifactName);
  if (!fileEntry) throw new Error(`更新元数据未引用产物: ${artifactName}`);
  if (metadata.path && metadataArtifactName(metadata.path) !== artifactName) {
    throw new Error(`更新元数据默认路径不一致: ${metadata.path}`);
  }

  const artifactDetails = await stat(artifactPath);
  if (!artifactDetails.isFile() || artifactDetails.size <= 0) {
    throw new Error(`更新产物无效: ${artifactPath}`);
  }
  if (Number(fileEntry.size) !== artifactDetails.size) {
    throw new Error(`更新元数据文件大小不一致: ${fileEntry.size} != ${artifactDetails.size}`);
  }
  const actualSha512 = await streamHash(artifactPath, "sha512", "base64");
  if (String(fileEntry.sha512 || "") !== actualSha512) {
    throw new Error(`更新元数据 SHA512 不一致: ${artifactName}`);
  }
  if (metadata.sha512 && String(metadata.sha512) !== actualSha512) {
    throw new Error(`更新元数据默认 SHA512 不一致: ${artifactName}`);
  }

  return {
    artifactName,
    bytes: artifactDetails.size,
    metadataName: path.basename(metadataPath),
    sha512: actualSha512,
    version,
  };
}

async function main() {
  const platformIndex = process.argv.indexOf("--platform");
  const artifactPathIndex = process.argv.indexOf("--artifact-path");
  const metadataPathIndex = process.argv.indexOf("--metadata-path");
  const platform = platformIndex >= 0 ? process.argv[platformIndex + 1] : "";
  const artifactPath = artifactPathIndex >= 0
    ? process.argv[artifactPathIndex + 1]
    : undefined;
  const metadataPath = metadataPathIndex >= 0
    ? process.argv[metadataPathIndex + 1]
    : undefined;
  const result = await verifyUpdateMetadata({ artifactPath, metadataPath, platform });
  console.log(JSON.stringify(result));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
