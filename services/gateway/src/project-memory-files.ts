import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { safePiece } from "./project-memory-choice.js";

const KB = 1024;
const FILES = ["AGENTS.md", "package.json", "services/gateway/package.json", "deploy/version/version.json",
  "scripts/release_android_app.sh", "scripts/release_ios_app.sh", "scripts/build_android_apk.sh"] as const;
const allowed = (p: string) => FILES.some(x => x === p);
export function selectedFiles(text: string): string[] {
  if (text.length > 2000) return [];
  const tokens = text.match(/[\w./-]+/gu) ?? [];
  return [...new Set(tokens.map(token => FILES.find(p => p.toLowerCase() === token.toLowerCase())).filter((p): p is typeof FILES[number] => !!p))].slice(0, 2);
}
/** 单文件至多 64 KiB，只读白名单的普通文件；根与中间路径均不跟随链接。 */
async function readFile(root: string, relative: string): Promise<{ text: string; digest: string } | undefined> {
  if (!allowed(relative) || !path.isAbsolute(root)) return;
  const absolute = path.join(root, relative);
  try {
    if (await fs.realpath(absolute) !== absolute || await fs.realpath(root) !== path.resolve(root)) return;
    const handle = await fs.open(absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 64 * KB || !stat.size) return;
      const named = await fs.stat(absolute);
      if (await fs.realpath(absolute) !== absolute || stat.ino !== named.ino || stat.dev !== named.dev) return;
      const buffer = Buffer.alloc(stat.size + 1);
      let count = 0;
      while (count < buffer.length) {
        const { bytesRead } = await handle.read(buffer, count, buffer.length - count, count);
        if (!bytesRead) break;
        count += bytesRead;
      }
      if (count !== stat.size) return;
      const bytes = buffer.subarray(0, count);
      return { text: bytes.toString("utf8"), digest: createHash("sha256").update(bytes).digest("hex") };
    } finally { await handle.close(); }
  } catch { return; }
}
export async function fileStillCurrent(root: string, relative: string, digest?: string): Promise<boolean> {
  return !!digest && (await readFile(root, relative))?.digest === digest;
}
export async function currentFileDigest(root: string, relative: string) { return (await readFile(root, relative))?.digest; }
export function extractFileRule(relative: string, topic: string, file: { text: string; digest: string }) {
  if (!allowed(relative) || Buffer.byteLength(file.text) > 64 * KB) return;
  let fact = "";
  if (relative === "AGENTS.md") {
    // 只选一条完整规范。去掉代码块和部署/账户等私密章节，不提交整个项目说明。
    let fenced = false, skip = false;
    const rules: string[] = [];
    for (const line of file.text.split(/\r?\n/u)) {
      if (/^\s*(?:```|~~~)/u.test(line)) { fenced = !fenced; continue; }
      if (fenced) continue;
      if (/^#{1,6}\s/u.test(line)) { skip = /远程|服务器|账号|凭据|签名|故障|secret|credential/iu.test(line); continue; }
      if (skip || !/^[-*] /u.test(line)) continue;
      const rule = line.slice(2).trim();
      if (safePiece(rule, 210) && /默认|必须|优先|不要|只[允支呈]|全程|始终|\b(?:always|must|never|default)\b/iu.test(rule)) rules.push(rule);
    }
    const words = topic.toLowerCase().match(/[a-z]{2,}|[\p{Script=Han}]{2}/gu) ?? [];
    const ranked = rules.map(rule => ({ rule, score: words.filter(w => rule.toLowerCase().includes(w)).length })).sort((a,b) => b.score - a.score);
    if (ranked.length && (ranked[0]!.score > 0 || /(?:开发|项目)(?:规范|规则|约定)|guidelines|conventions/iu.test(topic))) fact = ranked[0]!.rule;
  } else if (relative.endsWith("package.json") || relative.endsWith("version.json")) {
    try {
      const json = JSON.parse(file.text);
      if (relative.endsWith("package.json")) {
        const names = ["test", "typecheck", "lint", "build"].filter(k => typeof json?.scripts?.[k] === "string");
        if (names.length) fact = `定义了可用的 npm 脚本：${names.join("、")}。`;
      } else if (typeof json.gateway?.latestVersion === "string" && /^\d+\.\d+\.\d+$/u.test(json.gateway.latestVersion)) {
        fact = `清单中的 Gateway 稳定版本字段为 ${json.gateway.latestVersion}。`;
      }
    } catch { return; }
  } else {
    const clean = file.text.split(/\r?\n/u).filter(l => !l.trimStart().startsWith("#"));
    const flags = ["--target-platform android-arm64", "--restart-gateway", "--build-number", "--build-name"]
      .filter(flag => clean.some(l => l.includes(flag)));
    if (flags.length) fact = `发布脚本中包含参数 ${flags.join("、")}。`;
  }
  if (fact) return { body: `${relative}：${fact}`, excerpt: fact, ref: relative, digest: file.digest };
  return undefined;
}
export async function fileRule(root: string, relative: string, topic: string) {
  const file = await readFile(root, relative);
  return file && extractFileRule(relative, topic, file);
}
