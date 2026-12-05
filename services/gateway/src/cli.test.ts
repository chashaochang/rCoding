import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

test("help 展示 service update 自更新命令", async () => {
  const result = await execFileAsync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "help"],
  );

  assert.match(result.stdout, /service update\s+Update Gateway and refresh the background service/);
});

test("restart-handoff 仅作为内部重启动作", () => {
  const source = readFileSync(new URL("./cli.ts", import.meta.url), "utf8");
  assert.match(source, /action === "restart-handoff"/);
  assert.match(source, /await new Promise[\s\S]*?1000/);
  const help = source.match(/function printHelp\(\)[\s\S]*?\n\}/)?.[0] || "";
  assert.doesNotMatch(help, /restart-handoff/);
});

test("service update 被 CLI 接受且源码目录拒绝自更新", async () => {
  await assert.rejects(
    () =>
      execFileAsync(
        process.execPath,
        ["--import", "tsx", "src/cli.ts", "service", "update"],
      ),
    (error: unknown) => {
      const stderr = String(
        error && typeof error === "object" && "stderr" in error
          ? (error as { stderr?: unknown }).stderr
          : error,
      );
      assert.match(stderr, /self-update requires a global npm installation/);
      assert.doesNotMatch(stderr, /only supports/);
      return true;
    },
  );
});

