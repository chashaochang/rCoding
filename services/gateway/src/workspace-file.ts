import fs from "node:fs/promises";
import path from "node:path";
import type { DirectoryEntry } from "./directory-entry.js";
import { isPathWithinAllowedRoots, normalizeWorkspacePath } from "./workspace-path.js";

export interface WorkspaceFileDocument {
  title: string;
  markdown: string;
  sourceUrl: string;
}

export interface ReadWorkspaceFileInput {
  workspacePath: string;
  relativePath: string;
  allowedFilesystemRoots: string[];
  maxBytes?: number;
}

export interface ListWorkspaceDirectoryInput {
  workspacePath: string;
  relativePath?: string;
  allowedFilesystemRoots: string[];
}

export interface WorkspaceDirectoryListing {
  path: string;
  parentPath: string | null;
  entries: DirectoryEntry[];
}

export interface WorkspaceFileReference {
  name: string;
  path: string;
  size: number;
  modifiedAt: string;
}

export interface WorkspaceFileSearchInput {
  workspacePath: string;
  query: string;
  allowedFilesystemRoots: string[];
  limit?: number;
}

export interface WorkspaceFileReferenceValidationInput {
  workspacePath: string;
  references: unknown;
  allowedFilesystemRoots: string[];
  maxFileBytes?: number;
  maxTotalBytes?: number;
}

export const MAX_WORKSPACE_FILE_REFERENCES_PER_TURN = 5;
const MAX_WORKSPACE_REFERENCE_FILE_BYTES = 1_048_576;
const MAX_WORKSPACE_REFERENCE_TOTAL_BYTES = 2 * 1_048_576;
const MAX_WORKSPACE_FILE_SEARCH_RESULTS = 50;
const SKIPPED_SEARCH_DIRECTORIES = new Set([
  ".git",
  ".dart_tool",
  ".gradle",
  ".idea",
  ".vscode",
  "build",
  "coverage",
  "dist",
  "node_modules",
  "Pods",
]);

export function normalizeWorkspaceRelativePath(
  relativePath: string,
  options: { allowRoot?: boolean } = {},
): string {
  const trimmed = relativePath.trim();
  if (trimmed.length === 0 || trimmed === ".") {
    if (options.allowRoot) {
      return "";
    }
    throw new Error("invalid_document_path");
  }

  const normalized = trimmed.replaceAll("\\", "/");
  if (path.posix.isAbsolute(normalized)) {
    throw new Error("invalid_document_path");
  }
  if (normalized.split("/").includes("..")) {
    throw new Error("invalid_document_path");
  }

  const cleaned = path.posix.normalize(normalized);
  if (cleaned === "." && options.allowRoot) {
    return "";
  }

  if (cleaned === "." || cleaned === ".." || cleaned.startsWith("../") || cleaned.includes("\0")) {
    throw new Error("invalid_document_path");
  }

  return cleaned;
}

