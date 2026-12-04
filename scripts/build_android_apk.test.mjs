import assert from "node:assert/strict";
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.dirname(scriptDirectory);
const buildScript = path.join(scriptDirectory, "build_android_apk.sh");

function shellQuote(value) {
  return `'${String(value).replaceAll("'", `'"'"'`)}'`;
}

async function writeExecutable(filePath, source) {
  await writeFile(filePath, source, "utf8");
  await chmod(filePath, 0o755);
}

async function createFixture(options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcoding-android-build-"));
  const appDir = path.join(root, "apps", "mobile");
  const androidDir = path.join(appDir, "android");
  const fakeBin = path.join(root, "bin");
  const cmakeBin = path.join(root, "cmake-bin");
  const pubCache = path.join(root, "pub-cache");
  const pubCacheTarget = path.join(root, "pub-cache-target");
  const commandLog = path.join(root, "commands.log");
  const buildCountFile = path.join(root, "build-count");
  const cmakeDir = path.join(
    pubCacheTarget,
    "hosted",
    "pub.dev",
    "flutter_zxing-3.0.1",
    "android",
    ".cxx",
    "RelWithDebInfo",
    "fixture",
    "arm64-v8a",
  );

  await mkdir(androidDir, { recursive: true });
  await mkdir(fakeBin, { recursive: true });
  await mkdir(cmakeBin, { recursive: true });
  await mkdir(pubCacheTarget, { recursive: true });
  await symlink(pubCacheTarget, pubCache, "dir");
  await mkdir(cmakeDir, { recursive: true });
  await writeFile(
    path.join(androidDir, "gradle.properties"),
    "org.gradle.vfs.watch=false\n",
    "utf8",
  );
  await writeFile(
    path.join(cmakeDir, "build.ninja"),
    `build ${appDir}/build/flutter_zxing/intermediates/libflutter_zxing.so: phony\n`,
    "utf8",
  );
  await writeFile(
    path.join(cmakeDir, "CMakeCache.txt"),
    `CMAKE_MAKE_PROGRAM:UNINITIALIZED=${path.join(cmakeBin, "ninja")}\n`,
    "utf8",
  );

  await writeExecutable(
    path.join(androidDir, "gradlew"),
    `#!/usr/bin/env bash
printf 'gradlew %s\n' "$*" >> ${shellQuote(commandLog)}
exit "\${TEST_CONFIGURE_EXIT:-0}"
`,
  );
  await writeExecutable(
    path.join(fakeBin, "ninja"),
    `#!/usr/bin/env bash
printf 'fallback-ninja %s\n' "$*" >> ${shellQuote(commandLog)}
exit "\${TEST_NINJA_EXIT:-0}"
`,
  );
  await writeExecutable(
    path.join(cmakeBin, "ninja"),
    `#!/usr/bin/env bash
printf 'configured-ninja %s\n' "$*" >> ${shellQuote(commandLog)}
exit "\${TEST_NINJA_EXIT:-0}"
`,
  );
  await writeExecutable(
    path.join(fakeBin, "flutter"),
    `#!/usr/bin/env bash
printf 'flutter %s\n' "$*" >> ${shellQuote(commandLog)}

if [ "\${1:-}" != "build" ]; then
  exit 0
fi

create_apk() {
  mkdir -p ${shellQuote(path.join(appDir, "build", "app", "outputs", "flutter-apk"))}
  printf 'fixture apk\n' > ${shellQuote(path.join(appDir, "build", "app", "outputs", "flutter-apk", "app-prod-release.apk"))}
}

count=0
if [ -f ${shellQuote(buildCountFile)} ]; then
  count="$(cat ${shellQuote(buildCountFile)})"
fi
count=$((count + 1))
printf '%s\n' "$count" > ${shellQuote(buildCountFile)}

case "\${TEST_FLUTTER_MODE:-success}" in
  success)
    create_apk
    exit 0
    ;;
  known-then-success)
    if [ "$count" -eq 1 ]; then
      printf '%s\n' "Execution failed for task ':flutter_zxing:buildCMakeRelWithDebInfo[arm64-v8a]'" >&2
      printf '%s\n' "ninja: Entering directory '${cmakeDir}'" >&2
      printf '%s\n' 'clang++: error: clang frontend command failed with exit code 139' >&2
      exit 1
    fi
    create_apk
    exit 0
    ;;
  known-then-fail)
    if [ "$count" -eq 1 ]; then
      printf '%s\n' "Execution failed for task ':flutter_zxing:buildCMakeRelWithDebInfo[arm64-v8a]'" >&2
      printf '%s\n' "ninja: Entering directory '${cmakeDir}'" >&2
      printf '%s\n' 'corrupted double-linked list' >&2
      exit 1
    fi
    printf '%s\n' 'second build failed' >&2
    exit 9
    ;;
  unrelated)
    printf '%s\n' 'Dart compilation failed' >&2
    exit 7
    ;;
esac
`,
  );
  await writeExecutable(
    path.join(fakeBin, "unzip"),
    `#!/usr/bin/env bash
if [ "\${1:-}" = "-Z1" ]; then
  printf '%s\n' 'lib/arm64-v8a/libapp.so'
  if [ "\${TEST_APK_ABIS:-arm64}" = "extra" ]; then
    printf '%s\n' 'lib/armeabi-v7a/libflutter_zxing.so' 'lib/x86_64/libsurface_util_jni.so'
  fi
  exit 0
fi
exit 64
`,
  );

  const env = {
    ...process.env,
    PATH: `${fakeBin}:${process.env.PATH}`,
    PUB_CACHE: pubCache,
    TEST_CONFIGURE_EXIT: String(options.configureExit ?? 0),
    TEST_APK_ABIS: options.apkAbis ?? "arm64",
    TEST_FLUTTER_MODE: options.flutterMode ?? "success",
    TEST_NINJA_EXIT: String(options.ninjaExit ?? 0),
  };

  return { appDir, commandLog, env };
}

