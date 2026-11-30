import type http from "node:http";
import type { AntigravityQuotaGroup, AntigravityRuntimeInstaller } from "./antigravity-runtime-installer.js";
import type { StoredProviderConfig } from "./provider-config.js";
import type { ProviderUsageService, ProviderUsageSnapshot } from "./provider-usage.js";

export interface QuotaSummaryEntry {
  providerId: string;
  providerName: string;
  providerType: StoredProviderConfig["type"];
  kind: "rate-limits" | "balance" | "antigravity" | "unsupported";
  snapshot?: ProviderUsageSnapshot;
  antigravity?: {
    installed: boolean;
    version?: string;
    tierName?: string;
    accountLabel?: string;
    groups?: AntigravityQuotaGroup[];
    note?: string;
  };
  error?: string;
}

export interface ProviderQuotaSummaryDeps {
  getProviders: () => StoredProviderConfig[];
  usageService: ProviderUsageService;
  antigravityInstaller: AntigravityRuntimeInstaller;
  getAntigravityAccountInfo?: () => { tierName?: string; accountLabel?: string } | undefined;
  writeJson: (res: http.ServerResponse, statusCode: number, payload: unknown) => void;
}

/**
 * 聚合所有已启用 Provider 的实时额度：
 * - Codex 官方与 OpenAI 兼容余额走现有 ProviderUsageService（含 15s 缓存与单飞防重）；
 * - Antigravity CLI 只走公开版本探测，不探测未公开本地内部服务；
 * - 仅在用户点击左侧栏额度入口或手动刷新时触发，后台零轮询。
 */
export async function buildProviderQuotaSummary(
  deps: Omit<ProviderQuotaSummaryDeps, "writeJson">,
  forceRefresh = false,
): Promise<{ items: QuotaSummaryEntry[]; fetchedAt: string }> {
  const fetchedAt = new Date().toISOString();
  const enabledProviders = deps.getProviders().filter((provider) => provider.enabled);

  const items = await Promise.all(
    enabledProviders.map(async (provider): Promise<QuotaSummaryEntry | null> => {
      if (provider.type === "codex" || provider.type === "openai-compatible") {
        try {
          const snapshot = await deps.usageService.getSnapshot(provider.id, forceRefresh);
          if (snapshot.kind === "unsupported") {
            return provider.type === "codex"
              ? { providerId: provider.id, providerName: provider.displayName, providerType: provider.type, kind: "unsupported", snapshot }
              : null;
          }
          return {
            providerId: provider.id,
            providerName: provider.displayName,
            providerType: provider.type,
            kind: snapshot.kind,
            snapshot,
          };
        } catch {
          return {
            providerId: provider.id,
            providerName: provider.displayName,
            providerType: provider.type,
            kind: "unsupported",
            error: "读取额度失败，请确认授权或网络后重试。",
          };
        }
      }

      if (provider.type === "antigravity") {
        const status = await deps.antigravityInstaller.getStatus(false);
        const quota = status.installed && typeof deps.antigravityInstaller.getQuota === "function"
          ? await deps.antigravityInstaller.getQuota(forceRefresh)
          : undefined;
        const accountInfo = status.installed ? deps.getAntigravityAccountInfo?.() : undefined;
        return {
          providerId: provider.id,
          providerName: provider.displayName,
          providerType: provider.type,
          kind: "antigravity",
          antigravity: {
            installed: status.installed,
            ...(status.version ? { version: status.version } : {}),
            ...(accountInfo?.tierName ? { tierName: accountInfo.tierName } : {}),
            ...(accountInfo?.accountLabel ? { accountLabel: accountInfo.accountLabel } : {}),
            ...(quota?.groups?.length ? { groups: quota.groups } : {}),
            ...(!status.installed
              ? { note: "尚未检测到 agy CLI，请先在 Provider 设置中一键安装。" }
              : !quota?.groups?.length
                ? { note: "暂未获取到 Antigravity 实时额度，请确认宿主机 agy 已登录或点击刷新重试。" }
                : {}),
          },
        };
      }

      return null;
    }),
  );

  return {
    items: items.filter((item): item is QuotaSummaryEntry => item !== null),
    fetchedAt,
  };
}

export async function handleProviderQuotaSummaryRoute(
  res: http.ServerResponse,
  method: string,
  pathname: string,
  searchParams: URLSearchParams,
  deps: ProviderQuotaSummaryDeps,
): Promise<boolean> {
  if (method !== "GET" || pathname !== "/providers/usage-summary") {
    return false;
  }
  const forceRefresh = searchParams.get("refresh") === "1" || searchParams.get("refresh") === "true";
  const summary = await buildProviderQuotaSummary(deps, forceRefresh);
  deps.writeJson(res, 200, summary);
  return true;
}
