import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** 仅撤下旧版 Gateway 创建的链接，不删除用户同名目录或自装技能。 */
export async function removeRetiredBundledCodexSkills(
  homePath: string,
  sourceDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), "runtime-skills"),
): Promise<void> {
  const skillsPath = path.join(homePath, "skills");
  const target = path.join(skillsPath, "houhoukang-search");
  try {
    const root = await fs.lstat(skillsPath);
    // skills 根目录可能由用户链接到共享目录，不能通过它删除外部文件。
    if (!root.isDirectory() || root.isSymbolicLink()) return;
    if (!(await fs.lstat(target)).isSymbolicLink()) return;
    const linkedSource = path.resolve(skillsPath, await fs.readlink(target));
    const managedSource = path.resolve(sourceDirectory, "houhoukang-search");
    // 不跟随链接：升级后原资源可能已不存在，失效的受管链接也需要撤下。
    if (linkedSource === managedSource) await fs.unlink(target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return;
    // 可选技能清理失败不阻塞 Provider，错误日志不泄露个人路径。
    const safeCode = typeof code === "string" && /^[A-Z0-9_]{1,64}$/.test(code)
      ? code : "RETIRED_SKILL_CLEANUP_FAILED";
    console.warn(`[codex-runtime] 旧内置技能清理失败：${safeCode}`);
  }
}
