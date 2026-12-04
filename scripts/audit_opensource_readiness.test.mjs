import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { auditOpensourceReadiness } from "./audit_opensource_readiness.mjs";

async function createMinimalValidRepo(rootDir) {
  const dirs = [
    "services/gateway/src",
    "services/relay",
    "apps/desktop",
    "plugins/feishu",
  ];
  for (const dir of dirs) {
    await fs.mkdir(path.join(rootDir, dir), { recursive: true });
  }

  const agplHeader = "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3, 19 November 2007\n";
  await fs.writeFile(path.join(rootDir, "LICENSE"), agplHeader);
  await fs.writeFile(path.join(rootDir, "services/gateway/LICENSE"), agplHeader);
  await fs.writeFile(path.join(rootDir, "plugins/feishu/LICENSE"), agplHeader);
  for (const doc of [
    "agents-dev.md",
    "THIRD_PARTY_NOTICES.md",
    "CONTRIBUTING.md",
    "SECURITY.md",
    "CODE_OF_CONDUCT.md",
    "README.md",
    "README.en.md",
  ]) {
    await fs.writeFile(path.join(rootDir, doc), `# ${doc}\n`);
  }

  for (const pkgPath of [
    "services/gateway/package.json",
    "services/relay/package.json",
    "apps/desktop/package.json",
    "plugins/feishu/package.json",
  ]) {
    await fs.writeFile(
      path.join(rootDir, pkgPath),
      JSON.stringify({ name: "pkg", version: "1.0.0", license: "AGPL-3.0-only" }),
    );
  }
}

test("合规仓库在 repo 与 export 模式均通过审计", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-oss-pass-"));
  try {
    await createMinimalValidRepo(tmpDir);
    await fs.writeFile(
      path.join(tmpDir, "services/gateway/src/app.ts"),
      'export const appId = "com.liuwei.remote_vibecoding_mobile";\n',
    );

    const repoResult = await auditOpensourceReadiness({ rootDir: tmpDir, mode: "repo" });
    assert.equal(repoResult.ok, true, repoResult.errors.join("\n"));

    const exportResult = await auditOpensourceReadiness({ rootDir: tmpDir, mode: "export" });
    assert.equal(exportResult.ok, true, exportResult.errors.join("\n"));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("缺失 AGPL-3.0 协议文本或子包未声明 AGPL-3.0-only 时拦截", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-oss-lic-"));
  try {
    await createMinimalValidRepo(tmpDir);
    await fs.writeFile(path.join(tmpDir, "LICENSE"), "MIT License\n");
    await fs.writeFile(
      path.join(tmpDir, "apps/desktop/package.json"),
      JSON.stringify({ name: "desktop", version: "1.0.0", license: "MIT" }),
    );

    const result = await auditOpensourceReadiness({ rootDir: tmpDir, mode: "repo" });
    assert.equal(result.ok, false);
    assert.equal(result.errors.some((e) => e.includes("AGPL-3.0")), true);
    assert.equal(result.errors.some((e) => e.includes("apps/desktop/package.json")), true);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("命中 GSAP 产物、高危密钥或外置私有规则时拦截", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-oss-leak-"));
  try {
    await createMinimalValidRepo(tmpDir);
    await fs.mkdir(path.join(tmpDir, "apps/website/vendor"), { recursive: true });
    await fs.writeFile(path.join(tmpDir, "apps/website/vendor/gsap.min.js"), "// gsap\n");
    await fs.writeFile(
      path.join(tmpDir, "services/gateway/src/bad.ts"),
      `const host = "203.0.113.42";\nconst t = "npm_${"AbCdEfGhIjKlMnOpQrStUvWx"}";\n`,
    );
    const privateRulesPath = path.join(tmpDir, "private-rules.json");
    await fs.writeFile(
      privateRulesPath,
      JSON.stringify({
        patterns: [{ label: "自定义内网主机", pattern: "203\\.0\\.113\\.42" }],
      }),
    );

    const result = await auditOpensourceReadiness({
      rootDir: tmpDir,
      mode: "repo",
      privatePatternsFile: privateRulesPath,
    });
    assert.equal(result.ok, false);
    assert.equal(result.errors.some((e) => e.includes("gsap.min.js")), true);
    assert.equal(result.errors.some((e) => e.includes("自定义内网主机")), true);
    assert.equal(result.errors.some((e) => e.includes("npm Token")), true);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("export 模式拦截残留的内部过程文档而 repo 模式跳过保留", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-oss-export-"));
  try {
    await createMinimalValidRepo(tmpDir);
    await fs.writeFile(path.join(tmpDir, "process_log.md"), "internal log entry\n");
    await fs.mkdir(path.join(tmpDir, "docs/plans"), { recursive: true });
    await fs.writeFile(path.join(tmpDir, "docs/plans/plan.md"), "# plan\n");

    const repoResult = await auditOpensourceReadiness({ rootDir: tmpDir, mode: "repo" });
    assert.equal(repoResult.ok, true, repoResult.errors.join("\n"));

    const exportResult = await auditOpensourceReadiness({ rootDir: tmpDir, mode: "export" });
    assert.equal(exportResult.ok, false);
    assert.equal(exportResult.errors.some((e) => e.includes("process_log.md")), true);
    assert.equal(exportResult.errors.some((e) => e.includes("docs/plans")), true);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("当前仓库执行 repo 模式开源审计通过", async () => {
  const repoRoot = path.resolve(import.meta.dirname, "..");
  const result = await auditOpensourceReadiness({ rootDir: repoRoot, mode: "repo" });
  assert.equal(result.ok, true, result.errors.join("\n"));
});