function extractDocumentTitle(relativePath: string, markdown: string): string {
  const heading = markdown
    .split(/\r?\n/)
    .find((line) => /^#\s+\S/.test(line.trim()));

  if (heading) {
    return heading.replace(/^#\s+/, "").trim();
  }

  const baseName = path.basename(relativePath, path.extname(relativePath));
  return baseName || relativePath;
}

export async function readWorkspaceFile(
  input: ReadWorkspaceFileInput,
): Promise<WorkspaceFileDocument> {
  const workspacePath = normalizeWorkspacePath(input.workspacePath);
  if (!isPathWithinAllowedRoots(workspacePath, input.allowedFilesystemRoots)) {
    throw new Error("workspace_not_allowed");
  }

  // 文件浏览只接受相对路径，避免客户端通过绝对路径或 .. 离开当前会话工作区。
  const relativePath = normalizeWorkspaceRelativePath(input.relativePath);
  const absolutePath = normalizeWorkspacePath(path.resolve(workspacePath, relativePath));
  if (!isPathWithinAllowedRoots(absolutePath, [workspacePath])) {
    throw new Error("document_path_escape");
  }

  const stats = await fs.lstat(absolutePath).catch(() => undefined);
  if (!stats?.isFile() || stats.isSymbolicLink()) {
    throw new Error("document_not_found");
  }

  const maxBytes = input.maxBytes ?? 1_048_576;
  if (stats.size > maxBytes) {
    throw new Error("document_too_large");
  }

  const markdown = await fs.readFile(absolutePath, "utf8");
  return {
    title: extractDocumentTitle(relativePath, markdown),
    markdown,
    sourceUrl: `workspace://${relativePath}`,
  };
}

export async function listWorkspaceDirectory(
  input: ListWorkspaceDirectoryInput,
): Promise<WorkspaceDirectoryListing> {
  const workspacePath = normalizeWorkspacePath(input.workspacePath);
  if (!isPathWithinAllowedRoots(workspacePath, input.allowedFilesystemRoots)) {
    throw new Error("workspace_not_allowed");
  }

  const relativePath = normalizeWorkspaceRelativePath(input.relativePath ?? "", { allowRoot: true });
  const absolutePath = normalizeWorkspacePath(path.resolve(workspacePath, relativePath || "."));
  if (!isPathWithinAllowedRoots(absolutePath, [workspacePath])) {
    throw new Error("document_path_escape");
  }

  // 目录导航同样禁用符号链接，防止链接跳到 workspace 外部后继续枚举内容。
  const directoryStats = await fs.lstat(absolutePath).catch(() => undefined);
  if (!directoryStats?.isDirectory() || directoryStats.isSymbolicLink()) {
    throw new Error("directory_not_found");
  }

  const entries = await fs.readdir(absolutePath, { withFileTypes: true });
  const visibleEntries: Array<DirectoryEntry | null> = await Promise.all(
    entries
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) {
          return a.isDirectory() ? -1 : 1;
        }
        return a.name.localeCompare(b.name);
      })
      .map(async (entry) => {
        const entryAbsolutePath = path.join(absolutePath, entry.name);
        const entryRelativePath = path.posix.join(relativePath, entry.name);
        const entryStats = await fs.lstat(entryAbsolutePath).catch(() => undefined);
        if (!entryStats || entryStats.isSymbolicLink()) {
          return null;
        }

        if (entryStats.isDirectory()) {
          return {
            name: entry.name,
            path: entryRelativePath,
            type: "directory",
            size: null,
            modifiedAt: entryStats.mtime.toISOString(),
          } satisfies DirectoryEntry;
        }

        if (!entryStats.isFile()) {
          return null;
        }

        return {
          name: entry.name,
          path: entryRelativePath,
          type: "file",
          size: entryStats.size,
          modifiedAt: entryStats.mtime.toISOString(),
        } satisfies DirectoryEntry;
      }),
  );

  return {
    path: relativePath,
    parentPath:
      relativePath.length === 0
        ? null
        : path.posix.dirname(relativePath) === "."
          ? ""
          : path.posix.dirname(relativePath),
    entries: visibleEntries.filter((entry): entry is DirectoryEntry => entry !== null),
  };
}

export async function searchWorkspaceFiles(
  input: WorkspaceFileSearchInput,
): Promise<WorkspaceFileReference[]> {
  const workspacePath = normalizeWorkspacePath(input.workspacePath);
  if (!isPathWithinAllowedRoots(workspacePath, input.allowedFilesystemRoots)) {
    throw new Error("workspace_not_allowed");
  }

  const query = input.query.trim().toLowerCase();
  if (!query) {
    return [];
  }

  const limit = Math.max(1, Math.min(input.limit ?? MAX_WORKSPACE_FILE_SEARCH_RESULTS, 100));
  const results: WorkspaceFileReference[] = [];

  async function visitDirectory(absoluteDirectory: string, relativeDirectory: string): Promise<void> {
    if (results.length >= limit) {
      return;
    }

    const entries = await fs.readdir(absoluteDirectory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (results.length >= limit) {
        return;
      }

      if (SKIPPED_SEARCH_DIRECTORIES.has(entry.name)) {
        continue;
      }

      const entryAbsolutePath = path.join(absoluteDirectory, entry.name);
      const entryRelativePath = path.posix.join(relativeDirectory, entry.name);
      const stats = await fs.lstat(entryAbsolutePath).catch(() => undefined);
      if (!stats || stats.isSymbolicLink()) {
        continue;
      }

      if (entry.isDirectory()) {
        await visitDirectory(entryAbsolutePath, entryRelativePath);
        continue;
      }

      if (!stats.isFile()) {
        continue;
      }

      const searchablePath = entryRelativePath.toLowerCase();
      if (!searchablePath.includes(query)) {
        continue;
      }

      results.push({
        name: entry.name,
        path: entryRelativePath,
        size: stats.size,
        modifiedAt: stats.mtime.toISOString(),
      });
    }
  }

  await visitDirectory(workspacePath, "");
  return results
    .sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, limit);
}

