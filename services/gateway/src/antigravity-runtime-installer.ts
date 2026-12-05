import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, spawn as defaultSpawn, type ChildProcess, type spawn } from "node:child_process";
import { parseCliVersionOutput } from "./codex-runtime-installer.js";

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1_000;
const VERSION_PROBE_TIMEOUT_MS = 4_000;
const VERSION_CACHE_TTL_MS = 2 * 60 * 1_000;
const QUOTA_PROBE_TIMEOUT_MS = 18_000;
const QUOTA_CACHE_TTL_MS = 15_000;

export interface AntigravityQuotaBucket {
  id: string;
  name: string;
  window: string;
  remainingPercent: number;
  usedPercent: number;
  resetTime?: string;
  description?: string;
}

export interface AntigravityQuotaGroup {
  name: string;
  description?: string;
  buckets: AntigravityQuotaBucket[];
}

export interface AntigravityQuotaSnapshot {
  groups: AntigravityQuotaGroup[];
  fetchedAt: string;
}

export interface AntigravityRuntimeStatus {
  installed: boolean;
  source: "env" | "system" | "none";
  executable?: string;
  version?: string;
  displayCommand: string;
  installing: boolean;
}

export interface AntigravityRuntimeInstallerOptions {
  spawnCommand?: typeof spawn;
  timeoutMs?: number;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  probeVersion?: (executable: string) => Promise<string | undefined>;
  probeQuota?: (executable: string) => Promise<AntigravityQuotaSnapshot | undefined>;
  now?: () => number;
}

export function findAntigravityExecutable(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): { executable: string; source: "env" | "system" } | undefined {
  const configured = env.RCODING_ANTIGRAVITY_COMMAND?.trim();

  if (configured && configured.toLowerCase() !== "agy") {
    return { executable: configured, source: "env" };
  }

  const separator = platform === "win32" ? ";" : ":";
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const candidates = platform === "win32"
    ? ["agy.exe", "agy.cmd", "agy.bat", "agy"]
    : ["agy"];

  const searchDirs = (env.PATH ?? env.Path ?? "")
    .split(separator)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);

  // 补充官方脚本默认安装路径，防止服务进程 PATH 未即时刷新时漏检。
  const home = env.HOME || env.USERPROFILE || os.homedir();
  if (home) {
    searchDirs.push(
      pathApi.join(home, ".antigravity", "bin"),
      pathApi.join(home, ".local", "bin"),
    );
  }
  if (platform === "win32" && env.LOCALAPPDATA) {
    searchDirs.push(pathApi.join(env.LOCALAPPDATA, "Programs", "Antigravity", "bin"));
  }

  for (const dir of searchDirs) {
    for (const name of candidates) {
      const candidate = pathApi.join(dir, name);
      try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile()) continue;
        if (platform !== "win32") fs.accessSync(candidate, fs.constants.X_OK);
        return { executable: candidate, source: "system" };
      } catch {
        // 继续尝试下一个候选目录。
      }
    }
  }
  return undefined;
}

function defaultProbeAgyVersion(executable: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      executable,
      ["--version"],
      { timeout: VERSION_PROBE_TIMEOUT_MS, maxBuffer: 64 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          resolve(undefined);
          return;
        }
        resolve(parseCliVersionOutput(`${stdout}\n${stderr}`));
      },
    );
  });
}

/**
 * 解析官方 `agy -p "/quota" --output-format json` 的标准 JSON 输出。
 * 该命令仅执行内置 `/quota` 斜杠命令（num_turns=0, total_tokens=0），不消耗模型额度也不创建会话。
 */
