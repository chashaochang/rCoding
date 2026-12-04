import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);
const auditScript = path.join(
  repositoryRoot,
  "scripts",
  "check_codex_app_server_protocol.sh",
);

function methodSchema(methods: string[]): string {
  return JSON.stringify({
    definitions: {
      ClientRequest: {
        oneOf: methods.map((method) => ({
          properties: { method: { const: method } },
        })),
      },
    },
  });
}

test("Codex app-server 协议审计输出新增、删除和变化文件", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcoding-protocol-audit-"));
  const baseline = path.join(root, "baseline");
  const target = path.join(root, "target");
  const report = path.join(root, "report.md");

  try {
    await mkdir(path.join(baseline, "v2"), { recursive: true });
    await mkdir(path.join(target, "v2"), { recursive: true });
    await writeFile(
      path.join(baseline, "v2", "protocol.json"),
      methodSchema(["thread/list", "legacy/remove"]),
      "utf8",
    );
    await writeFile(
      path.join(target, "v2", "protocol.json"),
      methodSchema(["thread/list", "threadSection/list"]),
      "utf8",
    );
    await chmod(auditScript, 0o755);

    const result = await execFileAsync(auditScript, [
      "--baseline",
      "0.145.0",
      "--target",
      "0.147.0",
      "--report",
      report,
      "--baseline-schema-dir",
      baseline,
      "--target-schema-dir",
      target,
    ]);
    const source = await readFile(report, "utf8");

    assert.match(result.stdout, /added=1, removed=1, changedFiles=1/);
    assert.match(source, /`threadSection\/list`/);
    assert.match(source, /`legacy\/remove`/);
    assert.match(source, /`v2\/protocol\.json`/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Codex app-server 协议审计对相同 Schema 报告无差异", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcoding-protocol-same-"));
  const baseline = path.join(root, "baseline");
  const target = path.join(root, "target");
  const report = path.join(root, "report.md");

  try {
    await mkdir(baseline, { recursive: true });
    await mkdir(target, { recursive: true });
    const schema = methodSchema(["thread/list"]);
    await writeFile(path.join(baseline, "protocol.json"), schema, "utf8");
    await writeFile(path.join(target, "protocol.json"), schema, "utf8");

    const result = await execFileAsync("bash", [auditScript,
      "--baseline", "0.147.0",
      "--target", "0.147.0",
      "--report", report,
      "--baseline-schema-dir", baseline,
      "--target-schema-dir", target,
    ]);
    const source = await readFile(report, "utf8");

    assert.match(result.stdout, /added=0, removed=0, changedFiles=0/);
    assert.match(source, /## 新增方法\n\n- 无/);
    assert.match(source, /## 删除方法\n\n- 无/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