function runBuild(fixture) {
  return spawnSync(
    "bash",
    [
      buildScript,
      "--app-dir",
      fixture.appDir,
      "--version",
      "1.5.5-session-window-test",
      "--build-number",
      "166",
      "--flavor",
      "prod",
    ],
    {
      cwd: repositoryRoot,
      env: fixture.env,
      encoding: "utf8",
    },
  );
}

async function readCommands(fixture) {
  return readFile(fixture.commandLog, "utf8");
}

test("统一构建只生成 arm64 APK，并提前串行编译 ZXing", async () => {
  const fixture = await createFixture();
  const result = runBuild(fixture);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  const commands = await readCommands(fixture);
  assert.match(commands, /^flutter clean$/m);
  assert.match(commands, /^flutter pub get$/m);
  assert.match(
    commands,
    /gradlew .*configureCMakeRelWithDebInfo\[arm64-v8a\].*--no-daemon/,
  );
  assert.match(commands, /^configured-ninja .* -j1 flutter_zxing$/m);
  assert.doesNotMatch(commands, /^fallback-ninja /m);
  assert.match(
    commands,
    /^flutter build apk --release --flavor prod --target-platform android-arm64 --build-name 1\.5\.5-session-window-test --build-number 166$/m,
  );
  assert.match(
    result.stdout,
    /JAVA_TOOL_OPTIONS=.*TieredStopAtLevel=1.*ReservedCodeCacheSize=256m/,
  );
  assert.match(result.stdout, /APK ABI 校验通过: arm64-v8a/);
});

test("预配置不可用时，明确的 ZXing Clang 崩溃只恢复并重试一次", async () => {
  const fixture = await createFixture({
    configureExit: 12,
    flutterMode: "known-then-success",
  });
  const result = runBuild(fixture);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  const commands = await readCommands(fixture);
  assert.equal(commands.match(/^flutter build apk /gm)?.length, 2);
  assert.equal(commands.match(/^configured-ninja /gm)?.length, 1);
  assert.equal(commands.match(/^fallback-ninja /gm)?.length ?? 0, 0);
  assert.match(result.stdout, /识别到 ZXing\/Clang arm64 构建崩溃/);
});

