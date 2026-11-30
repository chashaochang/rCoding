import { CodexAppServerClient, type CodexRequestOptions, type JsonRpcNotification } from "./codex-app-server-client.js";
import type { GatewayConfig } from "./config.js";

/** 复用 Codex RPC 方法，但所有调用与缓存失效通知都限定在一个 Provider。 */
export class CodexProviderBoundClient extends CodexAppServerClient {
  constructor(config: GatewayConfig, private readonly router: CodexAppServerClient, private readonly providerId: string) {
    super(config);
  }

  override request<T>(method: string, params: Record<string, unknown>, options?: CodexRequestOptions): Promise<T> {
    return this.router.request<T>(method, { ...params, providerConfigId: this.providerId }, options);
  }

  override onNotification(listener: (message: JsonRpcNotification) => void): () => void {
    return this.router.onNotification((message) => {
      if (message.params?.providerConfigId === this.providerId) listener(message);
    });
  }
}
