import { copyFile, cp, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compileModelReasoningPolicy, MAX_MODEL_REASONING_POLICY_BYTES } from "../dist/model-reasoning-policy-schema.js";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const gatewayDirectory = path.resolve(scriptDirectory, "..");

// 与运行时共用纯校验器；缺失或无效规则直接让构建失败，禁止漏打策略资源。
const policySource = path.join(gatewayDirectory, "src", "model-reasoning-policy.json");
const policyContent = await readFile(policySource);
if (policyContent.byteLength > MAX_MODEL_REASONING_POLICY_BYTES) throw new Error("model_reasoning_policy_file_too_large");
compileModelReasoningPolicy(JSON.parse(policyContent.toString("utf8")));
await copyFile(policySource, path.join(gatewayDirectory, "dist", "model-reasoning-policy.json"));

// 记忆捕获适配的许可证随运行包保留；源文件缺失即让构建失败。
await cp(path.join(gatewayDirectory, "third-party-notices"), path.join(gatewayDirectory, "dist", "third-party-notices"), { recursive: true });

for (const architecture of ["windows-x64", "windows-arm64"]) {
  const sourcePath = path.join(
    gatewayDirectory,
    "runtime",
    architecture,
    "rcoding-windows-launcher.exe",
  );
  const targetDirectory = path.join(
    gatewayDirectory,
    "dist",
    "windows-launcher",
    architecture,
  );
  await mkdir(targetDirectory, { recursive: true });
  await copyFile(
    sourcePath,
    path.join(targetDirectory, "rcoding-windows-launcher.exe"),
  );
}

// 清理旧版自动安装器，避免增量构建把已移除的模块继续打入 npm。
await rm(path.join(gatewayDirectory, "dist", "bundled-codex-skills.js"), { force: true });

const runtimeSkillsTarget = path.join(gatewayDirectory, "dist", "runtime-skills");
await rm(runtimeSkillsTarget, { recursive: true, force: true });
await cp(
  path.join(gatewayDirectory, "src", "runtime-skills"),
  runtimeSkillsTarget,
  {
    recursive: true,
    // Python 执行缓存不属于技能资源，不能随 npm 分发。
    filter: (source) => path.basename(source) !== "__pycache__" && !/\.py[co]$/.test(source),
  },
);
