import { completeGitOutput, type GitBrowserContext } from "./workspace-git-browser-context.js";
import { WorkspaceGitError } from "./workspace-git-command.js";

export interface GitBranch { name: string; ref: string; remote: boolean; current: boolean; occupied: boolean }
export async function listGitBranches(context: GitBrowserContext, query = "", offset = 0) {
  const result = completeGitOutput(await context.run(["for-each-ref", "--sort=refname",
    "--format=%(refname)%00%(HEAD)%00%(symref)%00%(worktreepath)%00", "refs/heads/", "refs/remotes/"]));
  const entries: GitBranch[] = [];
  for (const line of result.toString("utf8").split("\n")) {
    if (!line) continue;
    const [ref, head, symref, worktree] = line.split("\0");
    if (!ref || symref) continue;
    const remote = ref.startsWith("refs/remotes/");
    const name = ref.replace(/^refs\/(?:heads|remotes)\//, "");
    if (!name.toLocaleLowerCase().includes(query.toLocaleLowerCase())) continue;
    entries.push({ ref, name, remote, current: head === "*", occupied: !!worktree && head !== "*" });
  }
  const page = entries.slice(offset, offset + 50);
  return { entries: page, hasMore: offset + page.length < entries.length,
    nextOffset: offset + page.length, total: entries.length };
}

export async function switchGitBranch(context: GitBrowserContext, ref: string, expectedHead?: string) {
  if (ref.length > 1024 || !/^refs\/(heads|remotes)\//.test(ref) || ref.includes("\0")) {
    throw new WorkspaceGitError("workspace_git_invalid_ref");
  }
  const check = await context.run(["check-ref-format", ref]);
  const exists = await context.run(["show-ref", "--verify", "--quiet", "--", ref]);
  if (check.exitCode !== 0 || exists.exitCode !== 0) throw new WorkspaceGitError("workspace_git_invalid_ref");
  if (expectedHead) {
    const head = await context.run(["rev-parse", "--verify", "HEAD"]);
    if (head.stdout.toString().trim() !== expectedHead) throw new WorkspaceGitError("workspace_git_changed");
  }
  const remote = ref.startsWith("refs/remotes/");
  const name = remote ? ref.slice("refs/remotes/".length).split("/").slice(1).join("/") : ref.slice("refs/heads/".length);
  if (!name || name.startsWith("-") || name === "HEAD") throw new WorkspaceGitError("workspace_git_invalid_ref");
  // 普通 switch 保留 Git 对脏文件、未跟踪文件和 worktree 占用的保护；不执行强制切换或 stash。
  const args = ["switch", "--no-guess", "--no-recurse-submodules", "--no-overwrite-ignore"];
  const result = await context.run(remote ? [...args, "--track", "-c", name, "--", ref] : [...args, "--", name]);
  if (result.truncated || result.exitCode !== 0) throw new WorkspaceGitError("workspace_git_switch_conflict");
  return { branch: name };
}