export function parseAntigravityQuotaOutput(rawOutput: string, fetchedAt = new Date().toISOString()): AntigravityQuotaSnapshot | undefined {
  const trimmed = rawOutput.trim();
  if (!trimmed) return undefined;
  const jsonStart = trimmed.indexOf("{");
  const jsonEnd = trimmed.lastIndexOf("}");
  if (jsonStart < 0 || jsonEnd <= jsonStart) return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1));
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object") return undefined;

  const command = (parsed as { command?: { data?: { groups?: unknown } } }).command;
  const rawGroups = Array.isArray(command?.data?.groups) ? command.data.groups : [];
  const groups: AntigravityQuotaGroup[] = [];

  for (const rawGroup of rawGroups) {
    if (!rawGroup || typeof rawGroup !== "object") continue;
    const g = rawGroup as { name?: unknown; description?: unknown; buckets?: unknown };
    const groupName = typeof g.name === "string" ? g.name.trim() : "";
    if (!groupName || !Array.isArray(g.buckets)) continue;

    const buckets: AntigravityQuotaBucket[] = [];
    for (const rawBucket of g.buckets) {
      if (!rawBucket || typeof rawBucket !== "object") continue;
      const b = rawBucket as {
        id?: unknown;
        name?: unknown;
        window?: unknown;
        remaining_fraction?: unknown;
        reset_time?: unknown;
        description?: unknown;
      };
      const fraction = typeof b.remaining_fraction === "number" && Number.isFinite(b.remaining_fraction)
        ? Math.max(0, Math.min(1, b.remaining_fraction))
        : undefined;
      if (fraction === undefined) continue;

      const remainingPercent = Math.max(0, Math.min(100, Math.round(fraction * 100)));
      const usedPercent = 100 - remainingPercent;
      const rawReset = typeof b.reset_time === "string" ? b.reset_time.trim() : "";
      const resetMs = rawReset ? Date.parse(rawReset) : Number.NaN;
      // 1970-01-01T00:00:00Z 表示当前满额尚未进入计时窗口，过滤掉避免前端展示虚假重置时间。
      const resetTime = Number.isFinite(resetMs) && resetMs > 86_400_000 ? rawReset : undefined;

      buckets.push({
        id: typeof b.id === "string" && b.id.trim() ? b.id.trim() : `${groupName}-${buckets.length}`,
        name: typeof b.name === "string" && b.name.trim() ? b.name.trim() : (typeof b.window === "string" ? b.window : "Quota"),
        window: typeof b.window === "string" && b.window.trim() ? b.window.trim() : "",
        remainingPercent,
        usedPercent,
        ...(resetTime ? { resetTime } : {}),
        ...(typeof b.description === "string" && b.description.trim() ? { description: b.description.trim() } : {}),
      });
    }

    if (buckets.length > 0) {
      groups.push({
        name: groupName,
        ...(typeof g.description === "string" && g.description.trim() ? { description: g.description.trim() } : {}),
        buckets,
      });
    }
  }

  return groups.length > 0 ? { groups, fetchedAt } : undefined;
}

function defaultProbeAgyQuota(executable: string, env: NodeJS.ProcessEnv): Promise<AntigravityQuotaSnapshot | undefined> {
  return new Promise((resolve) => {
    execFile(
      executable,
      ["-p", "/quota", "--output-format", "json", "--print-timeout", "15s"],
      { env, timeout: QUOTA_PROBE_TIMEOUT_MS, maxBuffer: 256 * 1024, windowsHide: true },
      (error, stdout) => {
        if (error) {
          resolve(undefined);
          return;
        }
        resolve(parseAntigravityQuotaOutput(stdout));
      },
    );
  });
}

/**
 * Antigravity CLI（agy）按需安装与更新管理器：
 * 复用官方安装脚本与 `agy update`，并提供带缓存的版本号与实时额度探测。
 */
export class AntigravityRuntimeInstaller {
  private taskPromise: Promise<AntigravityRuntimeStatus> | undefined;
  private versionCache: { executable: string; version?: string; checkedAt: number } | undefined;
  private quotaCache: { executable: string; snapshot?: AntigravityQuotaSnapshot; checkedAt: number } | undefined;
  private quotaInFlight: Promise<AntigravityQuotaSnapshot | undefined> | undefined;

  constructor(private readonly options: AntigravityRuntimeInstallerOptions = {}) {}

  get installing(): boolean {
    return Boolean(this.taskPromise);
  }

  /** 登录或登出后清理额度缓存，确保下次读取立即反映最新账号状态。 */
  clearQuotaCache(): void {
    this.quotaCache = undefined;
  }


