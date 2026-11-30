import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  CHANNEL_PLUGIN_HOST_API_VERSION,
} from "./channel-plugin-protocol.js";
import {
  parsePluginToGatewayMessage,
  validateGatewayToPluginMessage,
  type ChannelPluginRequestInput,
  type GatewayToPluginMessage,
  type PluginResponseMessage,
  type PluginToGatewayEventMessage,
} from "./channel-plugin-ipc.js";

const RESTART_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const;
const MAX_DIAGNOSTIC_LINES = 50;

export interface ChannelPluginChildProcess {
  connected: boolean;
  stderr?: {
    on(event: "data", listener: (chunk: Buffer | string) => void): unknown;
  } | null;
  on(event: "message", listener: (message: unknown) => void): unknown;
  once(
    event: "exit",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
  send(message: unknown, callback?: (error: Error | null) => void): boolean;
  kill(signal?: NodeJS.Signals): boolean;
  disconnect(): void;
}

export type ChannelPluginWorkerStatus =
  | "stopped"
  | "starting"
  | "ready"
  | "restarting"
  | "error";

export interface ChannelPluginWorkerSnapshot {
  status: ChannelPluginWorkerStatus;
  restartAttempt: number;
  pendingRequestCount: number;
  protocolErrorCount: number;
  diagnostics: string[];
}

export interface ChannelPluginWorkerOptions {
  entryPath: string;
  forkProcess?: (entryPath: string) => ChannelPluginChildProcess;
  requestTimeoutMs?: number;
  handshakeTimeoutMs?: number;
  maxPendingRequests?: number;
  scheduleRestart?: (callback: () => void, delayMs: number) => unknown;
  clearRestart?: (handle: unknown) => void;
  onEvent?: (event: PluginToGatewayEventMessage) => void;
  onStatus?: (snapshot: ChannelPluginWorkerSnapshot) => void;
}

interface PendingRequest {
  kind: "ready" | "response";
  resolve: (value: PluginResponseMessage | undefined) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

function defaultForkProcess(entryPath: string): ChannelPluginChildProcess {
  return fork(entryPath, [], {
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
}

export function channelPluginRestartDelayMs(
  attempt: number,
): number | undefined {
  if (!Number.isInteger(attempt) || attempt < 1) {
    return undefined;
  }
  return RESTART_DELAYS_MS[attempt - 1];
}

export class ChannelPluginWorker {
  private readonly entryPath: string;
  private readonly forkProcess: (entryPath: string) => ChannelPluginChildProcess;
  private readonly requestTimeoutMs: number;
  private readonly handshakeTimeoutMs: number;
  private readonly maxPendingRequests: number;
  private readonly scheduleRestart: (callback: () => void, delayMs: number) => unknown;
  private readonly clearRestart: (handle: unknown) => void;
  private readonly onEvent?: (event: PluginToGatewayEventMessage) => void;
  private readonly onStatus?: (snapshot: ChannelPluginWorkerSnapshot) => void;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly diagnostics: string[] = [];
  private child?: ChannelPluginChildProcess;
  private restartHandle?: unknown;
  private desiredRunning = false;
  private status: ChannelPluginWorkerStatus = "stopped";
  private restartAttempt = 0;
  private protocolErrorCount = 0;

  constructor(options: ChannelPluginWorkerOptions) {
    this.entryPath = options.entryPath;
    this.forkProcess = options.forkProcess ?? defaultForkProcess;
    this.requestTimeoutMs = Math.max(1, options.requestTimeoutMs ?? 15_000);
    this.handshakeTimeoutMs = Math.max(1, options.handshakeTimeoutMs ?? 10_000);
    this.maxPendingRequests = Math.max(1, options.maxPendingRequests ?? 64);
    this.scheduleRestart = options.scheduleRestart
      ?? ((callback, delayMs) => setTimeout(callback, delayMs));
    this.clearRestart = options.clearRestart
      ?? ((handle) => clearTimeout(handle as NodeJS.Timeout));
    this.onEvent = options.onEvent;
    this.onStatus = options.onStatus;
  }

  snapshot(): ChannelPluginWorkerSnapshot {
    return {
      status: this.status,
      restartAttempt: this.restartAttempt,
      pendingRequestCount: this.pending.size,
      protocolErrorCount: this.protocolErrorCount,
      diagnostics: [...this.diagnostics],
    };
  }

  async start(): Promise<void> {
    if (this.desiredRunning && (this.status === "starting" || this.status === "ready")) {
      return;
    }
    this.desiredRunning = true;
    if (this.restartHandle !== undefined) {
      this.clearRestart(this.restartHandle);
      this.restartHandle = undefined;
    }
    await this.spawnAndHandshake();
  }

  async request(input: ChannelPluginRequestInput): Promise<PluginResponseMessage> {
    if (this.status !== "ready" || !this.child?.connected) {
      throw new Error("channel_plugin_worker_not_ready");
    }
    if (this.pending.size >= this.maxPendingRequests) {
      throw new Error("channel_plugin_pending_limit_reached");
    }
    const requestId = randomUUID();
    const message = validateGatewayToPluginMessage({ ...input, requestId });
    return await new Promise<PluginResponseMessage>((resolve, reject) => {
      this.registerPending(
        requestId,
        "response",
        this.requestTimeoutMs,
        (value) => resolve(value as PluginResponseMessage),
        reject,
      );
      this.send(message, requestId);
    });
  }

  async stop(): Promise<void> {
    this.desiredRunning = false;
    if (this.restartHandle !== undefined) {
      this.clearRestart(this.restartHandle);
      this.restartHandle = undefined;
    }
    this.rejectAllPending(new Error("channel_plugin_worker_stopped"));
    const child = this.child;
    this.child = undefined;
    this.setStatus("stopped");
    if (!child) {
      return;
    }
    if (child.connected) {
      const shutdown = validateGatewayToPluginMessage({
        type: "shutdown",
        requestId: randomUUID(),
      });
      try {
        child.send(shutdown, () => undefined);
      } catch {
        // 关闭路径不依赖插件确认，避免异常 worker 阻塞 Gateway 退出。
      }
      child.disconnect();
    }
    child.kill("SIGTERM");
  }

  private async spawnAndHandshake(): Promise<void> {
    this.setStatus(this.restartAttempt > 0 ? "restarting" : "starting");
    const child = this.forkProcess(this.entryPath);
    this.child = child;
    child.on("message", (message) => this.handleMessage(message, child));
    child.once("exit", (code, signal) => this.handleExit(child, code, signal));
    child.stderr?.on("data", (chunk) => this.captureDiagnostic(chunk));

    if (this.pending.size >= this.maxPendingRequests) {
      throw new Error("channel_plugin_pending_limit_reached");
    }
    const requestId = randomUUID();
    const initialize = validateGatewayToPluginMessage({
      type: "initialize",
      requestId,
      apiVersion: CHANNEL_PLUGIN_HOST_API_VERSION,
    });
    await new Promise<void>((resolve, reject) => {
      this.registerPending(
        requestId,
        "ready",
        this.handshakeTimeoutMs,
        () => resolve(),
        reject,
      );
      this.send(initialize, requestId);
    });
  }

  private registerPending(
    requestId: string,
    kind: PendingRequest["kind"],
    timeoutMs: number,
    resolve: PendingRequest["resolve"],
    reject: PendingRequest["reject"],
  ): void {
    const timer = setTimeout(() => {
      this.pending.delete(requestId);
      reject(new Error(
        kind === "ready"
          ? "channel_plugin_handshake_timeout"
          : "channel_plugin_request_timeout",
      ));
    }, timeoutMs);
    this.pending.set(requestId, { kind, resolve, reject, timer });
  }

  private send(message: GatewayToPluginMessage, requestId: string): void {
    const child = this.child;
    if (!child?.connected) {
      this.rejectPending(requestId, new Error("channel_plugin_worker_not_ready"));
      return;
    }
    try {
      const accepted = child.send(message, (error) => {
        if (error) {
          this.rejectPending(requestId, new Error("channel_plugin_send_failed"));
        }
      });
      if (!accepted) {
        this.rejectPending(requestId, new Error("channel_plugin_send_failed"));
      }
    } catch {
      this.rejectPending(requestId, new Error("channel_plugin_send_failed"));
    }
  }

  private handleMessage(
    rawMessage: unknown,
    source: ChannelPluginChildProcess,
  ): void {
    if (source !== this.child) {
      return;
    }
    let message;
    try {
      message = parsePluginToGatewayMessage(rawMessage);
    } catch {
      this.protocolErrorCount += 1;
      this.emitStatus();
      return;
    }
    if (message.type === "ready") {
      const pending = this.pending.get(message.requestId);
      if (!pending || pending.kind !== "ready") {
        this.protocolErrorCount += 1;
        this.emitStatus();
        return;
      }
      this.resolvePending(message.requestId, undefined);
      this.setStatus("ready");
      return;
    }
    if (message.type === "response") {
      const pending = this.pending.get(message.requestId);
      if (!pending || pending.kind !== "response") {
        this.protocolErrorCount += 1;
        this.emitStatus();
        return;
      }
      this.resolvePending(message.requestId, message);
      return;
    }
    try {
      this.onEvent?.(message);
    } catch {
      // 业务事件观察器不能反向破坏插件进程生命周期。
    }
  }

  private handleExit(
    source: ChannelPluginChildProcess,
    _code: number | null,
    _signal: NodeJS.Signals | null,
  ): void {
    if (source !== this.child) {
      return;
    }
    this.child = undefined;
    this.rejectAllPending(new Error("channel_plugin_worker_exited"));
    if (!this.desiredRunning) {
      this.setStatus("stopped");
      return;
    }
    this.restartAttempt += 1;
    const delay = channelPluginRestartDelayMs(this.restartAttempt);
    if (delay === undefined) {
      this.setStatus("error");
      return;
    }
    this.setStatus("restarting");
    this.restartHandle = this.scheduleRestart(() => {
      this.restartHandle = undefined;
      if (!this.desiredRunning) {
        return;
      }
      void this.spawnAndHandshake().catch(() => undefined);
    }, delay);
  }

  private captureDiagnostic(chunk: Buffer | string): void {
    for (const line of chunk.toString().split(/\r?\n/u)) {
      const trimmed = line.trim();
      if (trimmed.length === 0) {
        continue;
      }
      this.diagnostics.push(trimmed.slice(0, 1_000));
    }
    while (this.diagnostics.length > MAX_DIAGNOSTIC_LINES) {
      this.diagnostics.shift();
    }
    this.emitStatus();
  }

  private resolvePending(
    requestId: string,
    value: PluginResponseMessage | undefined,
  ): void {
    const pending = this.pending.get(requestId);
    if (!pending) {
      return;
    }
    this.pending.delete(requestId);
    clearTimeout(pending.timer);
    pending.resolve(value);
    this.emitStatus();
  }

  private rejectPending(requestId: string, error: Error): void {
    const pending = this.pending.get(requestId);
    if (!pending) {
      return;
    }
    this.pending.delete(requestId);
    clearTimeout(pending.timer);
    pending.reject(error);
    this.emitStatus();
  }

  private rejectAllPending(error: Error): void {
    for (const requestId of [...this.pending.keys()]) {
      this.rejectPending(requestId, error);
    }
  }

  private setStatus(status: ChannelPluginWorkerStatus): void {
    this.status = status;
    this.emitStatus();
  }

  private emitStatus(): void {
    try {
      this.onStatus?.(this.snapshot());
    } catch {
      // 状态观察器只用于诊断和 UI，不参与 worker 控制流。
    }
  }
}
