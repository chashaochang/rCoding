import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DESKTOP_ROOT = fileURLToPath(new URL("../", import.meta.url));

const FORBIDDEN_PATTERNS = [
  ["启用 Node 集成", /nodeIntegration\s*:\s*true/],
  ["关闭 Web 安全", /webSecurity\s*:\s*false/],
  ["允许运行不安全内容", /allowRunningInsecureContent\s*:\s*true/],
  ["放行证书错误", /callback\s*\(\s*true\s*\)/],
];

const RENDERER_FORBIDDEN_PATTERNS = [
  ["renderer 使用 require", /\brequire\s*\(/],
  ["renderer 读取环境变量", /\bprocess\.env\b/],
  ["renderer 引用 child_process", /\bchild_process\b/],
  ["renderer 引用文件系统", /(?:node:)?fs(?:\/promises)?["']/],
];

const RESTRICTED_RENDERERS = new Set([
  path.join("src", "setup", "setup.js"),
  path.join("src", "menu", "menu.js"),
  path.join("src", "titlebar", "titlebar.js"),
]);

async function listJavaScriptFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listJavaScriptFiles(target));
    } else if (entry.isFile() && /\.(?:cjs|js)$/.test(entry.name)) {
      files.push(target);
    }
  }
  return files.sort();
}

export async function runSourceChecks(options = {}) {
  const desktopRoot = options.desktopRoot || DESKTOP_ROOT;
  const sourceRoot = path.join(desktopRoot, "src");
  const files = await listJavaScriptFiles(sourceRoot);
  const violations = [];

  for (const file of files) {
    const relativePath = path.relative(desktopRoot, file);
    const syntax = spawnSync(process.execPath, ["--check", file], {
      encoding: "utf8",
    });
    if (syntax.status !== 0) {
      violations.push(`${relativePath}: JavaScript 语法检查失败`);
      continue;
    }

    const source = await readFile(file, "utf8");
    for (const [name, pattern] of FORBIDDEN_PATTERNS) {
      if (pattern.test(source)) violations.push(`${relativePath}: ${name}`);
    }
    if (RESTRICTED_RENDERERS.has(relativePath)) {
      for (const [name, pattern] of RENDERER_FORBIDDEN_PATTERNS) {
        if (pattern.test(source)) violations.push(`${relativePath}: ${name}`);
      }
    }
  }

  return { checkedFiles: files.length, violations };
}

async function main() {
  const result = await runSourceChecks();
  if (result.violations.length > 0) {
    for (const violation of result.violations) console.error(violation);
    process.exitCode = 1;
    return;
  }
  console.log(`Desktop 源码检查通过：${result.checkedFiles} 个 JavaScript 文件。`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
