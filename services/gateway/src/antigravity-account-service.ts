import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { spawnPlatformCommand, type PlatformSpawn } from "./platform-command.js";

const STATUS_CACHE_TTL_MS = 15_000;
const LOGIN_URL_TIMEOUT_MS = 15_000;
const LOGIN_SESSION_TTL_MS = 5 * 60_000;
const LOGIN_SUBMIT_TIMEOUT_MS = 20_000;
const MAX_OUTPUT_BUFFER_BYTES = 16 * 1024;
const MAX_CODE_INPUT_LENGTH = 4096;
const MAX_ACCOUNT_LABEL_LENGTH = 64;

// 与 AntigravityAcpProcess 保持一致的白名单，避免把 Gateway 密钥透传给登录子进程，
// 同时过滤 D-Bus 环境变量，确保 Linux 宿主机稳定落盘文件凭据。
const LOGIN_ENV_KEYS = new Set(
  "PATH PATHEXT COMSPEC SYSTEMROOT HOME USERPROFILE HOMEDRIVE HOMEPATH APPDATA LOCALAPPDATA XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME XDG_STATE_HOME XDG_RUNTIME_DIR TEMP TMP TMPDIR LANG LC_ALL HTTPS_PROXY HTTP_PROXY NO_PROXY SSL_CERT_FILE NODE_EXTRA_CA_CERTS"
    .split(" "),
);

export interface AntigravityPendingLogin {
  loginId: string;
  verificationUrl: string;
  expiresAt: string;
}

export interface AntigravityAccountStatus {
  installed: boolean;
  loggedIn: boolean;
  version?: string;
  tierName?: string;
  accountLabel?: string;
  pendingLogin?: AntigravityPendingLogin;
}

export interface AntigravityCachedAccountInfo {
  tierName?: string;
  accountLabel?: string;
}

interface AntigravityAccountInstaller {
  getStatus(forceProbe?: boolean): Promise<{ installed: boolean; executable?: string; version?: string }>;
  clearQuotaCache(): void;
}

interface AntigravityAccountRuntime {
  hasActiveTurn(): boolean;
  probeAuthStatus(): Promise<{ loggedIn: boolean; version?: string; tierName?: string }>;
  getCachedAccountTier?(): { name?: string; id?: string } | undefined;
  logout(): Promise<void>;
  resetAuthState(): void;
}

export interface AntigravityAccountServiceOptions {
  installer: AntigravityAccountInstaller;
  runtimeClient: AntigravityAccountRuntime;
  metadataFilePath?: string;
  command?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  spawn?: PlatformSpawn;
  now?: () => number;
  statusCacheTtlMs?: number;
  loginUrlTimeoutMs?: number;
  loginSessionTtlMs?: number;
  loginSubmitTimeoutMs?: number;
  onAuthChanged?: (event: "login" | "logout") => void;
}

interface ActiveLoginSession {
  loginId: string;
  verificationUrl: string;
  expiresAtMs: number;
  expiresAt: string;
  child: ChildProcess;
  timer: NodeJS.Timeout;
  submitting: boolean;
  outputTail: string;
  exitPromise: Promise<{ code: number | null; signal: NodeJS.Signals | null; error?: Error }>;
}

/**
 * 从 `agy acp --login` 输出中提取并校验 Google OAuth 授权链接。
 * 严格限定协议与域名为 https://accounts.google.com，防止异常输出被客户端直接打开。
 */
export function extractAntigravityLoginUrl(output: string): string | undefined {
  const matches = output.match(/https:\/\/accounts\.google\.com\/[^\s"'<>]+/g);
  if (!matches) return undefined;
  for (const raw of matches) {
    const cleaned = raw.replace(/[),.;]+$/, "");
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === "https:" && parsed.hostname === "accounts.google.com") {
        return parsed.href;
      }
    } catch {
      // 继续检查下一条匹配。
    }
  }
  return undefined;
}

function appendBoundedTail(current: string, chunk: Buffer | string): string {
  const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
  const combined = current + text;
  return combined.length > MAX_OUTPUT_BUFFER_BYTES
    ? combined.slice(-MAX_OUTPUT_BUFFER_BYTES)
    : combined;
}

function terminateChildProcess(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (child.pid && process.platform === "win32") {
    const killer = spawnPlatformCommand("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    killer.on("error", () => {
      try { child.kill(); } catch { /* ignore */ }
    });
    killer.on("exit", (code) => {
      if (code) {
        try { child.kill(); } catch { /* ignore */ }
      }
    });
  } else if (child.pid) {
    try { process.kill(-child.pid, "SIGKILL"); } catch {
      try { child.kill("SIGKILL"); } catch { /* ignore */ }
    }
  } else {
    try { child.kill("SIGKILL"); } catch { /* ignore */ }
  }
  child.stdin?.destroy();
}