test("setup 不再把 Gateway 版本写入用户 env", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "rcoding-gateway-"));
  const homeDirectory = path.join(tempRoot, "home");
  const configDir = path.join(tempRoot, "config");
  const dataDir = path.join(tempRoot, "data");

  try {
    const result = await execFileAsync(process.execPath, ["--import", "tsx", "src/cli.ts", "setup"], {
      env: {
        ...process.env,
        HOME: homeDirectory,
        CODEX_HOME: "",
        CLAUDE_HOME: "",
        RCODING_GATEWAY_CONFIG_DIR: configDir,
        RCODING_GATEWAY_DATA_DIR: dataDir,
      },
    });

    const envContent = await readFile(path.join(configDir, "gateway.env"), "utf8");
    assert.match(envContent, /^GATEWAY_HOST=0\.0\.0\.0$/m);
    assert.match(envContent, /^GATEWAY_APP_RELEASE_DIR=/m);
    assert.match(envContent, /^GATEWAY_UPDATE_MANIFEST_FILE=/m);
    assert.match(envContent, /^CODEX_HOME=\/.+\/\.codex$/m);
    assert.match(envContent, /^CLAUDE_HOME=\/.+\/\.claude$/m);
    assert.match(envContent, /^GATEWAY_AUTH_USERNAME=rcoding-[0-9a-f]{10}$/m);
    assert.match(envContent, /^GATEWAY_RELAY_URL=wss:\/\/relay\.rcodex\.org\/relay\/gateway$/m);
    assert.match(envContent, /^GATEWAY_RELAY_GATEWAY_ID=$/m);
    assert.match(envContent, /^GATEWAY_RELAY_GATEWAY_TOKEN=$/m);
    assert.match(envContent, /^GATEWAY_RELAY_PUBLIC_BASE_URL=$/m);
    assert.doesNotMatch(envContent, /^GATEWAY_AUTH_USERNAME=admin$/m);
    assert.equal((await stat(path.join(homeDirectory, ".codex"))).isDirectory(), true);
    assert.equal((await stat(path.join(homeDirectory, ".claude"))).isDirectory(), true);
    assert.doesNotMatch(envContent, /^CODEX_COMMAND=/m);
    assert.doesNotMatch(envContent, /^GATEWAY_VERSION=/m);
    assert.match(result.stdout, /rCoding Gateway config is ready/);
    assert.doesNotMatch(result.stdout, /[\u4e00-\u9fff]/);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("setup 创建 gateway.env 指定的自定义运行目录", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "rcoding-gateway-runtime-home-"));
  const homeDirectory = path.join(tempRoot, "home");
  const configDir = path.join(tempRoot, "config");
  const dataDir = path.join(tempRoot, "data");
  const envPath = path.join(configDir, "gateway.env");
  const claudeHome = path.join(tempRoot, "custom-claude");

  try {
    await mkdir(configDir, { recursive: true });
    await writeFile(
      envPath,
      [
        "CODEX_HOME=runtime/codex",
        `CLAUDE_HOME=${claudeHome}`,
        "",
      ].join("\n"),
      "utf8",
    );

    await execFileAsync(process.execPath, ["--import", "tsx", "src/cli.ts", "setup"], {
      env: {
        ...process.env,
        HOME: homeDirectory,
        CODEX_HOME: "",
        CLAUDE_HOME: "",
        RCODING_GATEWAY_CONFIG_DIR: configDir,
        RCODING_GATEWAY_DATA_DIR: dataDir,
      },
    });

    assert.equal(
      (await stat(path.join(homeDirectory, "runtime", "codex"))).isDirectory(),
      true,
    );
    assert.equal((await stat(claudeHome)).isDirectory(), true);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("config 输出生效配置并隐藏认证密钥", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "rcoding-gateway-config-"));
  const configDir = path.join(tempRoot, "config");
  const dataDir = path.join(tempRoot, "data");
  const releaseDir = path.join(tempRoot, "releases");
  const envPath = path.join(configDir, "gateway.env");

  try {
    await mkdir(configDir, { recursive: true });
    await writeFile(
      envPath,
      [
        "GATEWAY_HOST=127.0.0.1",
        "GATEWAY_PORT=9876",
        "GATEWAY_NAME=test-gateway",
        `GATEWAY_DATA_DIR=${dataDir}`,
        `GATEWAY_APP_RELEASE_DIR=${releaseDir}`,
        "GATEWAY_ALLOWED_PATHS=/workspace/a /workspace/b",
        "GATEWAY_AUTH_USERNAME=operator",
        "GATEWAY_AUTH_PASSWORD=test-password-must-stay-hidden",
        "GATEWAY_AUTH_TOKEN=test-token-must-stay-hidden",
        "GATEWAY_RELAY_URL=wss://relay.example.test/relay/gateway",
        "GATEWAY_RELAY_GATEWAY_ID=gw-1234567890abcdef",
        "GATEWAY_RELAY_GATEWAY_TOKEN=relay-token-must-stay-hidden",
        "GATEWAY_RELAY_PUBLIC_BASE_URL=https://relay.example.test/gw-1234567890abcdef",
        "GATEWAY_UPDATE_MANIFEST_URL=https://manifest-user:manifest-password@example.test/version.json?token=manifest-token",
        "CODEX_DEFAULT_ARGS=exec --api-key codex-api-key --token=codex-token",
        "CODEX_APP_SERVER_PORT=9988",
        "GATEWAY_ENABLE_CLAUDE_CODE=true",
        "CLAUDE_AUTO_APPROVE=true",
        "",
      ].join("\n"),
      "utf8",
    );

    const result = await execFileAsync(process.execPath, ["--import", "tsx", "src/cli.ts", "config"], {
      env: {
        ...process.env,
        RCODING_GATEWAY_CONFIG_DIR: configDir,
        RCODING_GATEWAY_DATA_DIR: dataDir,
        GATEWAY_HOST: "",
        GATEWAY_PORT: "",
        GATEWAY_NAME: "",
        GATEWAY_DATA_DIR: "",
        GATEWAY_APP_RELEASE_DIR: "",
        GATEWAY_ALLOWED_PATHS: "",
        GATEWAY_AUTH_USERNAME: "",
        GATEWAY_AUTH_PASSWORD: "",
        GATEWAY_AUTH_TOKEN: "",
        GATEWAY_RELAY_URL: "",
        GATEWAY_RELAY_GATEWAY_ID: "",
        GATEWAY_RELAY_GATEWAY_TOKEN: "",
        GATEWAY_RELAY_PUBLIC_BASE_URL: "",
        GATEWAY_UPDATE_MANIFEST_URL: "",
        CODEX_DEFAULT_ARGS: "",
        CODEX_APP_SERVER_PORT: "",
        GATEWAY_ENABLE_CLAUDE_CODE: "",
        CLAUDE_AUTO_APPROVE: "",
      },
    });

    assert.match(result.stdout, /Effective configuration/);
    assert.match(result.stdout, /Listen:\s+127\.0\.0\.1:9876/);
    assert.match(result.stdout, /Name:\s+test-gateway/);
    assert.match(result.stdout, new RegExp(`Data directory:\\s+${escapeRegExp(dataDir)}`));
    assert.match(result.stdout, /Allowed roots:\s+\/workspace\/a, \/workspace\/b/);
    assert.match(result.stdout, /App Server port:\s+9988/);
    assert.match(result.stdout, /Enabled:\s+true/);
    assert.match(result.stdout, /Auto approve:\s+true/);
    assert.match(result.stdout, /Username:\s+operator/);
    assert.match(result.stdout, /Password:\s+configured \(value hidden\)/);
    assert.match(result.stdout, /Token:\s+configured \(value hidden\)/);
    assert.match(result.stdout, /Relay[\s\S]*Configured:\s+true/);
    assert.match(result.stdout, /URL:\s+wss:\/\/relay\.example\.test\/relay\/gateway/);
    assert.match(result.stdout, /Gateway ID:\s+gw-1234567890abcdef/);
    assert.match(result.stdout, /Default arguments:\s+exec --api-key \[hidden\] --token=\[hidden\]/);
    assert.match(result.stdout, /Update source:\s+https:\/\/hidden:hidden@example\.test\/version\.json\?token=hidden/);
    assert.match(result.stdout, new RegExp(`File:\\s+${escapeRegExp(envPath)}`));
    assert.match(result.stdout, /Status:\s+loaded/);
    assert.doesNotMatch(result.stdout, /test-password-must-stay-hidden/);
    assert.doesNotMatch(result.stdout, /test-token-must-stay-hidden/);
    assert.doesNotMatch(result.stdout, /relay-token-must-stay-hidden/);
    assert.doesNotMatch(result.stdout, /manifest-password|manifest-token|codex-api-key|codex-token/);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("Linux service install 生成无引号绝对 WorkingDirectory", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "rcoding-gateway-systemd-"));

  const homeDirectory = path.join(tempRoot, "home");
  const configDir = path.join(tempRoot, "config");
  const dataDir = path.join(tempRoot, "data");
  const fakeBin = path.join(tempRoot, "bin");
  const fakeSystemctl = path.join(fakeBin, "systemctl");

  try {
    await mkdir(homeDirectory, { recursive: true });
    await mkdir(fakeBin, { recursive: true });
    await writeFile(fakeSystemctl, "#!/bin/sh\nexit 0\n", "utf8");
    await chmod(fakeSystemctl, 0o755);

    await execFileAsync(
      process.execPath,
      ["--import", "tsx", "src/cli.ts", "service", "install"],
      {
        env: {
          ...process.env,
          HOME: homeDirectory,
          PATH: `${fakeBin}:${process.env.PATH ?? ""}`,
          RCODING_GATEWAY_CONFIG_DIR: configDir,
          RCODING_GATEWAY_DATA_DIR: dataDir,
        },
      },
    );

    const unitPath = path.join(
      homeDirectory,
      ".config",
      "systemd",
      "user",
      "rcodex-gateway.service",
    );
    const unit = await readFile(unitPath, "utf8");
    assert.match(
      unit,
      new RegExp(`^WorkingDirectory=${escapeRegExp(homeDirectory)}$`, "m"),
    );
    assert.doesNotMatch(
      unit,
      new RegExp(`^WorkingDirectory="${escapeRegExp(homeDirectory)}"$`, "m"),
    );
    assert.match(unit, /^ExecStart="[^"]+" "[^"]+" service run$/m);
    assert.match(unit, /^Environment="PATH=[^"]+"$/m);
    assert.match(
      unit,
      new RegExp(
        `^Environment="RCODING_GATEWAY_ENV=${escapeRegExp(path.join(configDir, "gateway.env"))}"$`,
        "m",
      ),
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
