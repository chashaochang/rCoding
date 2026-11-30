import { CodexProviderBoundClient } from "./codex-provider-bound-client.js";
import type { CodexAppServerClient } from "./codex-app-server-client.js";
import { CodexExtensionService } from "./codex-extension-service.js";
import { CodexMemoryService } from "./codex-memory-service.js";
import type { GatewayConfig } from "./config.js";
import { isProviderRuntimeEnabled, type StoredProviderConfig } from "./provider-config.js";

/** 服务只在使用时构造；删除或保存配置后清掉对应缓存和通知订阅。 */
export class CodexProviderServices {
  private readonly entries = new Map<string, { revision: string; memory: CodexMemoryService; extensions: CodexExtensionService }>();
  constructor(private readonly config: GatewayConfig, private readonly router: CodexAppServerClient,
    private readonly getProviders: () => StoredProviderConfig[]) {}

  get(providerId: string) {
    const providers = new Map(this.getProviders().map((item) => [item.id, item]));
    for (const [id, entry] of this.entries) {
      const current = providers.get(id);
      if (!current || current.updatedAt !== entry.revision) {
        entry.extensions.dispose(); this.entries.delete(id);
      }
    }
    const provider = providers.get(providerId);
    if (!provider) throw new Error("session_provider_config_missing");
    if (provider.type !== "codex" && provider.type !== "openai-compatible") throw new Error("session_provider_config_type_mismatch");
    if (!isProviderRuntimeEnabled(provider)) throw new Error("session_provider_config_disabled");
    let entry = this.entries.get(providerId);
    if (!entry) {
      const client = new CodexProviderBoundClient(this.config, this.router, providerId);
      entry = { revision: provider.updatedAt, memory: new CodexMemoryService(client), extensions: new CodexExtensionService(client) };
      this.entries.set(providerId, entry);
    }
    return entry;
  }
}
