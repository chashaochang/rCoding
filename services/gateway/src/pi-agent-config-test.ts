import type { PiAgentSdkModule } from "./pi-agent-sdk-installer.js";
import type { PiAgentProviderConfig, ProviderConfigTestResult } from "./provider-config.js";
import { createPiModelRuntime, PI_CONNECTION_PROBE_TOOL } from "./pi-agent-model-runtime.js";

function connectionError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/\b(401|403)\b|unauthorized|invalid.?api.?key|authentication/i.test(message)) {
    return "模型认证失败，请检查 API Key 和访问权限。";
  }
  return "模型连接失败，请检查模型提供方、地址和凭据后重试。";
}

/** 显式连接测试只发送固定探针，不创建会话、加载扩展或接触工作区。 */
export class PiAgentConfigTester {
  private inFlight = 0;

  constructor(
    private readonly loadSdk: () => Promise<PiAgentSdkModule>,
    private readonly timeoutMs = 5000,
  ) {}

  async test(config: PiAgentProviderConfig | undefined): Promise<ProviderConfigTestResult> {
    if (!config?.modelProvider.trim()) return { ok: false, message: "请先配置模型提供方。" };
    if (this.inFlight >= 4) return { ok: false, message: "连接测试繁忙，请稍后重试。" };
    // 草稿和运行中的配置独立；停用只影响执行权限，不阻止保存前验证连接。
    const provider = structuredClone(config);
    this.inFlight++;
    try {
      let sdk: PiAgentSdkModule;
      try { sdk = await this.loadSdk(); }
      catch { return { ok: false, message: "PI Agent 组件加载失败，请检查网络连接和 Gateway 运行权限后重试。" }; }
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<ProviderConfigTestResult>(resolve => {
        timer = setTimeout(() => {
          controller.abort();
          resolve({ ok: false, message: "模型连接超时，请稍后重试。" });
        }, this.timeoutMs);
      });
      try {
        return await Promise.race([this.probe(sdk, provider, controller.signal), timedOut]);
      } catch (error) {
        return { ok: false, message: connectionError(error) };
      } finally { clearTimeout(timer); }
    } finally { this.inFlight--; }
  }

  private async probe(sdk: PiAgentSdkModule, provider: PiAgentProviderConfig,
    signal: AbortSignal): Promise<ProviderConfigTestResult> {
    if (!sdk.InMemoryCredentialStore) throw new Error("isolated_credentials_unavailable");
    const { runtime, providerId } = await createPiModelRuntime(sdk, provider, signal);
    const modelId = provider.defaultModel.trim() || provider.models[0]
      || (runtime.getModels?.(providerId)?.[0] as { id?: string } | undefined)?.id;
    const model = modelId ? runtime.getModel(providerId, modelId) : undefined;
    if (!model) return { ok: false, message: "配置的模型不可用，请检查模型提供方和默认模型。" };
    if (!runtime.completeSimple) throw new Error("sdk_connection_probe_unavailable");
    const result = await runtime.completeSimple(model, {
      messages: [{ role: "user", content: "Reply with OK. Do not call tools.", timestamp: Date.now() }],
      tools: [PI_CONNECTION_PROBE_TOOL],
    }, { signal, maxTokens: 32, maxRetries: 0, timeoutMs: this.timeoutMs });
    signal.throwIfAborted();
    if (result.stopReason === "error" || result.stopReason === "aborted") {
      return { ok: false, message: connectionError(result.errorMessage) };
    }
    if (!result.content?.some(part => part.type === "text" && part.text?.trim())) {
      return { ok: false, message: "模型未返回内容，请检查所选模型后重试。" };
    }
    return { ok: true, models: [modelId!], message: "连接可用，模型已响应。" };
  }
}