/**
 * Antigravity CLI（agy）单宿主机账号授权管理器：
 * - 通过 `agy acp --login` 拉起 Google OAuth PKCE 终端授权流，不依赖宿主机桌面浏览器或本地回调端口；
 * - 同一时刻仅允许 1 个在途登录子进程，附带提取超时、等待总超时与关停清理，防止孤儿进程泄漏；
 * - 登录态探测具备短 TTL 缓存与单飞锁，避免页面重复刷新频繁拉起 ACP 子进程。
 */
export class AntigravityAccountService {
  private activeLogin?: ActiveLoginSession;
  private statusCache?: {
    expiresAt: number;
    value: { installed: boolean; loggedIn: boolean; version?: string; tierName?: string };
  };
  private statusInFlight?: Promise<{ installed: boolean; loggedIn: boolean; version?: string; tierName?: string }>;
  private accountLabel?: string;
  private stopped = false;

  constructor(private readonly options: AntigravityAccountServiceOptions) {
    this.accountLabel = this.loadAccountLabelFromDisk();
  }

  /** 零阻塞读取已缓存的套餐等级与账号备注，供额度汇总卡片直接复用，不额外拉起子进程。 */
  getCachedAccountInfo(): AntigravityCachedAccountInfo {
    const tierName = this.options.runtimeClient.getCachedAccountTier?.()?.name
      ?? this.statusCache?.value.tierName;
    return {
      ...(tierName ? { tierName } : {}),
      ...(this.accountLabel ? { accountLabel: this.accountLabel } : {}),
    };
  }

  /** 更新或清空当前登录账号的可选备注名称（仅存普通标签，不存凭据）。 */
  setAccountLabel(rawLabel: string): string | undefined {
    const normalized = normalizeAccountLabel(rawLabel);
    this.accountLabel = normalized;
    this.persistAccountLabel(normalized);
    return normalized;
  }

  async getStatus(forceRefresh = false): Promise<AntigravityAccountStatus> {
    this.expireStaleLogin();
    const base = await this.readAuthSnapshot(forceRefresh);
    const pending = this.currentPendingLogin();
    const tierName = base.loggedIn
      ? (base.tierName ?? this.options.runtimeClient.getCachedAccountTier?.()?.name)
      : undefined;
    return {
      installed: base.installed,
      loggedIn: base.loggedIn,
      ...(base.version ? { version: base.version } : {}),
      ...(tierName ? { tierName } : {}),
      ...(base.loggedIn && this.accountLabel ? { accountLabel: this.accountLabel } : {}),
      ...(pending ? { pendingLogin: pending } : {}),
    };
  }

  async startLogin(): Promise<AntigravityPendingLogin> {
    if (this.stopped) throw new Error("antigravity_account_closed");
    this.expireStaleLogin();

    const runtimeStatus = await this.options.installer.getStatus(false);
    if (!runtimeStatus.installed) {
      throw new Error("antigravity_not_installed");
    }
    if (this.options.runtimeClient.hasActiveTurn()) {
      throw new Error("antigravity_runtime_busy");
    }

    // 宿主机单登录态模式：重新发起登录前先回收旧的在途子进程，避免残留多个登录会话。
    this.disposeActiveLogin();

    const executable = this.resolveExecutable(runtimeStatus.executable);
    const env = this.buildLoginEnv();
    const cwd = this.options.cwd ?? homedir();
    const child = spawnPlatformCommand(executable, ["acp", "--login"], {
      cwd,
      env,
      stdio: "pipe",
      detached: process.platform !== "win32",
    }, this.options.spawn);

    let outputTail = "";
    const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null; error?: Error }>((resolve) => {
      let settled = false;
      const done = (result: { code: number | null; signal: NodeJS.Signals | null; error?: Error }) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      child.once("error", (error) => done({ code: null, signal: null, error }));
      child.once("exit", (code, signal) => done({ code, signal }));
    });

