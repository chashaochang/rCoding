import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFile, spawn as defaultSpawn, type ChildProcess, type spawn } from "node:child_process";

export const CODEX_PACKAGE_NAME = "@openai/codex";
export const CODEX_RECOMMENDED_VERSION = "0.169.0";
const DEFAULT_INSTALL_TIMEOUT_MS = 5 * 60 * 1_000;
const VERSION_PROBE_TIMEOUT_MS = 4_000;
const LATEST_VERSION_TTL_MS = 10 * 60 * 1_000;

const validVersion = (value: unknown): value is string =>
  typeof value === "string" && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(value);

export function parseCliVersionOutput(raw: string): string | undefined {
  const match = raw.match(/(?:^|[^\w.])v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)\b/i);
  return match?.[1];
}

export function probeCodexCliVersion(
  executable: string,
  argumentPrefix: readonly string[] = [],
  timeoutMs = VERSION_PROBE_TIMEOUT_MS,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      executable,
      [...argumentPrefix, "--version"],
      { timeout: timeoutMs, maxBuffer: 64 * 1024, windowsHide: true },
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

export interface ManagedCodexEntry {
  cliPath: string;
  version: string;
}

export interface CodexRuntimeInstallerOptions {
  spawnCommand?: typeof spawn;
  installTimeoutMs?: number;
  now?: () => number;
}

interface PackageManifest {
  name?: unknown;
  version?: unknown;
  bin?: string | Record<string, unknown>;
}

/**
 * 同步读取 Gateway 托管目录中已安装的 @openai/codex 入口，供配置加载与按需解析复用。
 */
export function findManagedCodexCliEntrySync(runtimeDir: string): ManagedCodexEntry | undefined {
  if (!runtimeDir?.trim()) return undefined;
  try {
    const currentPath = path.join(runtimeDir, "current.json");
    const current = JSON.parse(fs.readFileSync(currentPath, "utf8")) as { version?: unknown };
    if (!validVersion(current.version)) return undefined;
    const versionDir = path.join(runtimeDir, "versions", current.version);
    return resolveCodexBinInRootSync(versionDir, current.version);
  } catch {
    return undefined;
  }
}

function resolveCodexBinInRootSync(rootDirectory: string, expectedVersion?: string): ManagedCodexEntry | undefined {
  try {
    const packageDir = path.join(rootDirectory, "node_modules", "@openai", "codex");
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageDir, "package.json"), "utf8"),
    ) as PackageManifest;
    if (manifest.name !== CODEX_PACKAGE_NAME || !validVersion(manifest.version)) {
      return undefined;
    }
    if (expectedVersion && manifest.version !== expectedVersion) {
      return undefined;
    }
    const configuredBin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.codex;
    if (typeof configuredBin !== "string" || !configuredBin.trim()) {
      return undefined;
    }
    const cliPath = path.resolve(packageDir, configuredBin);
    if (!fs.existsSync(cliPath)) {
      return undefined;
    }
    return { cliPath, version: manifest.version };
  } catch {
    return undefined;
  }
}

/**
 * Codex 可选运行时安装器：按需将 @openai/codex 安装到用户级插件目录，
 * 与 Gateway npm 主包解耦，避免主包升级覆盖或强迫未使用的用户下载大体积二进制。
 */
export class CodexRuntimeInstaller {
  private installPromise: Promise<ManagedCodexEntry> | undefined;
  private latestVersionCache: { version: string; checkedAt: number } | undefined;

  constructor(
    readonly runtimeDir: string,
    private readonly options: CodexRuntimeInstallerOptions = {},
  ) {}

  get installing(): boolean {
    return Boolean(this.installPromise);
  }

  findInstalledSync(): ManagedCodexEntry | undefined {
    return findManagedCodexCliEntrySync(this.runtimeDir);
  }

  async isInstalled(): Promise<boolean> {
    return Boolean(this.findInstalledSync());
  }

  /** 查询 npm 上 @openai/codex 最新版本（默认缓存 10 分钟，避免频繁联网）。 */
  async checkLatestVersion(force = false): Promise<string | undefined> {
    const now = this.options.now?.() ?? Date.now();
    if (!force && this.latestVersionCache && now - this.latestVersionCache.checkedAt < LATEST_VERSION_TTL_MS) {
      return this.latestVersionCache.version;
    }
    try {
      const raw = await this.runNpm(["view", `${CODEX_PACKAGE_NAME}@latest`, "version", "--json"], this.runtimeDir, true);
      const parsed = JSON.parse(raw.trim());
      if (validVersion(parsed)) {
        this.latestVersionCache = { version: parsed, checkedAt: now };
        return parsed;
      }
    } catch {
      // 离线或镜像异常时不阻断主流程。
    }
    return this.latestVersionCache?.version;
  }

  /** 在 Gateway 内一键更新托管版 Codex 到 npm 最新版本。 */
  async updateToLatest(): Promise<ManagedCodexEntry> {
    const latest = await this.checkLatestVersion(true);
    if (!latest) {
      throw new Error("codex_update_check_failed");
    }
    return this.ensureInstalled(latest);
  }

