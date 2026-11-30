import type {
  GatewayCodexAccountUsage,
} from "./codex-account-service.js";
import {
  NewApiProviderUsageService,
  type GatewayProviderUsage,
  type NewApiProviderUsageServiceOptions,
} from "./newapi-provider-usage.js";
import type { StoredProviderConfig } from "./provider-config.js";

const CACHE_TTL_MS = 15_000;

export type ProviderUsageUnsupportedReason =
  | "disabled"
  | "not_configured"
  | "not_available"
  | "query_unsupported";

export interface ProviderUsageRateLimitWindow {
  id: string;
  name?: string;
  period: "primary" | "secondary";
  usedPercent: number;
  windowDurationMins?: number;
  resetsAt?: number;
}

export interface ProviderUsageRateLimitsSnapshot {
  kind: "rate-limits";
  providerId: string;
  providerName: string;
  source: "codex-account";
  accountType?: string;
  email?: string;
  planType?: string;
  windows: ProviderUsageRateLimitWindow[];
  resetCreditsAvailable?: number;
  fetchedAt: string;
}

export interface ProviderUsageBalanceSnapshot {
  kind: "balance";
  providerId: string;
  providerName: string;
  source: "newapi";
  scope: "provider_key";
  unit?: "USD" | "CNY" | "TOKENS" | "CUSTOM";
  unitSymbol?: string;
  unlimited?: boolean;
  limit?: number;
  used?: number;
  remaining?: number;
  expiresAt?: number;
  fetchedAt: string;
}

export interface ProviderUsageUnsupportedSnapshot {
  kind: "unsupported";
  providerId: string;
  providerName: string;
  reason: ProviderUsageUnsupportedReason;
  fetchedAt: string;
}

export type ProviderUsageSnapshot =
  | ProviderUsageRateLimitsSnapshot
  | ProviderUsageBalanceSnapshot
  | ProviderUsageUnsupportedSnapshot;

interface ProviderStore {
  getStoredSnapshot(id: string): StoredProviderConfig | undefined;
}

interface CodexAccountUsageReader {
  getSnapshot(forceRefresh?: boolean): Promise<GatewayCodexAccountUsage>;
  getCachedEmail?(): string | undefined;
}

export interface ProviderUsageServiceOptions
  extends NewApiProviderUsageServiceOptions {}

interface CacheEntry {
  configKey: string;
  expiresAt: number;
  value: ProviderUsageSnapshot;
}

export class ProviderUsageNotFoundError extends Error {
  readonly code = "provider_not_found";

  constructor(readonly providerId: string) {
    super("provider_not_found");
    this.name = "ProviderUsageNotFoundError";
  }
}

export class ProviderUsageService {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly refreshInFlight = new Map<
    string,
    Promise<ProviderUsageSnapshot>
  >();
  private readonly newApiServices = new Map<
    string,
    NewApiProviderUsageService
  >();

  constructor(
    private readonly providers: ProviderStore,
    private readonly codexAccountUsage: CodexAccountUsageReader,
    private readonly options: ProviderUsageServiceOptions = {},
  ) {}

  async getSnapshot(
    providerId: string,
    forceRefresh = false,
  ): Promise<ProviderUsageSnapshot> {
    const provider = this.providers.getStoredSnapshot(providerId);
    if (!provider) {
      throw new ProviderUsageNotFoundError(providerId);
    }

    const now = this.options.now?.() ?? Date.now();
    const configKey = providerConfigKey(provider);
    const cached = this.cache.get(providerId);
    if (
      !forceRefresh
      && cached?.configKey === configKey
      && cached.expiresAt > now
    ) {
      return cached.value;
    }

    const requestKey = `${providerId}\u0000${configKey}`;
    const inFlight = this.refreshInFlight.get(requestKey);
    if (inFlight) {
      return await inFlight;
    }

    const refresh = this.loadSnapshot(provider, forceRefresh, now);
    this.refreshInFlight.set(requestKey, refresh);
    try {
      const value = await refresh;
      this.remember(providerId, configKey, now, value);
      return value;
    } finally {
      if (this.refreshInFlight.get(requestKey) === refresh) {
        this.refreshInFlight.delete(requestKey);
      }
    }
  }

