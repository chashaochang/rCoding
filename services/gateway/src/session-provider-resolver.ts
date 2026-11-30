import {
  cloneStoredProviderConfig,
  isProviderRuntimeEnabled,
  providerTypeToSessionProvider,
  type StoredProviderConfig,
} from "./provider-config.js";
import type { SessionProvider } from "./session.js";
import type { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

const MAX_PROVIDER_REFERENCE_SESSION_IDS = 20;

export interface ProviderSessionReferences {
  count: number;
  sessionIds: string[];
}

/**
 * 删除保护只关心仍可继续的会话。完整计数用于提示影响范围，但响应中的
 * 会话 ID 严格限制为 20 个，避免超长会话列表放大接口响应。
 */
export function collectProviderSessionReferences(
  sessions: ReadonlyArray<{
    id: string;
    providerConfigId?: string;
    canResume?: boolean;
  }>,
  providerConfigId: string,
): ProviderSessionReferences {
  let count = 0;
  const sessionIds: string[] = [];
  for (const session of sessions) {
    if (
      session.providerConfigId !== providerConfigId
      || session.canResume === false
    ) {
      continue;
    }
    count += 1;
    if (sessionIds.length < MAX_PROVIDER_REFERENCE_SESSION_IDS) {
      sessionIds.push(session.id);
    }
  }
  return { count, sessionIds };
}

export interface ResolvedSessionProvider {
  sessionProvider: SessionProvider;
  config: StoredProviderConfig;
  displayName: string;
}

export class SessionProviderResolver {
  constructor(private readonly providers: UnifiedProviderConfigService) {}

  resolveForStart(input: {
    provider?: SessionProvider;
    providerConfigId?: string;
  }): ResolvedSessionProvider {
    const requestedId = input.providerConfigId?.trim();
    if (requestedId) {
      const resolved = this.resolveBound(requestedId);
      if (input.provider && input.provider !== resolved.sessionProvider) {
        throw new Error("session_provider_type_mismatch");
      }
      return resolved;
    }

    const sessionProvider = input.provider ?? "codex";
    const fallback = this.providers.findFirstEnabledForSessionProvider(
      sessionProvider,
    );
    if (!fallback) {
      throw new Error("session_provider_config_missing");
    }
    return this.toResolved(fallback);
  }

  /**
   * 仅未绑定的历史请求使用默认项；显式绑定失效时必须报错，不能跨服务恢复。
   */
  resolveForExistingSession(input: {
    provider?: SessionProvider;
    providerConfigId?: string;
  }): ResolvedSessionProvider {
    const sessionProvider = input.provider ?? "codex";
    const requestedId = input.providerConfigId?.trim();
    if (requestedId) {
      const provider = this.providers.getStoredSnapshot(requestedId);
      if (provider) {
        if (!isProviderRuntimeEnabled(provider)) {
          throw new Error("session_provider_config_disabled");
        }
        const resolved = this.toResolved(provider);
        if (resolved.sessionProvider !== sessionProvider) {
          throw new Error("session_provider_type_mismatch");
        }
        return resolved;
      }
      throw new Error("session_provider_config_missing");
    }

    const fallback = this.providers.findFirstEnabledForSessionProvider(
      sessionProvider,
    );
    if (!fallback) {
      throw new Error("session_provider_config_missing");
    }
    return this.toResolved(fallback);
  }

  resolveBound(providerConfigId: string): ResolvedSessionProvider {
    const provider = this.providers.getStoredSnapshot(providerConfigId.trim());
    if (!provider) {
      throw new Error("session_provider_config_missing");
    }
    if (!isProviderRuntimeEnabled(provider)) {
      throw new Error("session_provider_config_disabled");
    }
    return this.toResolved(provider);
  }

  private toResolved(config: StoredProviderConfig): ResolvedSessionProvider {
    const snapshot = cloneStoredProviderConfig(config);
    return {
      sessionProvider: providerTypeToSessionProvider(snapshot.type),
      config: snapshot,
      displayName: snapshot.displayName,
    };
  }
}