    const urlTimeoutMs = this.options.loginUrlTimeoutMs ?? LOGIN_URL_TIMEOUT_MS;
    const verificationUrl = await new Promise<string>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        child.stdout?.off("data", onChunk);
        child.stderr?.off("data", onChunk);
        fn();
      };
      const onChunk = (chunk: Buffer | string) => {
        outputTail = appendBoundedTail(outputTail, chunk);
        const url = extractAntigravityLoginUrl(outputTail);
        if (url) {
          finish(() => resolve(url));
        }
      };
      const timer = setTimeout(() => {
        finish(() => {
          terminateChildProcess(child);
          reject(new Error("antigravity_login_start_timeout"));
        });
      }, urlTimeoutMs);
      timer.unref?.();

      child.stdout?.on("data", onChunk);
      child.stderr?.on("data", onChunk);
      void exitPromise.then((result) => {
        finish(() => {
          if (result.error) {
            const code = (result.error as NodeJS.ErrnoException).code;
            reject(new Error(code === "ENOENT" ? "antigravity_not_installed" : "antigravity_login_start_failed"));
            return;
          }
          reject(new Error("antigravity_login_start_failed"));
        });
      });
    });

    if (this.stopped) {
      terminateChildProcess(child);
      throw new Error("antigravity_account_closed");
    }

    const nowMs = this.now();
    const sessionTtlMs = this.options.loginSessionTtlMs ?? LOGIN_SESSION_TTL_MS;
    const expiresAtMs = nowMs + sessionTtlMs;
    const loginId = randomUUID();
    const expiresAt = new Date(expiresAtMs).toISOString();

    const session: ActiveLoginSession = {
      loginId,
      verificationUrl,
      expiresAtMs,
      expiresAt,
      child,
      submitting: false,
      outputTail,
      exitPromise,
      timer: setTimeout(() => {
        if (this.activeLogin === session) {
          this.disposeActiveLogin();
        }
      }, sessionTtlMs),
    };
    session.timer.unref?.();

    const appendPostStartOutput = (chunk: Buffer | string) => {
      session.outputTail = appendBoundedTail(session.outputTail, chunk);
    };
    child.stdout?.on("data", appendPostStartOutput);
    child.stderr?.on("data", appendPostStartOutput);
    void exitPromise.then(() => {
      if (this.activeLogin === session && !session.submitting) {
        clearTimeout(session.timer);
        this.activeLogin = undefined;
      }
    });

    this.activeLogin = session;
    return { loginId, verificationUrl, expiresAt };
  }

  async submitLoginCode(
    loginId: string,
    rawCode: string,
    rawAccountLabel?: string,
  ): Promise<{ ok: true; loggedIn: true; accountLabel?: string }> {
    this.expireStaleLogin();
    const normalizedId = loginId.trim();
    const session = this.activeLogin;
    if (!session || session.loginId !== normalizedId) {
      throw new Error("antigravity_login_session_expired");
    }
    if (session.submitting) {
      throw new Error("antigravity_login_submitting");
    }
    const code = rawCode.trim();
    if (!code || code.length > MAX_CODE_INPUT_LENGTH || /[\r\n]/.test(code)) {
      throw new Error("antigravity_login_code_invalid");
    }
    const nextLabel = rawAccountLabel !== undefined
      ? normalizeAccountLabel(rawAccountLabel)
      : undefined;

    session.submitting = true;
    const submitTimeoutMs = this.options.loginSubmitTimeoutMs ?? LOGIN_SUBMIT_TIMEOUT_MS;
    try {
      const stdin = session.child.stdin;
      if (!stdin || stdin.destroyed || stdin.writableEnded) {
        throw new Error("antigravity_login_session_expired");
      }
      await new Promise<void>((resolve, reject) => {
        stdin.write(`${code}\n`, "utf8", (error) => {
          if (error) reject(new Error("antigravity_login_session_expired"));
          else resolve();
        });
      });
      stdin.end();

      const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null; error?: Error }>(
        (resolve, reject) => {
          const timer = setTimeout(() => {
            terminateChildProcess(session.child);
            reject(new Error("antigravity_login_submit_timeout"));
          }, submitTimeoutMs);
          timer.unref?.();
          void session.exitPromise.then((exitResult) => {
            clearTimeout(timer);
            resolve(exitResult);
          });
        },
      );

      if (result.error || result.code !== 0) {
        const tail = session.outputTail.toLowerCase();
        if (/(invalid_grant|invalid code|no authorization code|state mismatch|authorization code|token exchange|oauth)/.test(tail)) {
          throw new Error("antigravity_login_code_invalid");
        }
        throw new Error("antigravity_login_failed");
      }

      // 登录成功后立即重置运行时热待机、模型目录缓存与额度缓存，确保后续会话立刻使用新账号。
      if (rawAccountLabel !== undefined) {
        this.accountLabel = nextLabel;
        this.persistAccountLabel(nextLabel);
      }
      this.statusCache = undefined;
      this.options.runtimeClient.resetAuthState();
      this.options.installer.clearQuotaCache();
      this.options.onAuthChanged?.("login");
      return {
        ok: true,
        loggedIn: true,
        ...(this.accountLabel ? { accountLabel: this.accountLabel } : {}),
      };
    } finally {
      if (this.activeLogin === session) {
        this.disposeActiveLogin();
      } else {
        clearTimeout(session.timer);
        terminateChildProcess(session.child);
      }
    }
  }

  async cancelLogin(loginId?: string): Promise<void> {
    this.expireStaleLogin();
    const session = this.activeLogin;
    if (!session) return;
    if (loginId && session.loginId !== loginId.trim()) return;
    this.disposeActiveLogin();
  }

  async logout(): Promise<void> {
    if (this.options.runtimeClient.hasActiveTurn()) {
      throw new Error("antigravity_runtime_busy");
    }
    this.disposeActiveLogin();
    await this.options.runtimeClient.logout();
    this.accountLabel = undefined;
    this.persistAccountLabel(undefined);
    this.statusCache = undefined;
    this.options.installer.clearQuotaCache();
    this.options.onAuthChanged?.("logout");
  }

  shutdown(): void {
    this.stopped = true;
    this.disposeActiveLogin();
  }

  private async readAuthSnapshot(
    forceRefresh: boolean,
  ): Promise<{ installed: boolean; loggedIn: boolean; version?: string; tierName?: string }> {
    const now = this.now();
    if (!forceRefresh && this.statusCache && this.statusCache.expiresAt > now) {
      return this.statusCache.value;
    }
    if (this.statusInFlight) {
      return this.statusInFlight;
    }
    const task = (async () => {
      const runtimeStatus = await this.options.installer.getStatus(false);
      if (!runtimeStatus.installed) {
        const value = { installed: false, loggedIn: false };
        this.statusCache = { expiresAt: this.now() + (this.options.statusCacheTtlMs ?? STATUS_CACHE_TTL_MS), value };
        return value;
      }
      const auth = await this.options.runtimeClient.probeAuthStatus();
      const version = auth.version ?? runtimeStatus.version;
      const value = {
        installed: true,
        loggedIn: auth.loggedIn,
        ...(version ? { version } : {}),
        ...(auth.tierName ? { tierName: auth.tierName } : {}),
      };
      this.statusCache = { expiresAt: this.now() + (this.options.statusCacheTtlMs ?? STATUS_CACHE_TTL_MS), value };
      return value;
    })();
    this.statusInFlight = task;
    try {
      return await task;
    } finally {
      if (this.statusInFlight === task) {
        this.statusInFlight = undefined;
      }
    }
  }

  private loadAccountLabelFromDisk(): string | undefined {
    const filePath = this.options.metadataFilePath;
    if (!filePath) return undefined;
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw) as { accountLabel?: unknown };
      return typeof parsed.accountLabel === "string"
        ? normalizeAccountLabel(parsed.accountLabel)
        : undefined;
    } catch {
      return undefined;
    }
  }

  private persistAccountLabel(label: string | undefined): void {
    const filePath = this.options.metadataFilePath;
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const payload = label
        ? { accountLabel: label, updatedAt: new Date(this.now()).toISOString() }
        : { updatedAt: new Date(this.now()).toISOString() };
      fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    } catch {
      // 备注持久化失败不阻断登录/登出主流程。
    }
  }

  private resolveExecutable(installedExecutable?: string): string {
    const env = this.options.env ?? process.env;
    return this.options.command
      ?? (env.RCODING_ANTIGRAVITY_COMMAND?.trim() || installedExecutable || "agy");
  }

  private buildLoginEnv(): NodeJS.ProcessEnv {
    const source = this.options.env ?? process.env;
    const filtered: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(source)) {
      if (value !== undefined && LOGIN_ENV_KEYS.has(key.toUpperCase())) {
        filtered[key] = value;
      }
    }
    // 强制终端授权流，防止在带桌面环境的宿主机上意外拉起本地浏览器弹窗。
    filtered.BROWSER = "false";
    filtered.NO_BROWSER = "1";
    return filtered;
  }

  private currentPendingLogin(): AntigravityPendingLogin | undefined {
    const session = this.activeLogin;
    if (!session || session.submitting || session.expiresAtMs <= this.now()) return undefined;
    return {
      loginId: session.loginId,
      verificationUrl: session.verificationUrl,
      expiresAt: session.expiresAt,
    };
  }

  private expireStaleLogin(): void {
    const session = this.activeLogin;
    if (session && !session.submitting && session.expiresAtMs <= this.now()) {
      this.disposeActiveLogin();
    }
  }

  private disposeActiveLogin(): void {
    const session = this.activeLogin;
    if (!session) return;
    this.activeLogin = undefined;
    clearTimeout(session.timer);
    terminateChildProcess(session.child);
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }
}

function normalizeAccountLabel(raw: string): string | undefined {
  const cleaned = raw.trim();
  if (!cleaned) return undefined;
  if (/[\r\n]/.test(cleaned) || cleaned.length > MAX_ACCOUNT_LABEL_LENGTH) {
    throw new Error("antigravity_account_label_invalid");
  }
  return cleaned;
}