  private async loadSnapshot(
    provider: StoredProviderConfig,
    forceRefresh: boolean,
    now: number,
  ): Promise<ProviderUsageSnapshot> {
    const fetchedAt = new Date(now).toISOString();
    if (!provider.enabled) {
      return unsupportedSnapshot(provider, "disabled", fetchedAt);
    }

    switch (provider.type) {
      case "codex":
        return this.loadCodexSnapshot(provider, forceRefresh);
      case "openai-compatible":
        if (!provider.baseUrl.trim() || !provider.apiKey?.trim()) {
          return unsupportedSnapshot(provider, "not_configured", fetchedAt);
        }
        return this.loadNewApiSnapshot(provider, forceRefresh);
      case "claude-code":
      case "pi-agent":
      case "deepseek-harness":
      case "antigravity":
      case "deveco-code":
        return unsupportedSnapshot(provider, "not_available", fetchedAt);
    }
  }

  private async loadCodexSnapshot(
    provider: Extract<StoredProviderConfig, { type: "codex" }>,
    forceRefresh: boolean,
  ): Promise<ProviderUsageSnapshot> {
    const usage = await this.codexAccountUsage.getSnapshot(forceRefresh);
    if (!usage.supported) {
      return unsupportedSnapshot(
        provider,
        "query_unsupported",
        usage.fetchedAt,
      );
    }

    const windows: ProviderUsageRateLimitWindow[] = [];
    for (const limit of usage.rateLimits) {
      if (limit.primary) {
        windows.push({
          id: limit.id,
          name: limit.name,
          period: "primary",
          ...limit.primary,
        });
      }
      if (limit.secondary) {
        windows.push({
          id: limit.id,
          name: limit.name,
          period: "secondary",
          ...limit.secondary,
        });
      }
    }

    const email = this.codexAccountUsage.getCachedEmail?.();
    return {
      kind: "rate-limits",
      providerId: provider.id,
      providerName: provider.displayName,
      source: "codex-account",
      accountType: usage.accountType,
      ...(email ? { email } : {}),
      planType: usage.planType,
      windows,
      resetCreditsAvailable: usage.resetCreditsAvailable,
      fetchedAt: usage.fetchedAt,
    };
  }

  private async loadNewApiSnapshot(
    provider: Extract<StoredProviderConfig, { type: "openai-compatible" }>,
    forceRefresh: boolean,
  ): Promise<ProviderUsageSnapshot> {
    let service = this.newApiServices.get(provider.id);
    if (!service) {
      service = new NewApiProviderUsageService(() => {
        const current = this.providers.getStoredSnapshot(provider.id);
        return current?.type === "openai-compatible" ? current : undefined;
      }, this.options);
      this.newApiServices.set(provider.id, service);
    }
    const usage = await service.getSnapshot(forceRefresh);
    return normalizeBalanceSnapshot(provider, usage);
  }

  private remember(
    providerId: string,
    configKey: string,
    now: number,
    value: ProviderUsageSnapshot,
  ): void {
    // 配置切换期间完成的旧请求只返回给原调用方，不能覆盖新配置缓存。
    const current = this.providers.getStoredSnapshot(providerId);
    if (!current || providerConfigKey(current) !== configKey) {
      return;
    }
    this.cache.set(providerId, {
      configKey,
      expiresAt: now + CACHE_TTL_MS,
      value,
    });
  }
}

function normalizeBalanceSnapshot(
  provider: Extract<StoredProviderConfig, { type: "openai-compatible" }>,
  usage: GatewayProviderUsage,
): ProviderUsageSnapshot {
  if (!usage.supported) {
    return unsupportedSnapshot(
      provider,
      "query_unsupported",
      usage.fetchedAt,
    );
  }
  return {
    kind: "balance",
    providerId: provider.id,
    providerName: provider.displayName,
    source: "newapi",
    scope: "provider_key",
    unit: usage.unit,
    unitSymbol: usage.unitSymbol,
    unlimited: usage.unlimited,
    limit: usage.limit,
    used: usage.used,
    remaining: usage.remaining,
    expiresAt: usage.expiresAt,
    fetchedAt: usage.fetchedAt,
  };
}

function unsupportedSnapshot(
  provider: StoredProviderConfig,
  reason: ProviderUsageUnsupportedReason,
  fetchedAt: string,
): ProviderUsageUnsupportedSnapshot {
  return {
    kind: "unsupported",
    providerId: provider.id,
    providerName: provider.displayName,
    reason,
    fetchedAt,
  };
}

function providerConfigKey(provider: StoredProviderConfig): string {
  return JSON.stringify({
    id: provider.id,
    type: provider.type,
    enabled: provider.enabled,
    updatedAt: provider.updatedAt,
    baseUrl: provider.baseUrl,
    providerName: "providerName" in provider
      ? provider.providerName
      : undefined,
    hasApiKey: Boolean(provider.apiKey?.trim()),
  });
}
