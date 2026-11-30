import { createHash } from "node:crypto";
import type { DeepSeekHarnessProviderConfig } from "./provider-config.js";

const MAX_IDENTITIES = 128;
const MAX_COOKIE_BYTES = 16 * 1024;
const MAX_COOKIE_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const AUTH_FAILURE = "DSH Token 无效或已失效，请填写当前 DSH 启动链接中的 Token。";

export interface DeepSeekHarnessAuthOptions {
  fetch?: typeof fetch;
  requestTimeoutMs?: number;
  now?: () => number;
}

export function harnessAuthKey(config: DeepSeekHarnessProviderConfig): string {
  return createHash("sha256").update(JSON.stringify([
    config.id, config.baseUrl?.replace(/\/+$/, ""), config.authToken ?? "",
  ])).digest("hex");
}

/** 启动 Token 只用于根路径登录；业务 HTTP/WS 使用同一 authority 绑定的 Cookie。 */
export class DeepSeekHarnessAuth {
  private readonly cookies = new Map<string, { value: string; expiresAt: number }>();
  private readonly pending = new Map<string, Promise<string | undefined>>();

  constructor(private readonly options: DeepSeekHarnessAuthOptions = {}) {}

  invalidate(config: DeepSeekHarnessProviderConfig, cookie: string | undefined): void {
    const key = harnessAuthKey(config);
    if (this.cookies.get(key)?.value === cookie) this.cookies.delete(key);
  }

  async cookie(config: DeepSeekHarnessProviderConfig): Promise<string | undefined> {
    if (!config.authToken?.trim()) return undefined;
    const key = harnessAuthKey(config);
    const cached = this.cookies.get(key);
    if (cached && cached.expiresAt > this.now()) {
      this.cookies.delete(key); this.cookies.set(key, cached);
      return cached.value;
    }
    const pending = this.pending.get(key);
    if (pending) return pending;
    if (this.pending.size >= MAX_IDENTITIES) throw new Error("DSH 认证请求过多，请稍后重试。");
    const query = this.exchange(config).then((entry) => {
      this.cookies.delete(key); this.cookies.set(key, entry);
      while (this.cookies.size > MAX_IDENTITIES) this.cookies.delete(this.cookies.keys().next().value!);
      return entry.value;
    });
    this.pending.set(key, query);
    try { return await query; } finally { this.pending.delete(key); }
  }

  async fetch(config: DeepSeekHarnessProviderConfig, path: string, init: RequestInit = {}): Promise<Response> {
    const baseUrl = config.baseUrl?.trim().replace(/\/+$/, "");
    if (!baseUrl) throw new Error("DeepSeek Harness 远程 Provider 缺少 baseUrl");
    // 只在明确的未认证响应后换票，业务错误与连接中断绝不重发写请求。
    for (let attempt = 0; attempt < 2; attempt++) {
      init.signal?.throwIfAborted();
      const cookie = await this.cookie(config);
      const headers = new Headers(init.headers);
      if (cookie) headers.set("Cookie", cookie);
      const timeout = AbortSignal.timeout(this.options.requestTimeoutMs ?? 5000);
      const response = await (this.options.fetch ?? fetch)(`${baseUrl}${path}`, {
        ...init, headers, redirect: "manual",
        signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
      });
      if (response.status !== 401) return response;
      await response.body?.cancel();
      if (!config.authToken) throw new Error("DSH 需要认证，请填写 DSH 启动链接中的 Token。");
      this.invalidate(config, cookie);
      if (attempt === 1) throw new Error(AUTH_FAILURE);
    }
    throw new Error(AUTH_FAILURE);
  }

  private now(): number { return this.options.now?.() ?? Date.now(); }

  private async exchange(config: DeepSeekHarnessProviderConfig): Promise<{ value: string; expiresAt: number }> {
    const url = new URL(`${config.baseUrl!.replace(/\/+$/, "")}/`);
    url.searchParams.set("token", config.authToken!.trim());
    let response: Response;
    try {
      response = await (this.options.fetch ?? fetch)(url.toString(), {
        method: "GET", redirect: "manual", headers: { Accept: "text/html" },
        signal: AbortSignal.timeout(this.options.requestTimeoutMs ?? 5000),
      });
    } catch {
      // fetch 错误可能含完整请求 URL；认证阶段只输出固定文案。
      throw new Error("DSH 认证连接失败，请检查地址和 Token。");
    }
    await response.body?.cancel();
    if (response.status !== 303) throw new Error(AUTH_FAILURE);
    const values = response.headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
    const raw = values.find((value) => /^dsh-auth-[A-Za-z0-9_-]+=/.test(value));
    if (!raw || Buffer.byteLength(raw) > MAX_COOKIE_BYTES) throw new Error("DSH 认证未返回有效登录 Cookie。");
    const value = raw.split(";", 1)[0]!;
    if (!/^dsh-auth-[A-Za-z0-9_-]+=[A-Za-z0-9_.-]+$/.test(value)) throw new Error("DSH 认证 Cookie 格式无效。");
    const maxAge = /(?:^|;)\s*Max-Age=(\d+)/i.exec(raw)?.[1];
    const expires = /(?:^|;)\s*Expires=([^;]+)/i.exec(raw)?.[1];
    const expiresAt = maxAge ? this.now() + Number(maxAge) * 1000 : expires ? Date.parse(expires) : this.now() + 3600000;
    if (!Number.isFinite(expiresAt) || expiresAt <= this.now()) throw new Error(AUTH_FAILURE);
    return { value, expiresAt: Math.min(expiresAt, this.now() + MAX_COOKIE_AGE_MS) };
  }
}
