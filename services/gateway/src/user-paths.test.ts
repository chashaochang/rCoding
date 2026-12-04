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
      "C:\\Users\\alice\\AppData\\Local\\rCodex\\Gateway",
    dataDirectory:
      "C:\\Users\\alice\\AppData\\Local\\rCodex\\Gateway\\data",
    releaseDirectory:
      "C:\\Users\\alice\\AppData\\Local\\rCodex\\Gateway\\releases",
    envPath:
      "C:\\Users\\alice\\AppData\\Local\\rCodex\\Gateway\\gateway.env",
    legacyWindowsInstall: false,
  });
});

test("Windows 继续复用已有 ProgramData 配置", () => {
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
    configDirectory: "C:\\ProgramData\\rCodex\\Gateway",
    dataDirectory: "C:\\ProgramData\\rCodex\\Gateway\\data",
    releaseDirectory: "C:\\ProgramData\\rCodex\\Gateway\\releases",
    envPath: legacyEnvPath,
    legacyWindowsInstall: true,
  });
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
