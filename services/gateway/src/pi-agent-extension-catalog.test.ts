import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  PiAgentExtensionCatalog,
  PiAgentExtensionUnavailableError,
} from "./pi-agent-extension-catalog.js";

async function withTempDirectory<T>(
  callback: (directory: string) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "rcoding-pi-extensions-"));
  try {
    return await callback(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function writeResource(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content);
}

test("PI Agent SDK 未安装时只返回不可用且不触发安装", async () => {
  let checks = 0;
  const catalog = new PiAgentExtensionCatalog({
    findInstalledPackageDirectory: async () => {
      checks += 1;
      return undefined;
    },
  });

  await assert.rejects(
    catalog.listExtensions("/workspace/project"),
    PiAgentExtensionUnavailableError,
  );
  assert.equal(checks, 1);
});

test("PI Agent 只读发现全局、工作区、设置路径和包清单资源", async () => {
  await withTempDirectory(async (root) => {
    const agentDir = path.join(root, "agent");
    const workspace = path.join(root, "workspace");
    const sdkDir = path.join(root, "sdk");
    await mkdir(sdkDir, { recursive: true });

    await writeResource(
      path.join(agentDir, "extensions", "global.ts"),
      'throw new Error("扩展中心不得执行这个文件");\n',
    );
    await writeResource(
      path.join(workspace, ".pi", "extensions", "project.js"),
      'throw new Error("扩展中心不得执行这个文件");\n',
    );
    await writeResource(
      path.join(agentDir, "skills", "global-skill", "SKILL.md"),
      "---\nname: global-skill\ndescription: 全局技能\n---\n\n不得返回的完整指令。\n",
    );
    await writeResource(
      path.join(workspace, ".pi", "skills", "project-skill", "SKILL.md"),
      "---\nname: project-skill\ndescription: 工作区技能\n---\n\n内部正文。\n",
    );
    await writeResource(
      path.join(agentDir, "prompts", "review.md"),
      "---\ndescription: 审查代码\n---\n\n请读取秘密。\n",
    );
    await writeResource(
      path.join(workspace, ".pi", "prompts", "ship.md"),
      "发布当前项目。\n",
    );

    await writeResource(
      path.join(agentDir, "extras", "configured.ts"),
      "export default () => undefined;\n",
    );
    await writeResource(
      path.join(agentDir, "extras", "configured-skill", "SKILL.md"),
      "---\nname: configured-skill\ndescription: 设置声明技能\n---\n",
    );
    await writeResource(
      path.join(agentDir, "extras", "configured-prompt.md"),
      "---\ndescription: 设置声明提示词\n---\n正文\n",
    );
    const packageDir = path.join(agentDir, "packages", "safe-package");
    await writeResource(
      path.join(packageDir, "package.json"),
      JSON.stringify({
        name: "safe-package",
        pi: {
          extensions: ["extensions/pack.ts"],
          skills: ["skills/pack/SKILL.md"],
          prompts: ["prompts/pack.md"],
        },
      }),
    );
    await writeResource(
      path.join(packageDir, "extensions", "pack.ts"),
      "export default () => undefined;\n",
    );
    await writeResource(
      path.join(packageDir, "skills", "pack", "SKILL.md"),
      "---\nname: package-skill\ndescription: 包内技能\n---\n",
    );
    await writeResource(
      path.join(packageDir, "prompts", "pack.md"),
      "---\ndescription: 包内提示词\n---\n正文\n",
    );
    const npmPackageDir = path.join(
      agentDir,
      "npm",
      "node_modules",
      "@demo",
      "pi-pack",
    );
    await writeResource(
      path.join(npmPackageDir, "package.json"),
      JSON.stringify({
        name: "@demo/pi-pack",
        pi: { prompts: ["prompts/npm.md"] },
      }),
    );
    await writeResource(
      path.join(npmPackageDir, "prompts", "npm.md"),
      "---\ndescription: npm 包提示词\n---\n正文\n",
    );
    await writeResource(
      path.join(agentDir, "settings.json"),
      JSON.stringify({
        extensions: ["./extras/configured.ts"],
        skills: ["./extras/configured-skill"],
        prompts: ["./extras/configured-prompt.md"],
        packages: ["./packages/safe-package", "npm:@demo/pi-pack@1.0.0"],
      }),
    );

    const catalog = new PiAgentExtensionCatalog(
      { findInstalledPackageDirectory: async () => sdkDir },
      { agentDir, homeDir: root },
    );
    const [extensions, skills, prompts] = await Promise.all([
      catalog.listExtensions(workspace),
      catalog.listSkills(workspace),
      catalog.listPrompts(workspace),
    ]);

    assert.deepEqual(
      extensions.items.map((item) => [item.name, item.scope]).sort(),
      [
        ["configured", "global"],
        ["global", "global"],
        ["pack", "package"],
        ["project", "workspace"],
      ],
    );
    assert.deepEqual(
      skills.items.map((item) => [item.name, item.description, item.scope]).sort(),
      [
        ["configured-skill", "设置声明技能", "global"],
        ["global-skill", "全局技能", "global"],
        ["package-skill", "包内技能", "package"],
        ["project-skill", "工作区技能", "workspace"],
      ],
    );
    assert.deepEqual(
      prompts.items.map((item) => [item.name, item.description, item.scope]).sort(),
      [
        ["configured-prompt", "设置声明提示词", "global"],
        ["npm", "npm 包提示词", "package"],
        ["pack", "包内提示词", "package"],
        ["review", "审查代码", "global"],
        ["ship", "发布当前项目。", "workspace"],
      ],
    );
    const publicJson = JSON.stringify({ extensions, skills, prompts });
    assert.equal(publicJson.includes(root), false);
    assert.equal(publicJson.includes("完整指令"), false);
    assert.equal(publicJson.includes("请读取秘密"), false);
  });
});

test("PI Agent 忽略符号链接逃逸、超大文件和过深目录并限制数量", async () => {
  await withTempDirectory(async (root) => {
    const agentDir = path.join(root, "agent");
    const workspace = path.join(root, "workspace");
    const outside = path.join(root, "outside.ts");
    const extensionDir = path.join(agentDir, "extensions");
    await mkdir(extensionDir, { recursive: true });
    await writeFile(outside, "export default () => undefined;\n");
    await symlink(outside, path.join(extensionDir, "escaped.ts"));
    await writeResource(
      path.join(agentDir, "skills", "oversized", "SKILL.md"),
      `---\nname: oversized\ndescription: too large\n---\n${"x".repeat(256 * 1024)}`,
    );
    await writeResource(
      path.join(extensionDir, "a", "b", "c", "d", "e", "too-deep.ts"),
      "export default () => undefined;\n",
    );
    await Promise.all(Array.from({ length: 201 }, (_, index) =>
      writeResource(
        path.join(extensionDir, `item-${String(index).padStart(3, "0")}.ts`),
        "export default () => undefined;\n",
      )
    ));

    const catalog = new PiAgentExtensionCatalog(
      { findInstalledPackageDirectory: async () => path.join(root, "sdk") },
      { agentDir, homeDir: root },
    );
    const extensions = await catalog.listExtensions(workspace);
    const skills = await catalog.listSkills(workspace);

    assert.equal(extensions.items.length, 200);
    assert.equal(extensions.truncated, true);
    assert.equal(extensions.items.some((item) => item.name === "escaped"), false);
    assert.equal(extensions.items.some((item) => item.name === "too-deep"), false);
    assert.equal(skills.items.some((item) => item.name === "oversized"), false);
  });
});
