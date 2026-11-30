import {
  CodexAppServerRequestError,
  type CodexAccountRateLimitsResponse,
  type CodexAccountReadResponse,
  type CodexAccountUsageResponse,
} from "./codex-app-server-client.js";

const ACCOUNT_CACHE_TTL_MS = 15_000;

interface CodexAccountClient {
  onNotification(listener: (message: { method: string }) => void): () => void;
  readAccount(): Promise<CodexAccountReadResponse>;
  readAccountRateLimits(): Promise<CodexAccountRateLimitsResponse>;
  readAccountUsage(): Promise<CodexAccountUsageResponse>;
}

export interface GatewayCodexRateLimitWindow {
  usedPercent: number;
  windowDurationMins?: number;
  resetsAt?: number;
}

export interface GatewayCodexRateLimit {
  id: string;
  name?: string;
  planType?: string;
  primary?: GatewayCodexRateLimitWindow;
  secondary?: GatewayCodexRateLimitWindow;
  reachedType?: string;
  spendControlReached?: boolean;
}

export interface GatewayCodexAccountUsage {
  supported: boolean;
  accountType?: string;
  planType?: string;
  requiresOpenaiAuth: boolean;
  rateLimits: GatewayCodexRateLimit[];
  resetCreditsAvailable?: number;
  summary: {
    lifetimeTokens?: number;
    peakDailyTokens?: number;
    longestRunningTurnSec?: number;
    currentStreakDays?: number;
    longestStreakDays?: number;
  };
  dailyUsage: Array<{ startDate: string; tokens: number }>;
  fetchedAt: string;
}

interface CacheEntry {
  expiresAt: number;
  value: GatewayCodexAccountUsage;
}

export class CodexAccountService {
  private cache?: CacheEntry;
  private cachedEmail?: string;
  private refreshInFlight?: Promise<GatewayCodexAccountUsage>;
  private readonly unsubscribeNotification: () => void;

  constructor(
    private readonly client: CodexAccountClient,
    private readonly options: { now?: () => number } = {},
  ) {
    this.unsubscribeNotification = client.onNotification((message) => {
      if (
        message.method === "account/rateLimits/updated"
        || message.method === "account/updated"
      ) {
        this.cache = undefined;
        if (message.method === "account/updated") {
          this.cachedEmail = undefined;
        }
      }
    });
  }

  /** 返回最近一次账号读取中缓存的邮箱（仅用于额度汇总展示，不写入 account-usage 快照）。 */
  getCachedEmail(): string | undefined {
    return this.cachedEmail;
  }

  dispose(): void {
    this.unsubscribeNotification();
  }

  async getSnapshot(forceRefresh = false): Promise<GatewayCodexAccountUsage> {
    const now = this.options.now?.() ?? Date.now();
    if (!forceRefresh && this.cache && this.cache.expiresAt > now) {
      return this.cache.value;
    }
    if (this.refreshInFlight) {
      return await this.refreshInFlight;
    }
    const refresh = this.loadSnapshot(now);
    this.refreshInFlight = refresh;
    try {
      return await refresh;
    } finally {
      if (this.refreshInFlight === refresh) {
        this.refreshInFlight = undefined;
      }
    }
  }

  private async loadSnapshot(now: number): Promise<GatewayCodexAccountUsage> {
    const account = await this.client.readAccount();
    const accountType = text(account.account?.type);
    this.cachedEmail = text(account.account?.email)?.slice(0, 256);
    const planType = text(account.account?.planType);
    let rateLimits: CodexAccountRateLimitsResponse = {};
    let usage: CodexAccountUsageResponse = {};
    let supported = true;

    try {
      [rateLimits, usage] = await Promise.all([
        this.client.readAccountRateLimits(),
        this.client.readAccountUsage(),
      ]);
    } catch (error) {
      if (!isUnsupported(error)) throw error;
      supported = false;
    }

    const snapshot: GatewayCodexAccountUsage = {
      supported,
      accountType,
      planType,
      requiresOpenaiAuth: account.requiresOpenaiAuth === true,
      rateLimits: supported ? normalizeRateLimits(rateLimits) : [],
      resetCreditsAvailable: supported
        ? integer(asRecord(rateLimits.rateLimitResetCredits).availableCount)
        : undefined,
      summary: supported ? normalizeUsageSummary(usage.summary) : {},
      dailyUsage: supported ? normalizeDailyUsage(usage.dailyUsageBuckets) : [],
      fetchedAt: new Date(now).toISOString(),
    };
    this.cache = { expiresAt: now + ACCOUNT_CACHE_TTL_MS, value: snapshot };
    return snapshot;
  }
}

function normalizeRateLimits(
  response: CodexAccountRateLimitsResponse,
): GatewayCodexRateLimit[] {
  const byId = response.rateLimitsByLimitId;
  const entries: Array<[string, Record<string, unknown>]> =
    byId && Object.keys(byId).length > 0
      ? Object.entries(byId)
      : [[
          text(asRecord(response.rateLimits).limitId) ?? "codex",
          response.rateLimits ?? {},
        ]];
  return entries.map(([fallbackId, raw]) => {
    const record = asRecord(raw);
    return {
      id: text(record.limitId) ?? fallbackId,
      name: text(record.limitName),
      planType: text(record.planType),
      primary: normalizeWindow(record.primary),
      secondary: normalizeWindow(record.secondary),
      reachedType: text(record.rateLimitReachedType),
      spendControlReached:
        typeof record.spendControlReached === "boolean"
          ? record.spendControlReached
          : undefined,
    };
  });
}

function normalizeWindow(value: unknown): GatewayCodexRateLimitWindow | undefined {
  const record = asRecord(value);
  const usedPercent = integer(record.usedPercent);
  if (usedPercent === undefined) return undefined;
  return {
    usedPercent: Math.max(0, Math.min(100, usedPercent)),
    windowDurationMins: integer(record.windowDurationMins),
    resetsAt: integer(record.resetsAt),
  };
}

function normalizeUsageSummary(value: unknown): GatewayCodexAccountUsage["summary"] {
  const record = asRecord(value);
  return {
    lifetimeTokens: integer(record.lifetimeTokens),
    peakDailyTokens: integer(record.peakDailyTokens),
    longestRunningTurnSec: integer(record.longestRunningTurnSec),
    currentStreakDays: integer(record.currentStreakDays),
    longestStreakDays: integer(record.longestStreakDays),
  };
}

function normalizeDailyUsage(
  value: Array<Record<string, unknown>> | null | undefined,
): Array<{ startDate: string; tokens: number }> {
  return (value ?? []).slice(-366).flatMap((item) => {
    const startDate = text(item.startDate);
    const tokens = integer(item.tokens);
    return startDate && tokens !== undefined ? [{ startDate, tokens }] : [];
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function integer(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.trunc(value)
    : undefined;
}

function isUnsupported(error: unknown): boolean {
  if (error instanceof CodexAppServerRequestError && error.code === -32601) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /method not found|unknown method|not supported/i.test(message);
}
