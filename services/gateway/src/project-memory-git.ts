import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { safePiece } from "./project-memory-choice.js";

const execute = promisify(execFile);
// Git 仅查看会话实际产生的对象；禁用替换对象、外部 diff、textconv 和懒加载。
async function git(root: string, args: string[], maxBuffer = 32 * 1024) {
  return (await execute("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", "-C", root, ...args], {
    env: { PATH: process.env.PATH, LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(process.platform === "win32" ? "NUL" : "/dev/null") },
    encoding: "utf8", maxBuffer, timeout: 1800, windowsHide: true,
  })).stdout;
}
function publicPath(name: string) {
  return /^[\w/-][\w./-]{0,160}$/u.test(name) && !/(?:^|\/)[.]|secret|credential|token|passw|private|\.pem|\.key|\.p12|\.env|^services\/gateway\/data\//iu.test(name);
}
export async function verifiedCommit(root: string, short: string) {
  if (!path.isAbsolute(root) || !/^[a-f0-9]{7,64}$/u.test(short)) return;
  try {
    if (await fs.realpath(root) !== root || (await git(root, ["rev-parse", "--show-toplevel"])).trim() !== root) return;
    const oid = (await git(root, ["rev-parse", "--verify", `${short}^{commit}`])).trim();
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(oid) || !oid.startsWith(short)) return;
    await git(root, ["merge-base", "--is-ancestor", oid, "HEAD"]);
    const raw = await git(root, ["diff-tree", "--root", "--no-commit-id", "--no-renames", "--no-ext-diff", "--no-textconv", "-r", "--name-status", "-z", oid]);
    const parts = raw.split("\0"), files: string[] = [];
    for (let i=0; i+1<parts.length && files.length<12; i+=2) if (/^[AMDT]$/u.test(parts[i]!) && publicPath(parts[i+1]!)) files.push(parts[i+1]!);
    if (!files.length) return;
    const names = files.filter(f => !/\.md$/iu.test(f)).slice(0, 3);
    if (!names.length) names.push(...files.slice(0, 2));
    const changes: string[] = [];
    // 只提取已删除/新增的调用名，不输出源码、字面量、提交说明或提交者身份。
    for (const name of names.filter(f => /\.(?:dart|tsx?|jsx?|go|py|rs)$/u.test(f)).slice(0, 2)) {
      const diff = await git(root, ["show", "--format=", "--no-ext-diff", "--no-textconv", "--no-renames", "--unified=0", oid, "--", name], 24 * 1024).catch(() => "");
      const removed = new Set<string>(), added = new Set<string>();
      for (const line of diff.split("\n")) {
        const hit = /^([+-])\s*(?:const |new )?([A-Z][A-Za-z0-9_]{3,60})\(\s*$/u.exec(line);
        if (hit && safePiece(hit[2])) (hit[1] === "-" ? removed : added).add(hit[2]);
      }
      for (const val of removed) if (!added.has(val) && changes.length < 3) changes.push(`${path.basename(name)} 的差异删除了 ${val} 调用行`);
    }
    const body = `Git 提交 ${oid.slice(0, 12)} 改动了 ${names.join("、")}${changes.length ? `；${changes.join("；")}` : ""}。`;
    return { oid, files, body, excerpt: oid.slice(0, 12) };
  } catch { return; }
}
