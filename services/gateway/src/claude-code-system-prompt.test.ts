import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildClaudeCodeSystemPrompt,
  CLAUDE_CODE_RCODING_APPEND,
} from "./claude-code-system-prompt.js";

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "rcoding-claude-prompt-"));
}

test("Claude Code 系统提示词使用预设并追加中文协作约定", async () => {
  const workspace = await tempDir();
  const prompt = await buildClaudeCodeSystemPrompt(workspace);
  assert.equal(prompt.type, "preset");
  assert.equal(prompt.preset, "claude_code");
  assert.equal(prompt.snapshot, true);
  assert.equal(prompt.append, CLAUDE_CODE_RCODING_APPEND);
});

test("Claude Code 系统提示词从 git 根到工作区补充 AGENTS.md，CLAUDE.md 交给 CLI 加载", async () => {
  const root = await tempDir();
  await fs.mkdir(path.join(root, ".git"));
  await fs.writeFile(path.join(root, "AGENTS.md"), "根目录规则");
  const workspace = path.join(root, "packages", "app");
  await fs.mkdir(workspace, { recursive: true });
  await fs.writeFile(path.join(workspace, "AGENTS.md"), "子目录规则");
  await fs.writeFile(path.join(workspace, "CLAUDE.md"), "CLI 自行加载的规则");

  const prompt = await buildClaudeCodeSystemPrompt(workspace);

  assert.match(prompt.append, /# 项目说明/);
  assert.ok(prompt.append.indexOf("根目录规则") < prompt.append.indexOf("子目录规则"));
  assert.match(prompt.append, /## \.\.\/\.\.\/AGENTS\.md/);
  assert.doesNotMatch(prompt.append, /CLI 自行加载的规则/);
});

test("Claude Code 系统提示词跳过被 CLAUDE.md 软链接指向的 AGENTS.md", async () => {
  const root = await tempDir();
  await fs.mkdir(path.join(root, ".git"));
  await fs.writeFile(path.join(root, "AGENTS.md"), "共享规则");
  await fs.symlink("AGENTS.md", path.join(root, "CLAUDE.md"));

  const prompt = await buildClaudeCodeSystemPrompt(root);

  // CLI 已通过 CLAUDE.md 读到同一份内容，Gateway 不再重复注入。
  assert.equal(prompt.append, CLAUDE_CODE_RCODING_APPEND);
});

test("Claude Code 系统提示词截断过长的项目说明", async () => {
  const workspace = await tempDir();
  await fs.mkdir(path.join(workspace, ".git"));
  await fs.writeFile(path.join(workspace, "AGENTS.md"), "x".repeat(40 * 1024));

  const prompt = await buildClaudeCodeSystemPrompt(workspace);

  assert.match(prompt.append, /文件过长，已截断/);
  assert.ok(prompt.append.length < 40 * 1024);
});
