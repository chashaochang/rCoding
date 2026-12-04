import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { removeRetiredBundledCodexSkills } from "./retired-codex-skills.js";

const linkType = process.platform === "win32" ? "junction" : "dir";

async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-retired-skill-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const homePath = path.join(root, "provider");
  const skillsPath = path.join(homePath, "skills");
  const sourceDirectory = path.join(root, "runtime-skills");
  const source = path.join(sourceDirectory, "houhoukang-search");
  const target = path.join(skillsPath, "houhoukang-search");
  await fs.mkdir(skillsPath, { recursive: true });
  await fs.mkdir(source, { recursive: true });
  await fs.writeFile(path.join(source, "SKILL.md"), "original");
  return { root, homePath, skillsPath, sourceDirectory, source, target };
}

for (const dangling of [false, true]) {
  test(`撤下${dangling ? "失效" : "有效"}受管链接，重复清理不恢复技能`, async (t) => {
    const f = await fixture(t);
    await fs.symlink(f.source, f.target, linkType);
    if (dangling) await fs.rm(f.source, { recursive: true });
    await removeRetiredBundledCodexSkills(f.homePath, f.sourceDirectory);
    await removeRetiredBundledCodexSkills(f.homePath, f.sourceDirectory);
    await assert.rejects(fs.lstat(f.target), { code: "ENOENT" });
    if (!dangling) assert.equal(await fs.readFile(path.join(f.source, "SKILL.md"), "utf8"), "original");
  });
}

test("保留用户同名目录及其他技能", async (t) => {
  const f = await fixture(t);
  await fs.mkdir(f.target);
  await fs.writeFile(path.join(f.target, "SKILL.md"), "personal");
  await fs.mkdir(path.join(f.skillsPath, "another-skill"));
  await removeRetiredBundledCodexSkills(f.homePath, f.sourceDirectory);
  assert.equal(await fs.readFile(path.join(f.target, "SKILL.md"), "utf8"), "personal");
  assert.deepEqual((await fs.readdir(f.skillsPath)).sort(), ["another-skill", "houhoukang-search"]);
});

test("保留用户自装链接，即使链接已经失效", async (t) => {
  const f = await fixture(t);
  const custom = path.join(f.root, "missing-personal-skill");
  await fs.symlink(custom, f.target, linkType);
  await removeRetiredBundledCodexSkills(f.homePath, f.sourceDirectory);
  assert.equal(path.resolve(await fs.readlink(f.target)), path.resolve(custom));
});

test("不通过 skills 根链接清理外部目录", async (t) => {
  const f = await fixture(t);
  await fs.rmdir(f.skillsPath);
  const external = path.join(f.root, "shared-skills");
  await fs.mkdir(external);
  await fs.symlink(f.source, path.join(external, "houhoukang-search"), linkType);
  await fs.symlink(external, f.skillsPath, linkType);
  await removeRetiredBundledCodexSkills(f.homePath, f.sourceDirectory);
  assert.equal((await fs.lstat(f.target)).isSymbolicLink(), true);
});

test("新用户不创建 skills 目录或重新安装旧技能", async (t) => {
  const f = await fixture(t);
  await fs.rmdir(f.skillsPath);
  await removeRetiredBundledCodexSkills(f.homePath, f.sourceDirectory);
  await assert.rejects(fs.lstat(f.skillsPath), { code: "ENOENT" });
});
