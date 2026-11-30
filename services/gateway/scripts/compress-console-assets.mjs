import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  brotliCompress,
  constants,
  gzip,
} from "node:zlib";

const brotliCompressAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);
const COMPRESSIBLE_EXTENSIONS = new Set([
  ".css",
  ".html",
  ".js",
  ".json",
  ".mjs",
  ".svg",
  ".txt",
]);
const MIN_SOURCE_BYTES = 1_024;
const MIN_SAVINGS_BYTES = 128;
const MAX_COMPRESSED_RATIO = 0.95;

async function collectFiles(rootDir) {
  const files = [];
  const pendingDirectories = [rootDir];
  while (pendingDirectories.length > 0) {
    const currentDir = pendingDirectories.pop();
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        pendingDirectories.push(entryPath);
      } else if (entry.isFile()) {
        files.push(entryPath);
      }
    }
  }
  return files.sort();
}

function shouldKeepCompressedVariant(sourceBytes, compressedBytes) {
  return sourceBytes >= MIN_SOURCE_BYTES
    && sourceBytes - compressedBytes >= MIN_SAVINGS_BYTES
    && compressedBytes / sourceBytes <= MAX_COMPRESSED_RATIO;
}

export async function compressConsoleAssets(rootDir) {
  const discoveredFiles = await collectFiles(rootDir);
  const staleSidecars = discoveredFiles.filter((filePath) =>
    filePath.toLowerCase().endsWith(".br") || filePath.toLowerCase().endsWith(".gz"));
  for (const filePath of staleSidecars) {
    await fs.rm(filePath, { force: true });
  }

  const staleSidecarSet = new Set(staleSidecars);
  const sourceFiles = discoveredFiles.filter((filePath) => !staleSidecarSet.has(filePath));
  const report = {
    sourceFileCount: sourceFiles.length,
    sourceBytes: 0,
    compressibleFileCount: 0,
    compressibleBytes: 0,
    brotliFileCount: 0,
    brotliBytes: 0,
    gzipFileCount: 0,
    gzipBytes: 0,
  };

  // 资产数量有限，顺序处理可以把构建阶段峰值内存稳定在单个最大文件附近。
  for (const sourcePath of sourceFiles) {
    const stats = await fs.stat(sourcePath);
    report.sourceBytes += stats.size;
    const extension = path.extname(sourcePath).toLowerCase();
    if (!COMPRESSIBLE_EXTENSIONS.has(extension) || stats.size < MIN_SOURCE_BYTES) {
      continue;
    }

    report.compressibleFileCount += 1;
    report.compressibleBytes += stats.size;
    const source = await fs.readFile(sourcePath);
    const [brotli, gzipped] = await Promise.all([
      brotliCompressAsync(source, {
        params: {
          [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
          [constants.BROTLI_PARAM_QUALITY]: 9,
        },
      }),
      gzipAsync(source, { level: 9 }),
    ]);

    if (shouldKeepCompressedVariant(source.length, brotli.length)) {
      await fs.writeFile(`${sourcePath}.br`, brotli);
      report.brotliFileCount += 1;
      report.brotliBytes += brotli.length;
    }
    if (shouldKeepCompressedVariant(source.length, gzipped.length)) {
      await fs.writeFile(`${sourcePath}.gz`, gzipped);
      report.gzipFileCount += 1;
      report.gzipBytes += gzipped.length;
    }
  }

  return report;
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  const gatewayRoot = path.resolve(path.dirname(scriptPath), "..");
  const assetsDir = path.join(gatewayRoot, "dist", "console-assets");
  const report = await compressConsoleAssets(assetsDir);
  console.log(JSON.stringify(report));
}
