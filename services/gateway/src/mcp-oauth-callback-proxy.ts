import { randomBytes } from "node:crypto";
import http from "node:http";
import { MCP_OAUTH_SESSION_TTL_MS } from "./mcp-oauth-policy.js";

// Codex 新版使用 /callback；旧版路径仍可用，提交时始终与登记路径精确匹配。
const CALLBACK_PATH_PATTERN = /^\/callback(?:\/[A-Za-z0-9_-]{8,128})?$/;
const DEFAULT_MAX_ENTRIES = 64;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_CALLBACK_URL_LENGTH = 8 * 1024;

interface McpOauthCallbackProxyOptions {
  now?: () => number;
  ttlMs?: number;
  maxEntries?: number;
  timeoutMs?: number;
  maxResponseBytes?: number;
  createSessionId?: () => string;
}

interface ActiveCallbackSession {
  serverName: string;
  scope: string;
  serverKey: string;
  redirectOrigin: string;
  redirectHostname: string;
  redirectPort: number;
  redirectPathname: string;
  state: string;
  expiresAt: number;
}

export interface McpOauthCallbackRegistration {
  callbackSessionId: string;
  manualCallbackRequired: true;
}

export class McpOauthCallbackProxy {
  private readonly activeSessions = new Map<string, ActiveCallbackSession>();
  private readonly sessionByServer = new Map<string, string>();
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly createSessionId: () => string;

  constructor(options: McpOauthCallbackProxyOptions = {}) {
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? MCP_OAUTH_SESSION_TTL_MS;
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxResponseBytes =
      options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.createSessionId =
      options.createSessionId ?? (() => randomBytes(18).toString("base64url"));
  }

  registerAuthorizationUrl(
    serverName: string,
    authorizationUrl: string,
    scope = "",
  ): McpOauthCallbackRegistration {
    const normalizedServerName = serverName.trim();
    if (!normalizedServerName) {
      throw new Error("MCP Server 名称不能为空");
    }
    const authorization = parseHttpUrl(
      authorizationUrl,
      "MCP 授权地址无效",
    );
    const redirectValue = authorization.searchParams.get("redirect_uri");
    if (!redirectValue) {
      throw new Error("MCP 授权地址缺少 redirect_uri");
    }
    const stateValues = authorization.searchParams.getAll("state");
    const state = stateValues.length === 1 ? stateValues[0]?.trim() ?? "" : "";
    if (!state) {
      throw new Error("MCP 授权地址缺少 state");
    }
    const redirect = parseLoopbackRedirectUrl(redirectValue);

    this.removeExpired();
    const serverKey = JSON.stringify([scope, normalizedServerName]);
    const previousSessionId = this.sessionByServer.get(serverKey);
    if (previousSessionId) {
      this.activeSessions.delete(previousSessionId);
      this.sessionByServer.delete(serverKey);
    }
    if (this.activeSessions.size >= this.maxEntries) {
      throw new Error("MCP 授权请求过多，请稍后重试");
    }

    let callbackSessionId = this.createSessionId().trim();
    if (!callbackSessionId || this.activeSessions.has(callbackSessionId)) {
      callbackSessionId = randomBytes(18).toString("base64url");
    }
    this.activeSessions.set(callbackSessionId, {
      serverName: normalizedServerName,
      scope,
      serverKey,
      redirectOrigin: redirect.origin,
      redirectHostname: normalizeLoopbackHostname(redirect.hostname),
      redirectPort: parseRequiredPort(redirect),
      redirectPathname: redirect.pathname,
      state,
      expiresAt: this.now() + this.ttlMs,
    });
    this.sessionByServer.set(serverKey, callbackSessionId);
    return { callbackSessionId, manualCallbackRequired: true };
  }