test("普通构建错误不会触发 Ninja 恢复或重试", async () => {
  const fixture = await createFixture({
    configureExit: 12,
    flutterMode: "unrelated",
  });
  const result = runBuild(fixture);

  assert.equal(result.status, 7, result.stderr || result.stdout);
  const commands = await readCommands(fixture);
  assert.equal(commands.match(/^flutter build apk /gm)?.length, 1);
  assert.equal(commands.match(/^(configured|fallback)-ninja /gm)?.length ?? 0, 0);
});

test("恢复后的第二次失败直接返回，不进入循环重试", async () => {
  const fixture = await createFixture({
    configureExit: 12,
    flutterMode: "known-then-fail",
  });
  const result = runBuild(fixture);

  assert.equal(result.status, 9, result.stderr || result.stdout);
  const commands = await readCommands(fixture);
  assert.equal(commands.match(/^flutter build apk /gm)?.length, 2);
  assert.equal(commands.match(/^configured-ninja /gm)?.length, 1);
  assert.equal(commands.match(/^fallback-ninja /gm)?.length ?? 0, 0);
});

test("APK 混入旧 ABI 时统一构建直接失败", async () => {
  const fixture = await createFixture({ apkAbis: "extra" });
  const result = runBuild(fixture);

  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stderr, /APK 混入了已停用 ABI/);
});

test("prod Gradle 与正式发布入口共同拒绝非 arm64 ABI", async () => {
  const gradle = await readFile(
    path.join(repositoryRoot, "apps/mobile/android/app/build.gradle.kts"),
    "utf8",
  );
  const rootGradle = await readFile(
    path.join(repositoryRoot, "apps/mobile/android/build.gradle.kts"),
    "utf8",
  );
  const localDeviceScript = await readFile(
    path.join(repositoryRoot, "scripts/android_local_device.ps1"),
    "utf8",
  );
  const gradleProperties = await readFile(
    path.join(repositoryRoot, "apps/mobile/android/gradle.properties"),
    "utf8",
  );

  assert.match(gradle, /abiFilters\s*\+=\s*setOf\("arm64-v8a"\)/);
  assert.match(
    gradle,
    /armeabi-v7a\/\*\*.*x86\/\*\*.*x86_64\/\*\*/s,
  );
  assert.match(rootGradle, /withPlugin\("com\.android\.library"\)/);
  assert.match(rootGradle, /abiFilters\.clear\(\)/);
  assert.match(rootGradle, /abiFilters\s*\+=\s*setOf\("arm64-v8a"\)/);
  assert.match(localDeviceScript, /"--target-platform", "android-arm64"/);
  assert.match(gradleProperties, /-XX:ReservedCodeCacheSize=256m/);

  const releaseScriptPath = path.join(repositoryRoot, "scripts/release_android_app.sh");
  const agentsPath = path.join(repositoryRoot, "AGENTS.md");
  const agentsDevPath = path.join(repositoryRoot, "agents-dev.md");
  if (await access(releaseScriptPath).then(() => true, () => false)) {
    const releaseScript = await readFile(releaseScriptPath, "utf8");
    assert.match(releaseScript, /scripts\/build_android_apk\.sh/);
    assert.doesNotMatch(releaseScript, /flutter build apk/);
    assert.match(releaseScript, /armeabi-v7a\|x86\|x86_64/);
  }
  if (await access(agentsPath).then(() => true, () => false)) {
    const agents = await readFile(agentsPath, "utf8");
    assert.match(agents, /正式 Android APK.*arm64-v8a/);
  } else {
    const agentsDev = await readFile(agentsDevPath, "utf8");
    assert.match(agentsDev, /arm64-v8a/);
  }
});
