import fs from "node:fs/promises";
import path from "node:path";

function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException)?.code ?? "";
}

function isPathWithinRoot(targetPath: string, rootPath: string): boolean {
  const relative = path.relative(rootPath, targetPath);
  return relative === ""
    || (!relative.startsWith(`..${path.sep}`)
      && relative !== ".."
      && !path.isAbsolute(relative));
}

/**
 * 在不创建目录的前提下解析目标的真实父路径。
 * 这样可识别允许根目录中的符号链接，避免缺失子目录被创建到根目录外。
 */
async function canonicalPotentialDirectory(inputPath: string): Promise<string> {
  let currentPath = path.resolve(inputPath);
  const missingSegments: string[] = [];

  while (true) {
    try {
      const stats = await fs.stat(currentPath);
      if (!stats.isDirectory()) {
        throw new Error("workspace_not_directory");
      }
      const realPath = await fs.realpath(currentPath);
      return path.resolve(realPath, ...missingSegments.reverse());
    } catch (error: unknown) {
      const code = errorCode(error);
      if (code === "ENOTDIR") {
        throw new Error("workspace_not_directory");
      }
      if (code !== "ENOENT") {
        throw error;
      }

      const parentPath = path.dirname(currentPath);
      if (parentPath === currentPath) {
        throw error;
      }
      missingSegments.push(path.basename(currentPath));
      currentPath = parentPath;
    }
  }
}

export async function prepareWorkspaceDirectory(
  requestedPath: string,
  allowedRoots: string[],
): Promise<string> {
  const canonicalRoots = await Promise.all(
    allowedRoots.map((root) => canonicalPotentialDirectory(root)),
  );
  const candidatePath = await canonicalPotentialDirectory(requestedPath);
  if (!canonicalRoots.some((root) => isPathWithinRoot(candidatePath, root))) {
    throw new Error("workspace_not_allowed");
  }

  await fs.mkdir(candidatePath, { recursive: true });
  const stats = await fs.stat(candidatePath);
  if (!stats.isDirectory()) {
    throw new Error("workspace_not_directory");
  }

  // 创建完成后再按真实路径复核一次，缩小父目录在检查期间变化的风险。
  const realPath = await fs.realpath(candidatePath);
  if (!canonicalRoots.some((root) => isPathWithinRoot(realPath, root))) {
    throw new Error("workspace_not_allowed");
  }
  return realPath;
}