  async getStatus(forceProbe = false): Promise<AntigravityRuntimeStatus> {
    const env = this.options.env ?? process.env;
    const platform = this.options.platform ?? process.platform;
    const found = findAntigravityExecutable(env, platform);
    if (!found) {
      return {
        installed: false,
        source: "none",
        displayCommand: "agy (未安装)",
        installing: this.installing,
      };
    }

    const now = this.options.now?.() ?? Date.now();
    let version = this.versionCache?.executable === found.executable
      && !forceProbe
      && now - this.versionCache.checkedAt < VERSION_CACHE_TTL_MS
      ? this.versionCache.version
      : undefined;
    if (version === undefined && (forceProbe || this.versionCache?.executable !== found.executable || now - this.versionCache.checkedAt >= VERSION_CACHE_TTL_MS)) {
      version = await (this.options.probeVersion ?? defaultProbeAgyVersion)(found.executable);
      this.versionCache = { executable: found.executable, version, checkedAt: now };
    }

    return {
      installed: true,
      source: found.source,
      executable: found.executable,
      ...(version ? { version } : {}),
      displayCommand: version ? `agy ${version}` : found.executable,
      installing: this.installing,
    };
  }

  /**
   * 通过官方 CLI `agy -p "/quota" --output-format json` 按需获取实时额度。
   * 仅用户主动打开额度浮层或点刷新时调用；自带 15s 缓存与单飞锁，避免并发重复启动子进程。
   */
  async getQuota(forceRefresh = false): Promise<AntigravityQuotaSnapshot | undefined> {
    const env = this.options.env ?? process.env;
    const platform = this.options.platform ?? process.platform;
    const found = findAntigravityExecutable(env, platform);
    if (!found) return undefined;

    const now = this.options.now?.() ?? Date.now();
    if (
      !forceRefresh
      && this.quotaCache?.executable === found.executable
      && now - this.quotaCache.checkedAt < QUOTA_CACHE_TTL_MS
    ) {
      return this.quotaCache.snapshot;
    }

    if (this.quotaInFlight) {
      return this.quotaInFlight;
    }

    const probe = this.options.probeQuota
      ? this.options.probeQuota(found.executable)
      : defaultProbeAgyQuota(found.executable, env);

    this.quotaInFlight = probe;
    try {
      const snapshot = await probe;
      this.quotaCache = {
        executable: found.executable,
        snapshot,
        checkedAt: this.options.now?.() ?? Date.now(),
      };
      return snapshot;
    } finally {
      if (this.quotaInFlight === probe) {
        this.quotaInFlight = undefined;
      }
    }
  }

  install(): Promise<AntigravityRuntimeStatus> {
    if (this.taskPromise) return this.taskPromise;
    const promise = this.runInstallOrUpdate("install");
    this.taskPromise = promise;
    void promise.then(
      () => { if (this.taskPromise === promise) this.taskPromise = undefined; },
      () => { if (this.taskPromise === promise) this.taskPromise = undefined; },
    );
    return promise;
  }

  update(): Promise<AntigravityRuntimeStatus> {
    if (this.taskPromise) return this.taskPromise;
    const promise = this.runInstallOrUpdate("update");
    this.taskPromise = promise;
    void promise.then(
      () => { if (this.taskPromise === promise) this.taskPromise = undefined; },
      () => { if (this.taskPromise === promise) this.taskPromise = undefined; },
    );
    return promise;
  }

  private async runInstallOrUpdate(mode: "install" | "update"): Promise<AntigravityRuntimeStatus> {
    const platform = this.options.platform ?? process.platform;
    const env = this.options.env ?? process.env;
    const found = findAntigravityExecutable(env, platform);

    if (mode === "update" && found) {
      await this.runCommand(found.executable, ["update"], "antigravity_update_failed");
    } else if (platform === "win32") {
      await this.runCommand(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://antigravity.google/cli/install.ps1 | iex"],
        "antigravity_install_failed",
      );
    } else {
      await this.runCommand(
        "bash",
        ["-lc", "curl -fsSL https://antigravity.google/cli/install.sh | bash"],
        "antigravity_install_failed",
      );
    }

    this.versionCache = undefined;
    return this.getStatus(true);
  }

  private async runCommand(command: string, args: string[], errorCode: string): Promise<void> {
    const spawnCommand = this.options.spawnCommand ?? defaultSpawn;
    let child: ChildProcess;
    try {
      child = spawnCommand(command, args, {
        env: this.options.env ?? process.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      throw new Error(errorCode, { cause: error });
    }
    child.stdout?.on("data", () => undefined);
    child.stderr?.on("data", () => undefined);

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        reject(new Error(errorCode));
      }, this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

      child.once("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(errorCode, { cause: error }));
      });
      child.once("exit", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(errorCode));
      });
    });
  }
}
