import type { ChildProcess } from "node:child_process";
import { Readable, Writable } from "node:stream";
import {
  client, ndJsonStream, PROTOCOL_VERSION, RequestError,
  type ClientConnection, type ClientContext, type InitializeResponse,
  type RequestPermissionRequest, type RequestPermissionResponse, type SessionNotification,
} from "@agentclientprotocol/sdk";
import { spawnPlatformCommand, type PlatformSpawn } from "./platform-command.js";

export const DEVECO_ACP_MESSAGE_LIMIT = 4 * 1024 * 1024;
export const DEVECO_ACP_REQUEST_TIMEOUT = 15_000;
export const DEVECO_ACP_SESSION_OPEN_TIMEOUT = 30_000;
const STDERR_TAIL_LIMIT = 4096;
// DEVECO_RUNTIME（如 deveco-studio）决定 CLI 的运行模式；缺失时 CLI 只返回降级模型目录（deveco/glm-5）。
const envKeys = new Set("PATH PATHEXT COMSPEC SYSTEMROOT HOME USERPROFILE HOMEDRIVE HOMEPATH APPDATA LOCALAPPDATA XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME XDG_STATE_HOME XDG_RUNTIME_DIR TEMP TMP TMPDIR LANG LC_ALL HTTPS_PROXY HTTP_PROXY NO_PROXY SSL_CERT_FILE NODE_EXTRA_CA_CERTS DEVECO_RUNTIME".split(" "));

const messages = {
  missing: "Gateway 找不到 DevEco Code CLI（deveco），请确认本机已安装 DevEco Code。",
  startup: "无法启动 DevEco Code CLI 或协商 ACP 协议，请检查 DevEco Code 版本。",
  auth: "请先登录 DevEco Code，再使用该 Provider。",
  closed: "DevEco Code 连接已中断，无法确认本轮是否完成。",
  timeout: "DevEco Code 响应超时。",
  cancelled: "DevEco Code 任务已停止。",
  resume: "DevEco Code 无法恢复原会话；原历史仍可查看。",
  busy: "DevEco Code 当前会话或 CLI 容量已满，请稍后再试。",
  failed: "DevEco Code 未能完成请求。",
  max_tokens: "DevEco Code 本轮回复达到最大输出长度限制。",
  max_turn_requests: "DevEco Code 本轮工具调用次数达到上限。",
  refusal: "DevEco Code 拒绝处理该请求。",
  limit: "DevEco Code 本轮输出超出 Gateway 限制。",
} as const;

export class DevecoCodeError extends Error {
  constructor(readonly code: keyof typeof messages) { super(messages[code]); }
}

export function devecoCodeError(error: unknown, fallback: keyof typeof messages): DevecoCodeError {
  if (error instanceof DevecoCodeError) return error;
  if (error instanceof RequestError && error.code === RequestError.authRequired().code) {
    return new DevecoCodeError("auth");
  }
  return new DevecoCodeError(fallback);
}

interface ProcessHandlers {
  update(notification: SessionNotification): void;
  permission(request: RequestPermissionRequest, signal: AbortSignal): Promise<RequestPermissionResponse>;
  close(): void;
}

export const cancelPermission: RequestPermissionResponse = { outcome: { outcome: "cancelled" } };

export class DevecoCodeAcpProcess {
  private readonly connection: ClientConnection;
  private readonly child: ChildProcess;
  private closed?: DevecoCodeError;
  private readonly spawned: Promise<void>;
  private stderrTail = "";
  private handlers: ProcessHandlers;

  constructor(command: string, cwd: string, handlers: ProcessHandlers, spawn?: PlatformSpawn) {
    this.handlers = handlers;
    // 保留 CLI 登录目录与渲染环境，不把 Gateway 的 Token 或 Provider 密钥整个传给子进程。
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => envKeys.has(key.toUpperCase())));
    // deveco acp 默认走 stdio；--skip-agreement 避免 CLI 在协议流上等待交互确认。
    const args = ["acp", "--skip-agreement"];
    const child = this.child = spawnPlatformCommand(command, args, {
      cwd, env, stdio: "pipe", detached: process.platform !== "win32",
    }, spawn);
    this.spawned = new Promise((resolve, reject) => {
      child.once("spawn", resolve);
      child.on("error", (error: NodeJS.ErrnoException) => {
        const reason = new DevecoCodeError(error.code === "ENOENT" ? "missing" : "startup");
        reject(reason);
        this.close(reason);
      });
    });
    // 防止 spawn 报错早于 initialize() await 时触发未捕获的 Promise rejection。
    this.spawned.catch(() => {});
    child.once("exit", () => this.close());
    // 保留有界 stderr 尾部用于服务端排障，避免无界缓存或完全丢失错误线索。
    child.stderr!.on("data", (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      this.stderrTail = (this.stderrTail + text).slice(-STDERR_TAIL_LIMIT);
    });
    this.connection = client({ name: "rcoding-gateway" })

      .onNotification("session/update", ({ params }) => this.handlers.update(params))
      .onRequest("session/request_permission", ({ params, signal }) => this.handlers.permission(params, signal))
      .connect(ndJsonStream(
        Writable.toWeb(child.stdin!) as unknown as WritableStream<Uint8Array>,
        Readable.toWeb(child.stdout!) as unknown as ReadableStream<Uint8Array>,
        { maxMessageBytes: DEVECO_ACP_MESSAGE_LIMIT },
      ));
    this.connection.signal.addEventListener("abort", () => this.close(), { once: true });
  }

  /** 将热待机进程移交给具体会话槽位时替换回调，避免重新拉起子进程。 */
  setHandlers(handlers: ProcessHandlers): void {
    this.handlers = handlers;
  }

  get alive(): boolean { return this.closed === undefined; }

  get recentStderr(): string { return this.stderrTail.trim(); }

  async initialize(): Promise<InitializeResponse> {
    await this.spawned;
    const result = await this.call((agent) => agent.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      clientInfo: { name: "rcoding-gateway", version: "1" },

      clientCapabilities: { session: {} },
    }));
    if (result?.protocolVersion !== PROTOCOL_VERSION) throw new DevecoCodeError("startup");
    return result;
  }

  async call<T>(call: (agent: ClientContext) => Promise<T>, timeout = DEVECO_ACP_REQUEST_TIMEOUT): Promise<T> {
    if (this.closed) throw this.closed;
    const timer = setTimeout(() => this.close(new DevecoCodeError("timeout")), timeout);
    try { return await call(this.connection.agent); }
    catch (error) { throw this.closed ?? error; }
    finally { clearTimeout(timer); }
  }

  close(error = new DevecoCodeError("closed")): void {
    if (this.closed) return;
    this.closed = error;
    this.connection.close(error);
    const child = this.child;
    if (child.pid && process.platform === "win32") {
      const killer = spawnPlatformCommand("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      killer.on("error", () => child.kill());
      killer.on("exit", (code) => { if (code) child.kill(); });
    } else if (child.pid) {
      // 独立进程组会一起回收 CLI 拉起的子进程。
      try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill(); }
    }
    child.stdin?.destroy();
    child.stdout?.destroy();
    child.stderr?.destroy();
    this.handlers.close();
  }
}
