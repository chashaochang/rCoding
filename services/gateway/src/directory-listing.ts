import fs from "node:fs/promises";
import path from "node:path";
import type { DirectoryEntry } from "./directory-entry.js";
import {
  isPathWithinAllowedRoots,
  normalizeWorkspacePath,
} from "./workspace-path.js";

export const MAX_DIRECTORY_PICKER_ENTRIES = 500;

export interface FilesystemDirectoryListing {
  path: string;
  parentPath: string | null;
  entries: DirectoryEntry[];
  truncated: boolean;
  limit: number | null;
}

export async function listFilesystemDirectory(input: {
  requestedPath: string;
  allowedRoots: string[];
  directoriesOnly?: boolean;
  limit?: number;
}): Promise<FilesystemDirectoryListing> {
  if (!path.isAbsolute(input.requestedPath)) {
    throw new Error("workspace_path_not_absolute");
  }

  const resolvedPath = normalizeWorkspacePath(input.requestedPath);
  if (!isPathWithinAllowedRoots(resolvedPath, input.allowedRoots)) {
    throw new Error("workspace_not_allowed");
  }

  const directoryEntries = await fs.readdir(resolvedPath, {
    withFileTypes: true,
  });
  const sortedEntries = directoryEntries.sort((left, right) =>
    left.name.localeCompare(right.name),
  );

  if (input.directoriesOnly) {
    const limit = Math.min(
      MAX_DIRECTORY_PICKER_ENTRIES,
      Math.max(1, Math.trunc(input.limit ?? MAX_DIRECTORY_PICKER_ENTRIES)),
    );
    const directories = sortedEntries.filter((entry) => entry.isDirectory());
    return {
      path: resolvedPath,
      parentPath: resolveAllowedParent(resolvedPath, input.allowedRoots),
      entries: directories.slice(0, limit).map((entry) => ({
        name: entry.name,
        path: path.join(resolvedPath, entry.name),
        type: "directory",
        size: null,
        modifiedAt: null,
      })),
      truncated: directories.length > limit,
      limit,
    };
  }

  const entries = await Promise.all(
    sortedEntries.map(async (entry) => {
      const entryPath = path.join(resolvedPath, entry.name);
      const stats = await fs.stat(entryPath).catch(() => undefined);
      return {
        name: entry.name,
        path: entryPath,
        type: entry.isDirectory() ? "directory" : "file",
        size: stats?.isFile() ? stats.size : null,
        modifiedAt: stats ? stats.mtime.toISOString() : null,
      } satisfies DirectoryEntry;
    }),
  );

  return {
    path: resolvedPath,
    parentPath: resolveAllowedParent(resolvedPath, input.allowedRoots),
    entries,
    truncated: false,
    limit: null,
  };
}

function resolveAllowedParent(
  currentPath: string,
  allowedRoots: string[],
): string | null {
  const parentPath = path.dirname(currentPath);
  return parentPath !== currentPath &&
    isPathWithinAllowedRoots(parentPath, allowedRoots)
    ? parentPath
    : null;
}

