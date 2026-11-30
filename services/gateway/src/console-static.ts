import fs from "node:fs/promises";
import type { Stats } from "node:fs";
import type http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ConsoleAssetEtagCache,
  isConsoleCompressedSidecarPath,
  matchesIfNoneMatch,
  preferredConsoleEncodings,
  type ConsoleContentEncoding,
} from "./console-asset-encoding.js";
import { pipeFileToResponse } from "./http-file-stream.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const consoleAssetsDir = path.resolve(currentDir, "console-assets");
const defaultEtagCache = new ConsoleAssetEtagCache();

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml; charset=utf-8",
  ".woff2": "font/woff2",
};

function isPathInside(parent: string, child: string): boolean {
  const relativePath = path.relative(parent, child);
  return relativePath === "" || (!relativePath.startsWith("..") && !path.isAbsolute(relativePath));
}

type ServeConsoleAssetOptions = {
  assetsDir?: string;
  etagCache?: ConsoleAssetEtagCache;
};

function resolveConsoleAsset(pathname: string, assetsDir: string): string | undefined {
  if (pathname === "/console" || pathname === "/console/") {
    return path.join(assetsDir, "index.html");
  }

  if (!pathname.startsWith("/console/")) {
    return undefined;
  }

  const encodedAssetPath = pathname.slice("/console/".length);
  let assetPath: string;
  try {
    assetPath = decodeURIComponent(encodedAssetPath);
  } catch {
    return undefined;
  }

  if (assetPath.length === 0 || assetPath.includes("\0")) {
    return undefined;
  }
  if (isConsoleCompressedSidecarPath(assetPath)) {
    return undefined;
  }

  const resolvedPath = path.resolve(assetsDir, assetPath);
  if (!isPathInside(assetsDir, resolvedPath)) {
    return undefined;
  }
  return resolvedPath;
}

function writeConsoleAssetNotFound(res: http.ServerResponse): void {
  res.writeHead(404, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify({
    error: "console_asset_not_found",
    message: "找不到 Gateway Web 管理台资源。",
  }));
}

async function selectEncodedAsset(
  assetPath: string,
  originalMtimeMs: number,
  acceptedEncodings: ConsoleContentEncoding[],
): Promise<{
  assetPath: string;
  encoding?: ConsoleContentEncoding;
  stats: Stats;
} | undefined> {
  for (const encoding of acceptedEncodings) {
    const sidecarPath = `${assetPath}.${encoding === "gzip" ? "gz" : "br"}`;
    const stats = await fs.stat(sidecarPath).catch(() => undefined);
    if (stats?.isFile() && stats.mtimeMs >= originalMtimeMs) {
      return { assetPath: sidecarPath, encoding, stats };
    }
  }
  return undefined;
}

export async function serveConsoleAsset(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  options: ServeConsoleAssetOptions = {},
): Promise<boolean> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return false;
  }

  if (pathname === "/console/") {
    res.writeHead(308, {
      "Location": "/console",
      "Cache-Control": "no-store",
    });
    res.end();
    return true;
  }

  const assetsDir = path.resolve(options.assetsDir ?? consoleAssetsDir);
  const assetPath = resolveConsoleAsset(pathname, assetsDir);
  if (!assetPath) {
    if (pathname === "/console" || pathname.startsWith("/console/")) {
      writeConsoleAssetNotFound(res);
      return true;
    }
    return false;
  }

  const stats = await fs.stat(assetPath).catch(() => undefined);
  if (!stats?.isFile()) {
    writeConsoleAssetNotFound(res);
    return true;
  }

  const extension = path.extname(assetPath).toLowerCase();
  const isHtml = extension === ".html";
  const isVersionedVendorAsset = pathname.startsWith("/console/vendor/");
  const encodedAsset = await selectEncodedAsset(
    assetPath,
    stats.mtimeMs,
    preferredConsoleEncodings(req.headers["accept-encoding"]),
  );
  const responseAssetPath = encodedAsset?.assetPath ?? assetPath;
  const responseStats = encodedAsset?.stats ?? stats;
  const etagCache = options.etagCache ?? defaultEtagCache;
  const etag = await etagCache.get(responseAssetPath, responseStats);
  const headers: Record<string, string | number> = {
    "Content-Type": MIME_TYPES[extension] ?? "application/octet-stream",
    // HTML 用 no-cache：每次都向服务端校验，发布后立即生效；未变化时走 ETag 304，免去重复下载。
    "Cache-Control": isHtml
      ? "no-cache"
      : isVersionedVendorAsset
        ? "public, max-age=31536000, immutable"
        : "public, max-age=300",
    "ETag": etag,
    "Vary": "Accept-Encoding",
  };
  if (encodedAsset?.encoding) {
    headers["Content-Encoding"] = encodedAsset.encoding;
  }

  if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }

  headers["Content-Length"] = responseStats.size;
  res.writeHead(200, headers);

  if (req.method === "HEAD") {
    res.end();
    return true;
  }

  await pipeFileToResponse(responseAssetPath, res);
  return true;
}