export async function validateWorkspaceFileReferences(
  input: WorkspaceFileReferenceValidationInput,
): Promise<WorkspaceFileReference[]> {
  if (input.references === undefined) {
    return [];
  }

  if (!Array.isArray(input.references)) {
    throw new Error("invalid_workspace_file_refs");
  }

  // 合法空数组表示本轮没有使用工作区文件引用，不应额外触发工作区白名单校验。
  if (input.references.length === 0) {
    return [];
  }

  if (input.references.length > MAX_WORKSPACE_FILE_REFERENCES_PER_TURN) {
    throw new Error("too_many_workspace_file_refs");
  }

  const workspacePath = normalizeWorkspacePath(input.workspacePath);
  if (!isPathWithinAllowedRoots(workspacePath, input.allowedFilesystemRoots)) {
    throw new Error("workspace_not_allowed");
  }

  const references: WorkspaceFileReference[] = [];
  const seenPaths = new Set<string>();
  let totalBytes = 0;
  const maxFileBytes = input.maxFileBytes ?? MAX_WORKSPACE_REFERENCE_FILE_BYTES;
  const maxTotalBytes = input.maxTotalBytes ?? MAX_WORKSPACE_REFERENCE_TOTAL_BYTES;

  for (const item of input.references) {
    if (!item || typeof item !== "object" || typeof (item as { path?: unknown }).path !== "string") {
      throw new Error("invalid_workspace_file_ref");
    }

    const relativePath = normalizeWorkspaceRelativePath((item as { path: string }).path);
    if (seenPaths.has(relativePath)) {
      continue;
    }

    const absolutePath = normalizeWorkspacePath(path.resolve(workspacePath, relativePath));
    if (!isPathWithinAllowedRoots(absolutePath, [workspacePath])) {
      throw new Error("workspace_file_ref_path_escape");
    }

    const stats = await fs.lstat(absolutePath).catch(() => undefined);
    if (!stats?.isFile() || stats.isSymbolicLink()) {
      throw new Error("workspace_file_ref_not_found");
    }

    if (stats.size > maxFileBytes) {
      throw new Error("workspace_file_ref_too_large");
    }

    totalBytes += stats.size;
    if (totalBytes > maxTotalBytes) {
      throw new Error("workspace_file_refs_too_large");
    }

    seenPaths.add(relativePath);
    references.push({
      name: path.basename(relativePath),
      path: relativePath,
      size: stats.size,
      modifiedAt: stats.mtime.toISOString(),
    });
  }

  return references;
}

export async function buildWorkspaceFileReferencePromptSuffix(
  workspacePathInput: string,
  references: WorkspaceFileReference[],
): Promise<string> {
  if (references.length === 0) {
    return "";
  }

  const workspacePath = normalizeWorkspacePath(workspacePathInput);
  const lines = [
    "",
    "本轮引用了以下工作区文件，请作为上下文：",
    "",
  ];

  for (const reference of references) {
    const relativePath = normalizeWorkspaceRelativePath(reference.path);
    const absolutePath = normalizeWorkspacePath(path.resolve(workspacePath, relativePath));
    if (!isPathWithinAllowedRoots(absolutePath, [workspacePath])) {
      throw new Error("workspace_file_ref_path_escape");
    }

    const content = await fs.readFile(absolutePath, "utf8");
    lines.push(
      `--- 文件：${relativePath} ---`,
      content.trimEnd(),
      `--- 结束：${relativePath} ---`,
      "",
    );
  }

  return lines.join("\n").trimEnd();
}

export async function appendWorkspaceFileReferencePrompt(
  prompt: string,
  workspacePath: string,
  references: WorkspaceFileReference[],
): Promise<string> {
  const suffix = await buildWorkspaceFileReferencePromptSuffix(workspacePath, references);
  if (!suffix) {
    return prompt;
  }

  return `${prompt.trimEnd()}\n${suffix}`;
}