  /**
   * 按需安装指定版本（默认 Gateway 验收版本）的 @openai/codex。
   * 使用单飞锁与临时目录原子切换，防止并发重复安装或半成品污染。
   */
  ensureInstalled(version = CODEX_RECOMMENDED_VERSION): Promise<ManagedCodexEntry> {
    if (!validVersion(version)) {
      return Promise.reject(new Error("codex_install_invalid_version"));
    }
    if (this.installPromise) {
      return this.installPromise;
    }
    const promise = this.installVersion(version);
    this.installPromise = promise;
    void promise.then(
      () => this.clearInstallPromise(promise),
      () => this.clearInstallPromise(promise),
    );
    return promise;
  }

  /** 卸载托管目录中的 Codex 运行时以释放磁盘空间。 */
  async remove(): Promise<boolean> {
    if (this.installPromise) {
      throw new Error("codex_install_in_progress");
    }
    const existed = Boolean(this.findInstalledSync());
    await rm(path.join(this.runtimeDir, "current.json"), { force: true });
    await rm(path.join(this.runtimeDir, "versions"), { recursive: true, force: true });
    return existed;
  }

  private clearInstallPromise(promise: Promise<ManagedCodexEntry>): void {
    if (this.installPromise === promise) {
      this.installPromise = undefined;
    }
  }

  private async installVersion(version: string): Promise<ManagedCodexEntry> {
    const existing = this.findInstalledSync();
    if (existing && existing.version === version) {
      return existing;
    }

    const versionsDir = path.join(this.runtimeDir, "versions");
    const targetDir = path.join(versionsDir, version);
    const alreadyInVersionDir = resolveCodexBinInRootSync(targetDir, version);
    if (alreadyInVersionDir) {
      await this.writeCurrentVersion(version);
      return alreadyInVersionDir;
    }

    const stagingDir = path.join(versionsDir, `.${version}.staging-${randomUUID()}`);
    let promoted = false;
    try {
      await mkdir(stagingDir, { recursive: true });
      await writeFile(
        path.join(stagingDir, "package.json"),
        JSON.stringify({ name: "rcoding-codex-runtime", private: true, type: "module" }, null, 2),

      );
      await this.runNpm(
        ["install", "--no-save", "--package-lock=false", "--no-audit", "--no-fund", `${CODEX_PACKAGE_NAME}@${version}`],
        stagingDir,
      );
      const stagedEntry = resolveCodexBinInRootSync(stagingDir, version);
      if (!stagedEntry) {
        throw new Error("codex_install_invalid");
      }
      await rm(targetDir, { recursive: true, force: true });
      await rename(stagingDir, targetDir);
      promoted = true;

      const installed = resolveCodexBinInRootSync(targetDir, version);
      if (!installed) {
        throw new Error("codex_install_invalid");
      }
      await this.writeCurrentVersion(version);
      return installed;
    } catch (error) {
      if (
        error instanceof Error
        && (error.message === "codex_install_failed" || error.message === "codex_install_invalid")
      ) {
        throw error;
      }
      throw new Error("codex_install_failed", { cause: error });
    } finally {
      if (!promoted) {
        await rm(stagingDir, { recursive: true, force: true });
      }
    }
  }

  private async writeCurrentVersion(version: string): Promise<void> {
    await mkdir(this.runtimeDir, { recursive: true });
    const now = this.options.now?.() ?? Date.now();
    const temporary = path.join(this.runtimeDir, `.current-${randomUUID()}.json`);
    try {
      await writeFile(temporary, JSON.stringify({ version, installedAt: now }), { mode: 0o600 });
      await rename(temporary, path.join(this.runtimeDir, "current.json"));
    } finally {
      await rm(temporary, { force: true });
    }
  }

  private async runNpm(args: string[], cwd: string, capture = false): Promise<string> {
    await mkdir(cwd, { recursive: true });
    const spawnCommand = this.options.spawnCommand ?? defaultSpawn;
    const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
    let child: ChildProcess;
    try {
      child = spawnCommand(npmCommand, args, {
        cwd,
        env: { ...process.env, npm_config_update_notifier: "false" },
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      throw new Error("codex_install_failed", { cause: error });
    }

    // 持续消费输出防止管道阻塞，但不落日志避免泄露镜像凭据。
    let output = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      if (capture) output = (output + chunk.toString("utf8")).slice(0, 4096);
    });
    child.stderr?.on("data", () => undefined);

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        reject(new Error("codex_install_failed"));
      }, this.options.installTimeoutMs ?? DEFAULT_INSTALL_TIMEOUT_MS);

      child.once("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error("codex_install_failed", { cause: error }));
      });
      child.once("exit", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error("codex_install_failed"));
      });
    });
    return output;
  }
}

export async function readManagedCodexVersion(runtimeDir: string): Promise<string | undefined> {
  try {
    const content = JSON.parse(await readFile(path.join(runtimeDir, "current.json"), "utf8")) as { version?: unknown };
    return validVersion(content.version) ? content.version : undefined;
  } catch {
    return undefined;
  }
}