  async submitCallback(
    callbackSessionId: string,
    callbackUrl: string,
    options: {
      scope?: string;
      complete?: (serverName: string, forward: () => Promise<void>) => Promise<void>;
    } = {},
  ): Promise<void> {
    this.removeExpired();
    const normalizedSessionId = callbackSessionId.trim();
    const session = this.activeSessions.get(normalizedSessionId);
    if (!session || session.expiresAt <= this.now()) {
      this.deleteSession(normalizedSessionId, session);
      throw new Error("MCP OAuth 回调会话已失效，请重新发起授权");
    }
    if (session.scope !== (options.scope ?? "")) {
      throw new Error("MCP OAuth 回调会话不属于当前来源，请切回发起授权的来源");
    }
    if (typeof callbackUrl !== "string" || callbackUrl.length > MAX_CALLBACK_URL_LENGTH) {
      throw new Error("MCP OAuth 回调地址格式不正确");
    }
    const submitted = parseLoopbackCallbackUrl(callbackUrl);
    if (
      submitted.origin !== session.redirectOrigin
      || submitted.pathname !== session.redirectPathname
    ) {
      throw new Error("MCP OAuth 回调地址与当前授权不一致");
    }
    const stateValues = submitted.searchParams.getAll("state");
    if (stateValues.length !== 1 || stateValues[0] !== session.state) {
      throw new Error("MCP OAuth 回调 state 与当前授权不一致");
    }
    if (
      !submitted.searchParams.has("code")
      && !submitted.searchParams.has("error")
    ) {
      throw new Error("MCP OAuth 回调地址缺少 code 或 error");
    }

    // 只有完整校验通过后才消费会话，输入错误时允许用户修正并再次提交。
    this.deleteSession(normalizedSessionId, session);
    const forward = () => this.forward(session, `${submitted.pathname}${submitted.search}`);
    if (options.complete) await options.complete(session.serverName, forward);
    else await forward();
  }

  private async forward(
    session: ActiveCallbackSession,
    path: string,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finishReject = (error: Error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      const request = http.request(
        {
          hostname: session.redirectHostname,
          port: session.redirectPort,
          path,
          method: "GET",
          headers: {
            Host: `${formatHostHeader(session.redirectHostname)}:${session.redirectPort}`,
            Connection: "close",
          },
        },
        (response) => {
          let size = 0;
          response.on("data", (chunk: Buffer | string) => {
            size += Buffer.byteLength(chunk);
            if (size > this.maxResponseBytes) {
              response.destroy(new Error("MCP OAuth 回调响应过大"));
            }
          });
          response.once("error", finishReject);
          response.once("end", () => {
            if (settled) return;
            const statusCode = response.statusCode ?? 502;
            if (statusCode < 200 || statusCode >= 400) {
              finishReject(
                new Error(`Codex 处理 MCP OAuth 回调失败（HTTP ${statusCode}）`),
              );
              return;
            }
            settled = true;
            resolve();
          });
        },
      );
      request.setTimeout(this.timeoutMs, () => {
        request.destroy(new Error("MCP OAuth 回调处理超时"));
      });
      request.once("error", finishReject);
      request.end();
    });
  }

  private removeExpired(): void {
    const current = this.now();
    for (const [sessionId, session] of this.activeSessions) {
      if (session.expiresAt <= current) {
        this.deleteSession(sessionId, session);
      }
    }
  }

  private deleteSession(
    sessionId: string,
    session: ActiveCallbackSession | undefined,
  ): void {
    this.activeSessions.delete(sessionId);
    if (session && this.sessionByServer.get(session.serverKey) === sessionId) {
      this.sessionByServer.delete(session.serverKey);
    }
  }
}

function parseHttpUrl(value: string, message: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(message);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(message);
  }
  return parsed;
}

function parseLoopbackRedirectUrl(value: string): URL {
  const parsed = parseHttpUrl(value, "MCP OAuth redirect_uri 格式不正确");
  if (
    parsed.protocol !== "http:"
    || !isLoopbackHostname(parsed.hostname)
    || parsed.username
    || parsed.password
    || parsed.search
    || parsed.hash
  ) {
    throw new Error("MCP OAuth 只接受 Codex 本机回调地址");
  }
  parseRequiredPort(parsed);
  if (!CALLBACK_PATH_PATTERN.test(parsed.pathname)) {
    throw new Error("MCP OAuth 本机回调路径无效");
  }
  return parsed;
}

function parseLoopbackCallbackUrl(value: string): URL {
  const parsed = parseHttpUrl(value.trim(), "MCP OAuth 回调地址格式不正确");
  if (
    parsed.protocol !== "http:"
    || !isLoopbackHostname(parsed.hostname)
    || parsed.username
    || parsed.password
    || parsed.hash
  ) {
    throw new Error("MCP OAuth 回调地址必须是浏览器地址栏中的本机地址");
  }
  parseRequiredPort(parsed);
  if (!CALLBACK_PATH_PATTERN.test(parsed.pathname)) {
    throw new Error("MCP OAuth 回调路径无效");
  }
  return parsed;
}

function parseRequiredPort(url: URL): number {
  const port = Number.parseInt(url.port, 10);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("MCP OAuth 本机回调端口无效");
  }
  return port;
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = normalizeLoopbackHostname(hostname);
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1";
}

function normalizeLoopbackHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, "");
}

function formatHostHeader(hostname: string): string {
  return hostname.includes(":") ? `[${hostname}]` : hostname;
}
