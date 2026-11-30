import fs from "node:fs/promises";
import path from "node:path";
import type { RemoteSession } from "./session.js";
import {
  isPathWithinAllowedRoots,
  normalizeWorkspacePath,
} from "./workspace-path.js";

export const MAX_INLINE_VISUALIZATION_BYTES = 4 * 1_048_576;

const INLINE_VISUALIZATION_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "connect-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "object-src 'none'",
].join("; ");

export interface InlineVisualizationDocument {
  html: string;
  displayName: string;
}

function normalizeRelativeHtmlPath(value: string): string {
  const normalized = value.trim().replaceAll("\\", "/");
  if (
    normalized.length === 0 ||
    normalized.length > 512 ||
    normalized.includes("\0") ||
    path.posix.isAbsolute(normalized) ||
    /^[a-zA-Z]:\//.test(normalized) ||
    normalized.split("/").includes("..")
  ) {
    throw new Error("invalid_visualization_path");
  }

  const cleaned = path.posix.normalize(normalized);
  if (
    cleaned === "." ||
    cleaned.startsWith("../") ||
    path.posix.extname(cleaned).toLowerCase() !== ".html"
  ) {
    throw new Error("unsupported_visualization_type");
  }
  return cleaned;
}

async function assertNoSymbolicLinks(
  workspacePath: string,
  relativePath: string,
): Promise<void> {
  let currentPath = workspacePath;
  for (const segment of relativePath.split("/")) {
    currentPath = path.join(currentPath, segment);
    const stats = await fs.lstat(currentPath).catch(() => undefined);
    if (!stats) {
      throw new Error("visualization_not_found");
    }
    if (stats.isSymbolicLink()) {
      throw new Error("visualization_symlink_not_allowed");
    }
  }
}

function injectContentSecurityPolicy(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${INLINE_VISUALIZATION_CSP}">`;
  const headMatch = /<head(?:\s[^>]*)?>/i.exec(html);
  if (!headMatch || headMatch.index === undefined) {
    return `${meta}\n${html}`;
  }

  const insertionIndex = headMatch.index + headMatch[0].length;
  return `${html.slice(0, insertionIndex)}\n${meta}${html.slice(insertionIndex)}`;
}

export async function readInlineVisualizationFile(input: {
  session: RemoteSession;
  relativePath: string;
  allowedFilesystemRoots: string[];
  maxBytes?: number;
}): Promise<InlineVisualizationDocument> {
  const workspacePath = normalizeWorkspacePath(input.session.workspacePath);
  if (!isPathWithinAllowedRoots(workspacePath, input.allowedFilesystemRoots)) {
    throw new Error("workspace_not_allowed");
  }

  const relativePath = normalizeRelativeHtmlPath(input.relativePath);
  const lexicalPath = path.resolve(workspacePath, relativePath);
  if (!isPathWithinAllowedRoots(lexicalPath, [workspacePath])) {
    throw new Error("visualization_path_escape");
  }

  // 每一级都拒绝符号链接，避免通过工作区内的链接绕到其他目录。
  await assertNoSymbolicLinks(workspacePath, relativePath);
  const absolutePath = normalizeWorkspacePath(lexicalPath);
  if (!isPathWithinAllowedRoots(absolutePath, [workspacePath])) {
    throw new Error("visualization_path_escape");
  }

  const stats = await fs.lstat(absolutePath).catch(() => undefined);
  if (!stats?.isFile()) {
    throw new Error("visualization_not_found");
  }
  const maxBytes = input.maxBytes ?? MAX_INLINE_VISUALIZATION_BYTES;
  if (stats.size > maxBytes) {
    throw new Error("visualization_too_large");
  }

  const bytes = await fs.readFile(absolutePath);
  if (bytes.length > maxBytes) {
    throw new Error("visualization_too_large");
  }
  let html: string;
  try {
    html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("visualization_invalid_utf8");
  }

  return {
    html: injectContentSecurityPolicy(html),
    displayName: path.posix.basename(relativePath),
  };
}
