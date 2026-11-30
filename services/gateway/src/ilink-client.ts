import { randomBytes } from "node:crypto";

export const ILINK_BASE_URL = "https://ilinkai.weixin.qq.com";

const ILINK_APP_ID = "bot";
const ILINK_APP_CLIENT_VERSION = String((2 << 16) | (2 << 8));
const CHANNEL_VERSION = "2.2.0";
const DEFAULT_TIMEOUT_MS = 15_000;
const LONG_POLL_TIMEOUT_MS = 35_000;

const ENDPOINTS = {
  qrCode: "ilink/bot/get_bot_qrcode",
  qrStatus: "ilink/bot/get_qrcode_status",
  updates: "ilink/bot/getupdates",
  sendMessage: "ilink/bot/sendmessage",
} as const;

export interface IlinkCredentials {
  accountId: string;
  token: string;
  baseUrl: string;
  userId?: string;
}

export interface IlinkQrCode {
  qrCode: string;
  scanContent: string;
  baseUrl: string;
}

export interface IlinkQrStatus {
  status: "wait" | "scaned" | "scaned_but_redirect" | "expired" | "confirmed";
  redirectBaseUrl?: string;
  credentials?: IlinkCredentials;
}

export interface IlinkUpdateResult {
  syncCursor: string;
  contextTokens: Record<string, string>;
  timedOut?: boolean;
}

export interface IlinkSendResult {
  success: boolean;
  messageId?: string;
  errorCode?: string;
  retryable?: boolean;
  upstreamCode?: number;
}

export interface IlinkClientOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  randomUin?: () => string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function validateBaseUrl(value: string): string {
  try {
    const url = new URL(value);
    const allowedHost = url.hostname === "weixin.qq.com"
      || url.hostname.endsWith(".weixin.qq.com");
    if (
      url.protocol !== "https:"
      || !allowedHost
      || url.username
      || url.password
    ) {
      throw new Error("ilink_base_url_invalid");
    }
    return url.toString().replace(/\/$/, "");
  } catch (error) {
    if (error instanceof Error && error.message === "ilink_base_url_invalid") {
      throw error;
    }
    throw new Error("ilink_base_url_invalid");
  }
}

function randomWechatUin(): string {
  const value = randomBytes(4).readUInt32BE(0).toString();
  return Buffer.from(value, "utf-8").toString("base64");
}

function mapIlinkError(payload: Record<string, unknown>): IlinkSendResult {
  const ret = numberValue(payload.ret);
  const errorCode = numberValue(payload.errcode);
  const message = stringValue(payload.errmsg).toLocaleLowerCase();
  const upstreamCode = errorCode && errorCode !== 0 ? errorCode : ret;
  if (ret === -14 || errorCode === -14) {
    return {
      success: false,
      errorCode: "ilink_session_expired",
      retryable: false,
      upstreamCode,
    };
  }
  if ((ret ?? 0) !== 0 || (errorCode ?? 0) !== 0) {
    // -2 是通用失败，不能据此判断限流或登录失效；只归类明确的上游语义。
    const code = /(?:context[ _-]?token|context|上下文)(?:\s+is)?[ :_-]*(?:expir|invalid|过期|失效)|(?:expired|invalid)[ :_-]+context(?:[ _-]?token)?\b/.test(message)
      ? "ilink_context_expired"
      : /rate.?limit|too (?:many|frequent)|freq.*limit|频率|限流|频繁|quota.*exceed/.test(message)
        ? "ilink_rate_limited"
        : /(?:message|text|content).*(?:too long|length|limit)|内容过长|文本过长/.test(message)
          ? "ilink_message_too_long"
          : /invalid (?:param|request)|参数/.test(message)
            ? "ilink_invalid_request"
            : "ilink_send_failed";
    return {
      success: false,
      errorCode: code,
      retryable: code === "ilink_send_failed" || code === "ilink_rate_limited",
      upstreamCode,
    };
  }
  return {
    success: true,
    messageId: stringValue(payload.msg_id) || undefined,
  };
}

export class IlinkClient {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly randomUin: () => string;

  constructor(options: IlinkClientOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.randomUin = options.randomUin ?? randomWechatUin;
  }

  async createQrCode(botType = "3"): Promise<IlinkQrCode> {
    if (!/^\d{1,3}$/.test(botType)) {
      throw new Error("ilink_bot_type_invalid");
    }
    const baseUrl = validateBaseUrl(ILINK_BASE_URL);
    const payload = await this.getJson(
      baseUrl,
      `${ENDPOINTS.qrCode}?bot_type=${encodeURIComponent(botType)}`,
      this.timeoutMs,
    );
    const qrCode = stringValue(payload.qrcode);
    const scanContent = stringValue(payload.qrcode_img_content) || qrCode;
    if (!qrCode) {
      throw new Error("ilink_qr_code_missing");
    }
    return {
      qrCode,
      scanContent,
      baseUrl,
    };
  }

