import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveGatewayUserDirectories,
  resolveUserHomeDirectory,
  resolveUserScopedPath,
} from "./user-paths.js";

test("Windows 缺少 HOME 时使用 USERPROFILE", () => {
  assert.equal(
    resolveUserHomeDirectory(
      {
        USERPROFILE: "C:\\Users\\alice",
        SystemRoot: "C:\\Windows",
      },
      {
        platform: "win32",
        homedir: () => "C:\\Windows\\System32",
      },
    ),
    "C:\\Users\\alice",
  );
});

test("Windows 使用 HOMEDRIVE 和 HOMEPATH 回退用户目录", () => {
  assert.equal(
    resolveUserHomeDirectory(
      {
        HOMEDRIVE: "D:",
        HOMEPATH: "\\Users\\alice",
      },
      {
        platform: "win32",
        homedir: () => "",
      },
    ),
    "D:\\Users\\alice",
  );
});

test("Windows 相对用户路径固定解析到用户目录", () => {
  assert.equal(
    resolveUserScopedPath(
      ".codex\\config.toml",
      "C:\\Users\\alice",
      "win32",
    ),
    "C:\\Users\\alice\\.codex\\config.toml",
  );
});

test("Windows 不接受 System32 作为用户目录", () => {
  assert.throws(
    () =>
      resolveUserHomeDirectory(
        {
          SystemRoot: "C:\\Windows",
        },
        {
          platform: "win32",
          homedir: () => "C:\\Windows\\System32",
        },
      ),
    /Unable to resolve the Windows user profile directory/,
  );
});

test("Windows 新安装默认使用 LOCALAPPDATA", () => {
  const directories = resolveGatewayUserDirectories(
    {
      LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local",
      USERPROFILE: "C:\\Users\\alice",
      ProgramData: "C:\\ProgramData",
    },
    {
      platform: "win32",
      homedir: () => "C:\\Users\\alice",
      existsSync: () => false,
    },
  );

  assert.deepEqual(directories, {
    configDirectory:
      "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway",
    dataDirectory:
      "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\data",
    releaseDirectory:
      "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\releases",
    envPath:
      "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\gateway.env",
    legacyWindowsInstall: false,
  });
});

test("Windows 默认指向迁移后的当前用户目录", () => {
  const legacyEnvPath =
    "C:\\ProgramData\\rCodex\\Gateway\\gateway.env";
  const directories = resolveGatewayUserDirectories(
    {
      LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local",
      USERPROFILE: "C:\\Users\\alice",
      ProgramData: "C:\\ProgramData",
    },
    {
      platform: "win32",
      homedir: () => "C:\\Users\\alice",
      existsSync: (candidate) => candidate === legacyEnvPath,
    },
  );

  assert.deepEqual(directories, {
    configDirectory: "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway",
    dataDirectory: "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\data",
    releaseDirectory: "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\releases",
    envPath: "C:\\Users\\alice\\AppData\\Local\\rCoding\\Gateway\\gateway.env",
    legacyWindowsInstall: false,
  });
});

test("POSIX 新安装统一使用 .rcoding 并兼容旧环境变量", () => {
  const options = { platform: "linux" as const };
  const directories = resolveGatewayUserDirectories({ HOME: "/home/alice" }, options);
  assert.equal(directories.configDirectory, "/home/alice/.rcoding/gateway");
  assert.equal(directories.dataDirectory, "/home/alice/.rcoding/gateway/data");
  const legacy = resolveGatewayUserDirectories({
    HOME: "/home/alice",
    RCODEX_GATEWAY_CONFIG_DIR: "custom-config",
  }, options);
  assert.equal(legacy.configDirectory, "/home/alice/custom-config");
});

test("Windows 显式 Gateway 目录覆盖默认目录", () => {
  const directories = resolveGatewayUserDirectories(
    {
      USERPROFILE: "C:\\Users\\alice",
      RCODING_GATEWAY_CONFIG_DIR: "D:\\rCoding\\config",
      RCODING_GATEWAY_DATA_DIR: "D:\\rCoding\\data",
      GATEWAY_APP_RELEASE_DIR: "D:\\rCoding\\releases",
    },
    {
      platform: "win32",
      homedir: () => "C:\\Users\\alice",
      existsSync: () => false,
    },
  );

  assert.equal(directories.configDirectory, "D:\\rCoding\\config");
  assert.equal(directories.dataDirectory, "D:\\rCoding\\data");
  assert.equal(directories.releaseDirectory, "D:\\rCoding\\releases");
});
