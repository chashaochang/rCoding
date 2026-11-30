import fs from "node:fs";
import path from "node:path";

export function normalizeWorkspacePath(input: string): string {
  const resolved = path.resolve(input);

  try {
    return fs.realpathSync.native(resolved);
  } catch {
    // 路径可能是用户准备创建的新目录。此时至少清理相对片段和尾部斜杠，
    // 避免同一输入在后续白名单、授权规则和会话索引里出现多种写法。
    return resolved;
  }
}

function withTrailingSeparator(input: string): string {
  if (input === path.sep) {
    return input;
  }

  return input.endsWith(path.sep) ? input : `${input}${path.sep}`;
}

export function normalizeAllowedFilesystemRoots(roots: string[]): string[] {
  return roots.map((root) => normalizeWorkspacePath(root));
}

export function isPathWithinAllowedRoots(targetPath: string, allowedRoots: string[]): boolean {
  const normalizedTarget = normalizeWorkspacePath(targetPath);

  return allowedRoots.some((root) => {
    const normalizedRoot = normalizeWorkspacePath(root);
    if (normalizedTarget === normalizedRoot) {
      return true;
    }

    return withTrailingSeparator(normalizedTarget).startsWith(withTrailingSeparator(normalizedRoot));
  });
}
