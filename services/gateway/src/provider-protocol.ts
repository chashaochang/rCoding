import {
  isProviderRuntimeEnabled,
  MAX_PROVIDER_CONFIGS,
  providerTypeToSessionProvider,
  type StoredProviderConfig,
} from "./provider-config.js";
import type { SessionProvider } from "./session.js";

const PROVIDER_ORDER: readonly SessionProvider[] = [
  "codex",
  "claude-code",
  "deepseek-harness",
  "pi-agent",
];

/**
 * 只依据内存中的统一 Provider 配置声明协议能力。
 * Codex 是 Gateway 基础运行时；扫描保持在 Provider 总量上限内，且不会触发运行时探测。
 */
export function enabledAgentProviders(
  providers: readonly StoredProviderConfig[],
): SessionProvider[] {
  const enabled = new Set<SessionProvider>(["codex"]);
  for (const provider of providers.slice(0, MAX_PROVIDER_CONFIGS)) {
    if (!isProviderRuntimeEnabled(provider)) {
      continue;
    }
    enabled.add(providerTypeToSessionProvider(provider.type));
  }
  return PROVIDER_ORDER.filter((provider) => enabled.has(provider));
}
