import {
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

const FEISHU_APPROVAL_TOKEN_TTL_MS = 10 * 60 * 1_000;
const FEISHU_APPROVAL_SHORT_CODE_LIMIT = 1_000;

export type FeishuApprovalDecision = "accept" | "decline";

export interface FeishuApprovalActionContext {
  channelId: string;
  adminOpenId: string;
  adminChatId: string;
  sessionId: string;
  approvalId: string;
  decision: FeishuApprovalDecision;
}

export interface FeishuApprovalActorContext {
  channelId: string;
  adminOpenId: string;
  adminChatId: string;
  decision?: FeishuApprovalDecision;
}

interface SignedPayload {
  v: 1;
  c: string;
  a: string;
  h: string;
  s: string;
  p: string;
  d: FeishuApprovalDecision;
  e: number;
  n: string;
}

export interface FeishuApprovalTokenOptions {
  now?: () => number;
  createNonce?: () => string;
}

export interface FeishuApprovalTokenCodec {
  sign(context: FeishuApprovalActionContext): string;
  verify(
    token: string,
    actor: FeishuApprovalActorContext,
  ): FeishuApprovalActionContext | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePayload(value: unknown): SignedPayload | undefined {
  if (!isRecord(value)) return undefined;
  if (
    value.v !== 1
    || typeof value.c !== "string"
    || typeof value.a !== "string"
    || typeof value.h !== "string"
    || typeof value.s !== "string"
    || typeof value.p !== "string"
    || (value.d !== "accept" && value.d !== "decline")
    || typeof value.e !== "number"
    || !Number.isFinite(value.e)
    || typeof value.n !== "string"
  ) {
    return undefined;
  }
  return value as unknown as SignedPayload;
}

export class FeishuApprovalTokenService {
  private readonly key: Buffer;
  private readonly now: () => number;
  private readonly createNonce: () => string;

  constructor(key: Buffer, options: FeishuApprovalTokenOptions = {}) {
    if (key.length < 32) {
      throw new Error("feishu_approval_secret_invalid");
    }
    this.key = Buffer.from(key);
    this.now = options.now ?? Date.now;
    this.createNonce = options.createNonce
      ?? (() => randomBytes(12).toString("base64url"));
  }

  sign(context: FeishuApprovalActionContext): string {
    const payload: SignedPayload = {
      v: 1,
      c: context.channelId,
      a: context.adminOpenId,
      h: context.adminChatId,
      s: context.sessionId,
      p: context.approvalId,
      d: context.decision,
      e: this.now() + FEISHU_APPROVAL_TOKEN_TTL_MS,
      n: this.createNonce(),
    };
    const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const signature = this.signature(encoded);
    return `${encoded}.${signature}`;
  }

  verify(
    token: string,
    actor: FeishuApprovalActorContext,
  ): FeishuApprovalActionContext | undefined {
    if (typeof token !== "string" || token.length > 4_096) return undefined;
    const [encoded, signature, extra] = token.split(".");
    if (!encoded || !signature || extra !== undefined) return undefined;
    const expected = this.signature(encoded);
    const actualBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    if (
      actualBuffer.length !== expectedBuffer.length
      || !timingSafeEqual(actualBuffer, expectedBuffer)
    ) {
      return undefined;
    }
    let payload: SignedPayload | undefined;
    try {
      payload = parsePayload(JSON.parse(
        Buffer.from(encoded, "base64url").toString("utf8"),
      ));
    } catch {
      return undefined;
    }
    if (
      !payload
      || payload.e <= this.now()
      || payload.c !== actor.channelId
      || payload.a !== actor.adminOpenId
      || payload.h !== actor.adminChatId
      || (actor.decision !== undefined && payload.d !== actor.decision)
    ) {
      return undefined;
    }
    return {
      channelId: payload.c,
      adminOpenId: payload.a,
      adminChatId: payload.h,
      sessionId: payload.s,
      approvalId: payload.p,
      decision: payload.d,
    };
  }

  private signature(encodedPayload: string): string {
    return createHmac("sha256", this.key)
      .update(encodedPayload)
      .digest("base64url");
  }
}

export class LazyFeishuApprovalTokenService
  implements FeishuApprovalTokenCodec {
  private service?: FeishuApprovalTokenService;

  constructor(
    private readonly loadKey: () => Buffer,
    private readonly options: FeishuApprovalTokenOptions = {},
  ) {}

  sign(context: FeishuApprovalActionContext): string {
    return this.current().sign(context);
  }

  verify(
    token: string,
    actor: FeishuApprovalActorContext,
  ): FeishuApprovalActionContext | undefined {
    return this.current().verify(token, actor);
  }

  private current(): FeishuApprovalTokenService {
    // 默认安装不启用飞书时不创建额外密钥文件，首次授权时再初始化。
    this.service ??= new FeishuApprovalTokenService(
      this.loadKey(),
      this.options,
    );
    return this.service;
  }
}

export interface FeishuApprovalShortCodeEntry
  extends FeishuApprovalActionContext {
  code: string;
  expiresAt: string;
}

export interface FeishuApprovalShortCodeStoreOptions {
  now?: () => number;
  createCode?: () => string;
}

function defaultShortCode(): string {
  return randomBytes(6).toString("base64url").toUpperCase().slice(0, 8);
}

export class FeishuApprovalShortCodeStore {
  private readonly now: () => number;
  private readonly createCode: () => string;
  private readonly entries = new Map<string, FeishuApprovalShortCodeEntry>();

  constructor(options: FeishuApprovalShortCodeStoreOptions = {}) {
    this.now = options.now ?? Date.now;
    this.createCode = options.createCode ?? defaultShortCode;
  }

  get size(): number {
    this.prune();
    return this.entries.size;
  }

  create(context: FeishuApprovalActionContext): FeishuApprovalShortCodeEntry {
    this.prune();
    let code = "";
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const candidate = this.createCode().trim().toUpperCase();
      if (/^[A-Z0-9_-]{6,32}$/.test(candidate) && !this.entries.has(candidate)) {
        code = candidate;
        break;
      }
    }
    if (!code) throw new Error("feishu_approval_code_unavailable");
    while (this.entries.size >= FEISHU_APPROVAL_SHORT_CODE_LIMIT) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (!oldest) break;
      this.entries.delete(oldest);
    }
    const entry: FeishuApprovalShortCodeEntry = {
      ...context,
      code,
      expiresAt: new Date(
        this.now() + FEISHU_APPROVAL_TOKEN_TTL_MS,
      ).toISOString(),
    };
    this.entries.set(code, entry);
    return { ...entry };
  }

  consume(
    code: string,
    actor: FeishuApprovalActorContext,
  ): FeishuApprovalActionContext | undefined {
    this.prune();
    const normalized = code.trim().toUpperCase();
    const entry = this.entries.get(normalized);
    if (
      !entry
      || entry.channelId !== actor.channelId
      || entry.adminOpenId !== actor.adminOpenId
      || entry.adminChatId !== actor.adminChatId
      || (actor.decision !== undefined && entry.decision !== actor.decision)
    ) {
      return undefined;
    }
    this.entries.delete(normalized);
    return {
      channelId: entry.channelId,
      adminOpenId: entry.adminOpenId,
      adminChatId: entry.adminChatId,
      sessionId: entry.sessionId,
      approvalId: entry.approvalId,
      decision: entry.decision,
    };
  }

  private prune(): void {
    const now = this.now();
    for (const [code, entry] of this.entries) {
      if (Date.parse(entry.expiresAt) <= now) this.entries.delete(code);
    }
  }
}