  async getQrStatus(qrCode: string, baseUrl: string): Promise<IlinkQrStatus> {
    if (!qrCode.trim()) {
      throw new Error("ilink_qr_code_required");
    }
    const normalizedBaseUrl = validateBaseUrl(baseUrl);
    const payload = await this.getJson(
      normalizedBaseUrl,
      `${ENDPOINTS.qrStatus}?qrcode=${encodeURIComponent(qrCode.trim())}`,
      this.timeoutMs,
    );
    const rawStatus = stringValue(payload.status) || "wait";
    if (
      rawStatus !== "wait"
      && rawStatus !== "scaned"
      && rawStatus !== "scaned_but_redirect"
      && rawStatus !== "expired"
      && rawStatus !== "confirmed"
    ) {
      throw new Error("ilink_qr_status_invalid");
    }
    if (rawStatus === "scaned_but_redirect") {
      const redirectHost = stringValue(payload.redirect_host);
      return {
        status: rawStatus,
        redirectBaseUrl: redirectHost
          ? validateBaseUrl(`https://${redirectHost}`)
          : undefined,
      };
    }
    if (rawStatus !== "confirmed") {
      return { status: rawStatus };
    }

    const accountId = stringValue(payload.ilink_bot_id);
    const token = stringValue(payload.bot_token);
    if (!accountId || !token) {
      throw new Error("ilink_credentials_incomplete");
    }
    return {
      status: "confirmed",
      credentials: {
        accountId,
        token,
        baseUrl: validateBaseUrl(
          stringValue(payload.baseurl) || normalizedBaseUrl,
        ),
        userId: stringValue(payload.ilink_user_id) || undefined,
      },
    };
  }

  async getUpdates(
    credentials: IlinkCredentials,
    syncCursor = "",
    signal?: AbortSignal,
  ): Promise<IlinkUpdateResult> {
    let payload: Record<string, unknown>;
    try {
      payload = await this.postJson(credentials, ENDPOINTS.updates,
        { get_updates_buf: syncCursor }, LONG_POLL_TIMEOUT_MS, signal);
    } catch (error) {
      if (!signal?.aborted && error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        return { syncCursor, contextTokens: {}, timedOut: true };
      }
      throw error;
    }
    const result = mapIlinkError(payload);
    if (!result.success) {
      throw new Error(result.errorCode ?? "ilink_updates_failed");
    }
    const contextTokens: Record<string, string> = {};
    const messages = Array.isArray(payload.msgs) ? payload.msgs : [];
    for (const rawMessage of messages) {
      const message = asRecord(rawMessage);
      const userId = stringValue(message.from_user_id);
      const contextToken = stringValue(message.context_token);
      if (userId && contextToken) {
        contextTokens[userId] = contextToken;
      }
    }
    return {
      syncCursor: stringValue(payload.get_updates_buf) || syncCursor,
      contextTokens,
    };
  }

  async sendText(input: {
    credentials: IlinkCredentials;
    recipientId: string;
    text: string;
    contextToken?: string;
    clientId: string;
  }): Promise<IlinkSendResult> {
    const recipientId = input.recipientId.trim();
    const text = input.text;
    const clientId = input.clientId.trim();
    if (!recipientId) {
      throw new Error("ilink_recipient_required");
    }
    if (!text.trim()) {
      throw new Error("ilink_message_required");
    }
    if (!clientId) {
      throw new Error("ilink_client_id_required");
    }
    const message: Record<string, unknown> = {
      from_user_id: "",
      to_user_id: recipientId,
      client_id: clientId,
      message_type: 2,
      message_state: 2,
      item_list: [{ type: 1, text_item: { text } }],
    };
    if (input.contextToken?.trim()) {
      message.context_token = input.contextToken.trim();
    }
    const payload = await this.postJson(
      input.credentials,
      ENDPOINTS.sendMessage,
      { msg: message },
      this.timeoutMs,
    );
    return mapIlinkError(payload);
  }

  private async getJson(
    baseUrl: string,
    endpoint: string,
    timeoutMs: number,
  ): Promise<Record<string, unknown>> {
    const response = await this.fetchImpl(`${baseUrl}/${endpoint}`, {
      method: "GET",
      headers: {
        "iLink-App-Id": ILINK_APP_ID,
        "iLink-App-ClientVersion": ILINK_APP_CLIENT_VERSION,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    return await this.parseResponse(response, endpoint);
  }

  private async postJson(
    credentials: IlinkCredentials,
    endpoint: string,
    payload: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const baseUrl = validateBaseUrl(credentials.baseUrl);
    if (!credentials.token.trim() || !credentials.accountId.trim()) {
      throw new Error("ilink_credentials_missing");
    }
    const body = JSON.stringify({
      ...payload,
      base_info: { channel_version: CHANNEL_VERSION },
    });
    const response = await this.fetchImpl(`${baseUrl}/${endpoint}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(body, "utf-8")),
        "authorizationtype": "ilink_bot_token",
        authorization: `Bearer ${credentials.token}`,
        "x-wechat-uin": this.randomUin(),
        "ilink-app-id": ILINK_APP_ID,
        "ilink-app-clientversion": ILINK_APP_CLIENT_VERSION,
      },
      body,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    });
    return await this.parseResponse(response, endpoint);
  }

  private async parseResponse(
    response: Response,
    endpoint: string,
  ): Promise<Record<string, unknown>> {
    const text = await response.text();
    if (!response.ok) {
      if (response.status === 429) throw new Error("ilink_rate_limited");
      throw new Error(`ilink_http_error:${endpoint}:${response.status}`);
    }
    try {
      const payload: unknown = JSON.parse(text);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("ilink_response_invalid");
      return payload as Record<string, unknown>;
    } catch {
      throw new Error("ilink_response_invalid");
    }
  }
}
