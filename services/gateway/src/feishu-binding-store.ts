import { randomBytes } from "node:crypto";

const FEISHU_BINDING_TTL_MS = 10 * 60 * 1_000;
const FEISHU_BINDING_LIMIT = 20;

export interface FeishuBindingCode {
  code: string;
  channelId: string;
  createdAt: string;
  expiresAt: string;
}

export interface FeishuBindingStoreOptions {
  now?: () => number;
  createCode?: () => string;
}

function defaultBindingCode(): string {
  return randomBytes(6).toString("base64url").toUpperCase().slice(0, 8);
}

export class FeishuBindingStore {
  private readonly now: () => number;
  private readonly createCode: () => string;
  private readonly bindings = new Map<string, FeishuBindingCode>();

  constructor(options: FeishuBindingStoreOptions = {}) {
    this.now = options.now ?? Date.now;
    this.createCode = options.createCode ?? defaultBindingCode;
  }

  get size(): number {
    this.prune();
    return this.bindings.size;
  }

  create(channelId: string): FeishuBindingCode {
    this.prune();
    let code = "";
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const candidate = this.createCode().trim().toUpperCase();
      if (/^[A-Z0-9_-]{6,32}$/.test(candidate) && !this.bindings.has(candidate)) {
        code = candidate;
        break;
      }
    }
    if (!code) {
      throw new Error("feishu_binding_code_unavailable");
    }
    while (this.bindings.size >= FEISHU_BINDING_LIMIT) {
      const oldest = this.bindings.keys().next().value as string | undefined;
      if (!oldest) break;
      this.bindings.delete(oldest);
    }
    const now = this.now();
    const binding: FeishuBindingCode = {
      code,
      channelId,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + FEISHU_BINDING_TTL_MS).toISOString(),
    };
    this.bindings.set(code, binding);
    return { ...binding };
  }

  consume(
    code: string,
    expectedChannelId?: string,
  ): FeishuBindingCode | undefined {
    this.prune();
    const normalized = code.trim().toUpperCase();
    const binding = this.bindings.get(normalized);
    if (!binding || (
      expectedChannelId !== undefined
      && binding.channelId !== expectedChannelId
    )) {
      return undefined;
    }
    this.bindings.delete(normalized);
    return { ...binding };
  }

  private prune(): void {
    const now = this.now();
    for (const [code, binding] of this.bindings) {
      if (Date.parse(binding.expiresAt) <= now) {
        this.bindings.delete(code);
      }
    }
  }
}
