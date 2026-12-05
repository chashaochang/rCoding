import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { findManagedCodexCliEntrySync, type ManagedCodexEntry } from "./codex-runtime-installer.js";

export type CodexRuntimeSource = "env" | "managed" | "bundled" | "system" | "none";

export interface ResolvedCodexCommand {
  executable: string;
  argumentPrefix: string[];
  displayCommand: string;
  bundled: boolean;
  available: boolean;
  source: CodexRuntimeSource;
  version?: string;
}

export interface CodexCommandConfig {
  codexCommand: string;
  codexCommandArgs?: readonly string[];
  codexCommandDisplay?: string;
  codexRuntimeAvailable?: boolean;
}

export interface CodexCommandInvocation {
  executable: string;
  args: string[];
  displayCommand: string;
}

export interface ResolveCodexCommandDependencies {
  nodePath?: string;
  codexRuntimeDir?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  resolveManagedEntry?: () => ManagedCodexEntry | undefined;
  resolveBundledCliPath?: () => string;
  findSystemCodex?: () => string | undefined;
}

export class CodexNotInstalledError extends Error {
  readonly code = "codex_not_installed";

  constructor(
    message = "未启用 Codex 运行时。请在 Console 的 Provider 页面一键安装，或运行 `rcoding-gateway runtime install codex`（也可手动安装全局 `@openai/codex`）。",

  ) {
    super(message);
    this.name = "CodexNotInstalledError";
  }
}

const require = createRequire(import.meta.url);
let cachedBundledCodexCliPath: string | null | undefined;

export function resolveBundledCodexCliPath(): string {
  if (cachedBundledCodexCliPath) {
    return cachedBundledCodexCliPath;
  }
  if (cachedBundledCodexCliPath === null) {
    throw new Error("@openai/codex is not bundled.");
  }

  try {
    const packageJsonPath = require.resolve("@openai/codex/package.json");
    const packageJson = JSON.parse(
      fs.readFileSync(packageJsonPath, "utf8"),
    ) as {
      bin?: string | Record<string, unknown>;
    };
    const configuredBin =
      typeof packageJson.bin === "string"
        ? packageJson.bin
        : packageJson.bin?.codex;
    if (typeof configuredBin !== "string" || !configuredBin.trim()) {
      throw new Error("The installed @openai/codex package does not declare bin.codex.");
    }

    const cliPath = path.resolve(path.dirname(packageJsonPath), configuredBin);
    if (!fs.existsSync(cliPath)) {
      throw new Error(`The installed @openai/codex CLI entry does not exist: ${cliPath}`);
    }

    cachedBundledCodexCliPath = cliPath;
    return cliPath;
  } catch (error) {
    cachedBundledCodexCliPath = null;
    throw error;
  }
}

/**
 * 在系统 PATH 中探测本机已安装的 codex 可执行文件，仅做本地文件系统检查，不拉起子进程。
 */
export function findSystemCodexInPath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const pathValue = env.PATH ?? env.Path ?? "";
  if (!pathValue.trim()) return undefined;
  const separator = platform === "win32" ? ";" : ":";
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const candidates = platform === "win32"
    ? ["codex.cmd", "codex.exe", "codex.bat", "codex"]
    : ["codex"];

  for (const rawDir of pathValue.split(separator)) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, "$1");
    if (!dir) continue;
    for (const name of candidates) {
      const candidate = pathApi.join(dir, name);
      try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile()) continue;
        if (platform !== "win32") {
          fs.accessSync(candidate, fs.constants.X_OK);
        }
        return candidate;
      } catch {
        // 继续尝试下一个 PATH 目录。
      }
    }
  }
  return undefined;
}

/**
 * 多来源解析 Codex CLI，未安装时优雅返回 available=false，不再阻断 Gateway 启动：
 * 1. 显式配置的 CODEX_COMMAND（非默认占位名 "codex"）；
 * 2. Gateway 托管目录（~/.rcoding/gateway/plugins/codex）；
 * 3. 向后兼容开发/旧环境 node_modules 中存在的 @openai/codex；
 * 4. 本机 PATH 中已安装的全局 codex。
 */
export function resolveCodexCommand(
  configuredCommand?: string,
  dependencies: ResolveCodexCommandDependencies = {},
): ResolvedCodexCommand {
  const nodePath = dependencies.nodePath ?? process.execPath;
  const trimmedConfigured = configuredCommand?.trim();

  if (trimmedConfigured && trimmedConfigured.toLowerCase() !== "codex") {
    return {
      executable: trimmedConfigured,
      argumentPrefix: [],
      displayCommand: trimmedConfigured,
      bundled: false,
      available: true,
      source: "env",
    };
  }

  const managedEntry = dependencies.resolveManagedEntry
    ? dependencies.resolveManagedEntry()
    : dependencies.codexRuntimeDir
      ? findManagedCodexCliEntrySync(dependencies.codexRuntimeDir)
      : undefined;
  if (managedEntry) {
    return {
      executable: nodePath,
      argumentPrefix: [managedEntry.cliPath],
      displayCommand: `managed @openai/codex@${managedEntry.version}`,
      bundled: false,
      available: true,
      source: "managed",
      version: managedEntry.version,
    };
  }

  try {
    const cliPath = (dependencies.resolveBundledCliPath ?? resolveBundledCodexCliPath)();
    return {
      executable: nodePath,
      argumentPrefix: [cliPath],
      displayCommand: "bundled @openai/codex",
      bundled: true,
      available: true,
      source: "bundled",
    };
  } catch {
    // 主包不再硬依赖 @openai/codex 时正常落到系统 PATH 探测。
  }

  const systemCodex = dependencies.findSystemCodex
    ? dependencies.findSystemCodex()
    : findSystemCodexInPath(dependencies.env, dependencies.platform);
  if (systemCodex) {
    return {
      executable: systemCodex,
      argumentPrefix: [],
      displayCommand: "system codex",
      bundled: false,
      available: true,
      source: "system",
    };
  }

  return {
    executable: "codex",
    argumentPrefix: [],
    displayCommand: "codex (未安装)",
    bundled: false,
    available: false,
    source: "none",
  };
}

export function buildCodexCommandArgs(
  argumentPrefix: readonly string[] | undefined,
  args: readonly string[],
): string[] {
  return [...(argumentPrefix ?? []), ...args];
}

export function buildCodexCommandInvocation(
  config: CodexCommandConfig,
  args: readonly string[],
): CodexCommandInvocation {
  if (config.codexRuntimeAvailable === false) {
    throw new CodexNotInstalledError();
  }
  return {
    executable: config.codexCommand,
    args: buildCodexCommandArgs(config.codexCommandArgs, args),
    displayCommand:
      config.codexCommandDisplay?.trim() || config.codexCommand,
  };
}
