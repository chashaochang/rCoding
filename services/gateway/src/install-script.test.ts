import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);
const installerPath = path.join(repositoryRoot, "scripts", "install_gateway.sh");

test("install_gateway.sh 使用 POSIX sh 并固定 Node.js 22 官方版本", async () => {
  await execFileAsync("sh", ["-n", installerPath]);
  const source = await readFile(installerPath, "utf8");

  assert.match(source, /^#!\/bin\/sh$/m);
  assert.match(source, /DEFAULT_NODE_VERSION="22\.23\.1"/);
  assert.match(source, /https:\/\/nodejs\.org\/dist\/v\$\{node_version\}/);
  assert.match(source, /SHASUMS256\.txt/);
  assert.match(source, /gzip is required to install Node\.js/);
  assert.match(source, /Download failed, retrying/);
  assert.doesNotMatch(source, /\bsudo\b|\bapt(?:-get)?\b|\byum\b|\bdnf\b|\bbrew\b/);

  const publishScriptPath = path.join(repositoryRoot, "scripts", "publish_r2_assets.sh");
  const publishPlanPath = path.join(repositoryRoot, "scripts", "publish_r2_assets_plan.mjs");
  if (existsSync(publishScriptPath) && existsSync(publishPlanPath)) {
    const publishSource = await readFile(publishScriptPath, "utf8");
    assert.match(publishSource, /publish_r2_assets_plan\.mjs/);
    assert.match(publishSource, /text\/x-shellscript/);

    const publishPlanSource = await readFile(publishPlanPath, "utf8");
    assert.match(publishPlanSource, /gatewayInstaller/);
    assert.match(publishPlanSource, /"rcoding\/install\.sh"/);
  }
});

test("install_gateway.sh 规范化支持的平台、架构和 Node 主版本", async () => {
  const result = await execFileAsync(
    "sh",
    [
      "-c",
      [
        'RCODING_INSTALLER_SOURCE_ONLY=1 . "$1"',
        'printf "%s\\n" "$(normalize_platform Linux)"',
        'printf "%s\\n" "$(normalize_platform Darwin)"',
        'printf "%s\\n" "$(normalize_arch x86_64)"',
        'printf "%s\\n" "$(normalize_arch aarch64)"',
        'printf "%s\\n" "$(node_major v22.23.1)"',
      ].join("; "),
      "sh",
      installerPath,
    ],
  );

  assert.deepEqual(result.stdout.trim().split("\n"), [
    "linux",
    "darwin",
    "x64",
    "arm64",
    "22",
  ]);
});

test("install_gateway.sh 严格检查官方 Node.js 所需的 glibc 版本", async () => {
  const result = await execFileAsync(
    "sh",
    [
      "-c",
      [
        'RCODING_INSTALLER_SOURCE_ONLY=1 . "$1"',
        'version_at_least "2.28" "2.28"',
        'version_at_least "2.31" "2.28"',
        'if version_at_least "2.17" "2.28"; then exit 9; fi',
      ].join("; "),
      "sh",
      installerPath,
    ],
  );

  assert.equal(result.stderr, "");

  const source = await readFile(installerPath, "utf8");
  assert.match(source, /Automatic Node\.js installation requires glibc 2\.28 or newer/);
  assert.match(source, /ensure_official_node_compatible "\$platform"/);
});

test("install_gateway.sh 在安装前检查 Linux systemd 用户服务", async () => {
  const tempHome = await mkdtemp(path.join(os.tmpdir(), "rcoding-installer-systemd-"));
  const fakeBin = path.join(tempHome, "fake-bin");

  try {
    await mkdir(fakeBin, { recursive: true });
    await writeExecutable(path.join(fakeBin, "systemctl"), "#!/bin/sh\nexit 1\n");

    await assert.rejects(
      () =>
        execFileAsync(
          "sh",
          [
            "-c",
            'RCODING_INSTALLER_SOURCE_ONLY=1 . "$1"; ensure_service_manager linux',
            "sh",
            installerPath,
          ],
          { env: { ...process.env, PATH: `${fakeBin}:/usr/bin:/bin`, USER: "alice" } },
        ),
      (error: unknown) => {
        const stderr = (error as { stderr?: string }).stderr ?? "";
        assert.match(stderr, /systemd user services are not available/);
        assert.match(stderr, /loginctl enable-linger alice/);
        return true;
      },
    );
  } finally {
    await rm(tempHome, { recursive: true, force: true });
  }
});

test("install_gateway.sh PATH 配置重复执行保持单个标记块", async () => {
  const tempHome = await mkdtemp(path.join(os.tmpdir(), "rcoding-installer-profile-"));
  const profilePath = path.join(tempHome, ".profile");

  try {
    await execFileAsync(
      "sh",
      [
        "-c",
        [
          'RCODING_INSTALLER_SOURCE_ONLY=1 . "$1"',
          'ensure_profile_path "$2"',
          'ensure_profile_path "$2"',
        ].join("; "),
        "sh",
        installerPath,
        profilePath,
      ],
      { env: { ...process.env, HOME: tempHome } },
    );

    const profile = await readFile(profilePath, "utf8");
    assert.equal((profile.match(/# >>> rCoding PATH >>>/g) ?? []).length, 1);
    assert.equal((profile.match(/# <<< rCoding PATH <<</g) ?? []).length, 1);
  } finally {
    await rm(tempHome, { recursive: true, force: true });
  }
});

for (const platform of ["Linux", "HarmonyOS"]) {
  test(`install_gateway.sh 在 ${platform} 使用现有 Node 完成用户态 npm 与服务安装`, () =>
    verifyInstallerFlow(platform));
}

async function verifyInstallerFlow(platform: string): Promise<void> {
  const tempHome = await mkdtemp(path.join(os.tmpdir(), "rcoding-installer-flow-"));
  const fakeBin = path.join(tempHome, "fake-bin");
  const commandLog = path.join(tempHome, "commands.log");
  const npmLog = path.join(tempHome, "npm.log");

  try {
    await mkdir(fakeBin, { recursive: true });
    const gatewayConfigDir = path.join(tempHome, ".rcoding", "gateway");
    await mkdir(gatewayConfigDir, { recursive: true });
    await writeFile(
      path.join(gatewayConfigDir, "gateway.env"),
      [
        "GATEWAY_AUTH_USERNAME=operator-test",
        "GATEWAY_AUTH_PASSWORD=password-test",
        "GATEWAY_AUTH_TOKEN=token-must-not-be-printed",
        "",
      ].join("\n"),
      "utf8",
    );
    await writeExecutable(
      path.join(fakeBin, "id"),
      '#!/bin/sh\n[ "${1:-}" = "-u" ] && { echo 1000; exit 0; }\nexec /usr/bin/id "$@"\n',
    );
    await writeExecutable(
      path.join(fakeBin, "uname"),
      `#!/bin/sh\n[ "\${1:-}" = "-s" ] && { echo ${platform}; exit 0; }\n[ "\${1:-}" = "-m" ] && { echo x86_64; exit 0; }\nexit 1\n`,
    );
    await writeExecutable(
      path.join(fakeBin, "node"),
      '#!/bin/sh\n[ "${1:-}" = "--version" ] && { echo v22.23.1; exit 0; }\nexit 1\n',
    );
    await writeExecutable(
      path.join(fakeBin, "npm"),
      [
        "#!/bin/sh",
        '[ "${1:-}" = "--version" ] && { echo 10.9.4; exit 0; }',
        'printf "%s\\n" "$*" >> "$RCODING_TEST_NPM_LOG"',
        'prefix=""',
        'while [ "$#" -gt 0 ]; do',
        '  if [ "$1" = "--prefix" ]; then prefix="$2"; shift 2; continue; fi',
        '  shift',
        'done',
        'mkdir -p "$prefix/bin"',
        'cat > "$prefix/bin/rcoding-gateway" <<\'GATEWAY\'',
        "#!/bin/sh",
        'printf "%s\\n" "$*" >> "$RCODING_TEST_COMMAND_LOG"',
        '[ "${1:-}" = "--version" ] && echo 1.4.6',
        "exit 0",
        "GATEWAY",
        'chmod +x "$prefix/bin/rcoding-gateway"',
        "",
      ].join("\n"),
    );
    await writeExecutable(
      path.join(fakeBin, "systemctl"),
      `#!/bin/sh\nexit ${platform === "Linux" ? 0 : 1}\n`,
    );

    const env = {
      ...process.env,
      HOME: tempHome,
      SHELL: "/bin/sh",
      PATH: `${fakeBin}:/usr/bin:/bin`,
      RCODING_TEST_COMMAND_LOG: commandLog,
      RCODING_TEST_NPM_LOG: npmLog,
    };
    const firstRun = await execFileAsync("sh", [installerPath], { env });
    await execFileAsync("sh", [installerPath], { env });

    assert.match(firstRun.stdout, /rCoding Gateway/);
    assert.match(firstRun.stdout, /Install \| Setup \| Start/);
    assert.match(firstRun.stdout, /\[1\/7\] 检查系统与架构/);
    assert.match(firstRun.stdout, /\[4\/7\] 安装 Gateway npm 包/);
    assert.match(firstRun.stdout, /\[7\/7\] 启动并检查 Gateway/);
    assert.match(firstRun.stdout, /rCoding Gateway 安装完成/);
    assert.match(firstRun.stdout, /版本：1\.4\.6/);
    assert.match(firstRun.stdout, /服务：运行正常/);
    assert.match(firstRun.stdout, /管理员账号：operator-test/);
    assert.match(firstRun.stdout, /管理员密码：password-test/);
    assert.doesNotMatch(firstRun.stdout, /token-must-not-be-printed/);

    const commands = (await readFile(commandLog, "utf8")).trim().split("\n");
    assert.deepEqual(commands, [
      "--version",
      "setup",
      "service install",
      "service start",
      "service status",
      "--version",
      "setup",
      "service install",
      "service start",
      "service status",
    ]);
    const npmCommands = await readFile(npmLog, "utf8");
    assert.match(
      npmCommands,
      new RegExp(
        `install --global --prefix ${escapeRegExp(path.join(tempHome, ".local", "share", "rcoding", "npm"))} @rcoding-lab/gateway@latest`,
      ),
    );
    const profile = await readFile(path.join(tempHome, ".profile"), "utf8");
    assert.equal((profile.match(/# >>> rCoding PATH >>>/g) ?? []).length, 1);
  } finally {
    await rm(tempHome, { recursive: true, force: true });
  }
}

test("install_gateway.sh 服务失败时显示阶段、systemd 状态和 journal", async () => {
  const tempHome = await mkdtemp(path.join(os.tmpdir(), "rcoding-installer-diagnostics-"));
  const fakeBin = path.join(tempHome, "fake-bin");
  const fakeGateway = path.join(fakeBin, "rcoding-gateway");

  try {
    await mkdir(fakeBin, { recursive: true });
    await writeExecutable(
      fakeGateway,
      '#!/bin/sh\necho "Gateway start 原始错误" >&2\nexit 42\n',
    );
    await writeExecutable(
      path.join(fakeBin, "systemctl"),
      '#!/bin/sh\necho "systemd status: failed" >&2\nexit 3\n',
    );
    await writeExecutable(
      path.join(fakeBin, "journalctl"),
      '#!/bin/sh\necho "journal: WorkingDirectory invalid" >&2\nexit 0\n',
    );

    await assert.rejects(
      () =>
        execFileAsync(
          "sh",
          [
            "-c",
            [
              'RCODING_INSTALLER_SOURCE_ONLY=1 . "$1"',
              'run_gateway_service_step linux "$2" 7 "启动并检查 Gateway" start',
            ].join("; "),
            "sh",
            installerPath,
            fakeGateway,
          ],
          {
            env: {
              ...process.env,
              PATH: `${fakeBin}:/usr/bin:/bin`,
            },
          },
        ),
      (error: unknown) => {
        const stderr = (error as { stderr?: string }).stderr ?? "";
        assert.match(stderr, /Gateway start 原始错误/);
        assert.match(stderr, /\[7\/7\] 异常：启动并检查 Gateway/);
        assert.match(stderr, /systemd status: failed/);
        assert.match(stderr, /journal: WorkingDirectory invalid/);
        assert.match(stderr, /Gateway 后台服务 start 失败/);
        return true;
      },
    );
  } finally {
    await rm(tempHome, { recursive: true, force: true });
  }
});

test("install_gateway.sh OpenHarmony 跳过 systemd 和 glibc 检查", async () => {
  const result = await execFileAsync("sh", ["-c", [
    'RCODING_INSTALLER_SOURCE_ONLY=1 . "$1"',
    'normalize_platform HarmonyOS',
    'normalize_platform OpenHarmony',
    'ensure_service_manager openharmony',
    'ensure_official_node_compatible openharmony',
    'ensure_official_node_compatible darwin',
    'printf "%s\\n" ok',
  ].join("; "), "sh", installerPath]);
  assert.deepEqual(result.stdout.trim().split("\n"), ["openharmony", "openharmony", "ok"]);
});

test("install_gateway.sh OpenHarmony 要求可用的系统 Node", async () => {
  await assert.rejects(() => execFileAsync("sh", ["-c", [
    'RCODING_INSTALLER_SOURCE_ONLY=1 . "$1"',
    'ensure_openharmony_system_node openharmony 0',
  ].join("; "), "sh", installerPath]), (error: unknown) => {
    assert.match((error as { stderr: string }).stderr, /Node\.js 22\.13\.0.*HNP/);
    return true;
  });
  await execFileAsync("sh", ["-c", [
    'RCODING_INSTALLER_SOURCE_ONLY=1 . "$1"',
    'ensure_openharmony_system_node openharmony 1',
    'ensure_openharmony_system_node linux 0',
  ].join("; "), "sh", installerPath]);
});

test("install_gateway.sh 缺少 id 时识别普通用户和 root", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "rcoding-installer-noid-"));
  try {
    for (const command of ["id", "whoami", "logname"]) {
      await writeExecutable(path.join(tempRoot, command), "#!/bin/sh\nexit 127\n");
    }
    const args = ["-c", 'RCODING_INSTALLER_SOURCE_ONLY=1 . "$1"; assert_not_root', "sh", installerPath];
    const env = { ...process.env, PATH: tempRoot, EUID: "1000" };
    await execFileAsync("/bin/sh", args, { env });
    await assert.rejects(
      () => execFileAsync("/bin/sh", args, { env: { ...env, EUID: "0" } }),
      (error: unknown) => {
        assert.match((error as { stderr: string }).stderr, /not root/);
        return true;
      },
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("install_gateway.sh OpenHarmony 服务失败显示日志尾部", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "rcoding-installer-ohos-log-"));
  try {
    const serviceLog = path.join(tempRoot, "logs", "service.log");
    const gatewayPath = path.join(tempRoot, "rcoding-gateway");
    await mkdir(path.dirname(serviceLog), { recursive: true });
    await writeFile(serviceLog, Array.from({ length: 100 }, (_, index) => `line-${index}\n`).join(""));
    await writeExecutable(gatewayPath, "#!/bin/sh\nexit 42\n");
    await assert.rejects(() => execFileAsync("sh", ["-c", [
      'RCODING_INSTALLER_SOURCE_ONLY=1 . "$1"',
      'run_gateway_service_action openharmony "$2" start',
    ].join("; "), "sh", installerPath, gatewayPath], {
      env: { ...process.env, GATEWAY_DATA_DIR: tempRoot },
    }), (error: unknown) => {
      const failure = error as { stdout: string; stderr: string };
      assert.match(failure.stdout, /service\.log 最近 80 行/);
      assert.match(failure.stdout, /line-99/);
      assert.doesNotMatch(failure.stdout, /line-5\b/);
      assert.match(failure.stderr, /Gateway 后台服务 start 失败/);
      return true;
    });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

async function writeExecutable(filePath: string, content: string): Promise<void> {
  await writeFile(filePath, content, "utf8");
  await chmod(filePath, 0o755);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
